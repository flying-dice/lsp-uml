/**
 * The canvas session coordinator: one owner for the one canvas panel
 * (boards/project-backlog/31, the "next real bug" finding).
 *
 * ## The bug this exists to make impossible
 *
 * There is exactly one canvas panel and exactly one canvas diagram session
 * ({@link CANVAS_SESSION_ID}), but until card 31 there were *two* owners of
 * both. `src/app/canvasCommand.ts` drew class models on it and kept its own
 * `lastCanvas` plus its own set of expanded URIs;
 * `src/app/sequenceDiagramCommand.ts` drew call graphs on the same panel and
 * kept its own `lastSequenceCanvas` plus its own replay list. Each independently
 * built a `createCanvasTarget(panel)` and called `sessions.adopt(...)` with the
 * same id.
 *
 * Adopting disposes the session already registered under that id — which is
 * correct, one panel means one session — but nothing told the *loser* it had
 * lost. So after opening a class diagram and then a sequence diagram on the
 * canvas, `canvasCommand.lastCanvas` still claimed the canvas was showing a
 * `UmlModel` that had been painted over seconds earlier. Everything downstream
 * believed it: `expandEntity` would merge a harvest into a model nobody was
 * looking at and push it to the panel, wiping the sequence diagram; the export
 * command would emit `.puml` for the wrong diagram. Two owners of one resource,
 * and the stale one had no way to find out.
 *
 * ## The contract
 *
 * This module owns four things, and the two commands own none of them:
 *
 * 1. **The panel handle.** Only this calls `show` / `showCallGraph` / `update` /
 *    `updateCallGraph`. Clients hand over a {@link CanvasContent}, not a verb.
 * 2. **The single session slot.** Only this names {@link CANVAS_SESSION_ID} and
 *    only this builds the canvas's {@link DiagramTarget}. A client supplies the
 *    half of a {@link DiagramSessionSpec} it alone knows — how to re-run *its*
 *    harvest — and nothing else.
 * 3. **What is on screen**, as a tagged descriptor: a class model or a call
 *    graph, with the title and source it came from. There is one slot, so the
 *    answer is single-valued by construction. {@link CanvasHost.model} is
 *    `undefined` while a sequence diagram is up and vice versa — the stale cache
 *    cannot exist because there is nowhere to keep one.
 * 4. **Expansion memory, per diagram.** "Expand Related Types" and "follow this
 *    truncated call" are the user's exploration, and a refresh has to replay it
 *    (src/app/canvasCommand.ts, src/app/sequenceCanvasCommand.ts). The memory
 *    lives in the slot, so {@link CanvasHost.present} resets it for free: a new
 *    diagram *is* a new exploration, and the memory of a diagram that has been
 *    painted over can never be replayed into its successor.
 *
 * ## What it deliberately does not do
 *
 * It does not clear the descriptor when the user closes the panel. Closing ends
 * the *session* (the target's `onDispose` does that, unchanged), but "the last
 * thing the canvas was handed" stays readable — the export command and the
 * end-to-end suite both ask after the fact, and inventing a second way for the
 * answer to become `undefined` would buy nothing.
 *
 * It also holds no policy: no harvesting, no titles of its own, no messages to
 * the user. It is a coordination surface, and it is `vscode`-free for the same
 * reason `./diagramSession.ts` is — which is what makes ./canvasHost.test.ts
 * able to prove the invariants above against a fake panel.
 */

import type { CanvasPanel } from '../canvas';
import type { CallGraph, SourceLocation, UmlModel } from '../ir';
import { createCanvasTarget } from './canvasTarget';
import { CANVAS_SESSION_ID, createDiagramSession } from './diagramSession';
import type { DiagramSession, DiagramSessionSpec } from './diagramSession';
import type { DiagramSessionRegistry } from './diagramSessionRegistry';

// ---------------------------------------------------------------------------
// What can be on the canvas
// ---------------------------------------------------------------------------

/**
 * A class diagram on the canvas — what the last successful `openInCanvas` run
 * (or refresh, or expansion) handed the panel.
 *
 * `kind` is not decoration: it is what makes {@link CanvasContent} a tagged
 * union, and therefore what lets one slot answer "what is on screen" without
 * anyone comparing strings to guess.
 */
export interface OpenedCanvas {
  readonly kind: 'class';
  /** The diagram's own title — the basename of the file or folder. */
  readonly title: string;
  readonly model: UmlModel;
  /** The file or folder it was harvested from, as a URI string. */
  readonly sourceUri: string | undefined;
}

/** A sequence diagram on the canvas (boards/project-backlog/28). */
export interface OpenedSequenceCanvas {
  readonly kind: 'sequence';
  /** `LendingService.checkout` — the diagram's own title. */
  readonly title: string;
  /** The graph the canvas is drawing, expansions folded in. */
  readonly graph: CallGraph;
  /** The document the walk started in, as a URI string. */
  readonly sourceUri: string | undefined;
}

/** The two things the canvas can be showing. One panel, one of these. */
export type CanvasContent = OpenedCanvas | OpenedSequenceCanvas;

/**
 * The half of a {@link DiagramSessionSpec} a client owns.
 *
 * `id` and `target` are omitted because they are exactly what makes a session
 * *the canvas's* session, and that is this module's to decide. Everything left
 * — the title, the diagram kind, the contributing files, the scope, how to
 * regenerate — is knowledge only the use case running the harvest has.
 */
export type CanvasSessionRequest = Omit<DiagramSessionSpec, 'id' | 'target'>;

// ---------------------------------------------------------------------------
// Expansion memory
// ---------------------------------------------------------------------------

/** One "follow this truncated call" the user performed, so a refresh can replay it. */
export interface CallExpansion {
  readonly callNodeId: string;
  readonly location: SourceLocation;
}

/**
 * What the user has explored *from* the diagram currently on screen.
 *
 * Both halves are write-only for the client that owns them and read-only for
 * the refresh that replays them. Both are empty unless the matching kind of
 * diagram is on screen, and both are dropped by {@link CanvasHost.present}.
 */
export interface CanvasExpansionMemory {
  /**
   * Files pulled in with "Expand Related Types", so a refresh re-harvests them
   * too. Without this the first save after an expansion would quietly shrink
   * the diagram back to its original scope — the user's exploration undone by a
   * `Cmd+S`.
   */
  readonly expandedUris: readonly string[];
  rememberUri(uri: string): void;
  /**
   * Truncated calls followed from inside the diagram, in the order they were
   * followed, so a refresh rebuilds the picture the user was looking at.
   */
  readonly expansions: readonly CallExpansion[];
  rememberCall(expansion: CallExpansion): void;
}

// ---------------------------------------------------------------------------
// The host
// ---------------------------------------------------------------------------

export interface CanvasHostDeps {
  readonly canvas: CanvasPanel;
  /**
   * Where the canvas's session is registered. Sessions are keyed by *target*,
   * so the canvas session and the preview session coexist and both hear every
   * save (boards/project-backlog/23).
   */
  readonly sessions: DiagramSessionRegistry;
}

export interface CanvasHost {
  /**
   * A freshly generated diagram: open (or reuse) the panel, draw it, and make
   * it the canvas session — replacing whatever was there.
   *
   * The panel title is `session.title`, deliberately: the base title a session
   * appends `(stale)` / `(pinned)` to and the title the tab shows are the same
   * string, and having one caller pass both is how they drift.
   */
  present(content: CanvasContent, session: CanvasSessionRequest): void;
  /**
   * A revised version of what is already on screen — an expansion. Pushes it to
   * the open panel (a no-op when the user has closed it) and records it. Never
   * opens a panel and never touches the session.
   */
  update(content: CanvasContent): void;
  /**
   * Record what a session refresh produced, *without* pushing it: the session
   * pushes through its own {@link DiagramTarget}, and doing it twice would send
   * the webview two revisions of the same diagram.
   */
  record(content: CanvasContent): void;

  /** What the panel was last handed, tagged. `undefined` before anything was. */
  readonly onScreen: CanvasContent | undefined;
  /** The class diagram on screen, or `undefined` when the canvas shows something else. */
  readonly model: OpenedCanvas | undefined;
  /** The sequence diagram on screen, or `undefined` when the canvas shows something else. */
  readonly callGraph: OpenedSequenceCanvas | undefined;
  /** The live canvas session, even when another panel is the active target. */
  readonly session: DiagramSession | undefined;

  /** Exploration memory for whatever is on screen. Reset by {@link CanvasHost.present}. */
  readonly memory: CanvasExpansionMemory;
}

/** One diagram's occupancy of the panel: what it is, and what has been explored from it. */
interface Slot {
  content: CanvasContent;
  readonly expandedUris: Set<string>;
  readonly expansions: CallExpansion[];
}

export function createCanvasHost(deps: CanvasHostDeps): CanvasHost {
  let slot: Slot | undefined;

  function draw(content: CanvasContent, title: string): void {
    if (content.kind === 'class') {
      deps.canvas.show(content.model, title);
      return;
    }
    deps.canvas.showCallGraph(content.graph, title);
  }

  function push(content: CanvasContent): void {
    if (content.kind === 'class') {
      deps.canvas.update(content.model);
      return;
    }
    deps.canvas.updateCallGraph(content.graph);
  }

  const memory: CanvasExpansionMemory = {
    get expandedUris(): readonly string[] {
      // Guarded by kind as well as by slot identity: expansion memory belongs
      // to the diagram on screen, and a class diagram's file list means nothing
      // to a sequence diagram that replaced it.
      return slot?.content.kind === 'class' ? [...slot.expandedUris] : [];
    },
    rememberUri(uri: string): void {
      if (slot?.content.kind === 'class') {
        slot.expandedUris.add(uri);
      }
    },
    get expansions(): readonly CallExpansion[] {
      return slot?.content.kind === 'sequence' ? [...slot.expansions] : [];
    },
    rememberCall(expansion: CallExpansion): void {
      if (slot?.content.kind === 'sequence') {
        slot.expansions.push(expansion);
      }
    },
  };

  return {
    present(content: CanvasContent, session: CanvasSessionRequest): void {
      // A new slot *is* the reset: the previous diagram's expansion memory has
      // nowhere left to live, so it cannot be replayed into this one.
      slot = { content, expandedUris: new Set(), expansions: [] };
      draw(content, session.title);
      deps.sessions.adopt(
        createDiagramSession({
          ...session,
          id: CANVAS_SESSION_ID,
          target: createCanvasTarget(deps.canvas),
        }),
      );
    },
    update(content: CanvasContent): void {
      if (slot === undefined) {
        // Nothing has been presented, so there is nothing to revise. `show`
        // would be wrong here: it would open a panel the user never asked for.
        return;
      }
      slot.content = content;
      push(content);
    },
    record(content: CanvasContent): void {
      if (slot !== undefined) {
        slot.content = content;
      }
    },
    get onScreen(): CanvasContent | undefined {
      return slot?.content;
    },
    get model(): OpenedCanvas | undefined {
      return slot?.content.kind === 'class' ? slot.content : undefined;
    },
    get callGraph(): OpenedSequenceCanvas | undefined {
      return slot?.content.kind === 'sequence' ? slot.content : undefined;
    },
    get session(): DiagramSession | undefined {
      return deps.sessions.all.find((session) => session.id === CANVAS_SESSION_ID);
    },
    memory,
  };
}
