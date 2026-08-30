/**
 * The PlantUML preview's session coordinator — the twin of `./canvasHost.ts`,
 * for the same reason and against the same bug (card 31).
 *
 * ## The same two-owner defect, one panel over
 *
 * Card 31's audit found the canvas being co-owned by two use cases. The preview
 * had the identical arrangement and nobody had noticed: `classDiagramCommand`
 * and `sequenceDiagramCommand` each built a `createPreviewTarget(preview)`, each
 * called `sessions.adopt` with {@link PREVIEW_SESSION_ID}, and each kept its own
 * "what I last showed" field. Generating a sequence diagram therefore disposed
 * the class diagram's session while leaving `classDiagram.lastDiagram` claiming
 * the preview was still showing its diagram.
 *
 * The composition root papered over the consequence rather than fixing it: it
 * asked *both* commands what they had produced and then picked between the
 * answers by **comparing their PlantUML text against `preview.source`**. That
 * worked, but it made two strings being equal the definition of identity —
 * so two diagrams that happened to render identically were indistinguishable,
 * a diagram whose source the preview had reloaded matched nothing, and the
 * fallback (`?? the first defined candidate`) quietly answered with whichever
 * command had run at some point in the past.
 *
 * ## The contract
 *
 * Identical to {@link CanvasHost}'s, minus the parts a preview does not have:
 *
 * 1. **The panel handle** — only this calls `preview.show`.
 * 2. **The single session slot** — only this names {@link PREVIEW_SESSION_ID}
 *    and builds the preview's {@link DiagramTarget}.
 * 3. **What is on screen**, as a tagged descriptor. The host is *told* by
 *    whoever drew it; nothing is inferred from the text. That is the whole
 *    point: identity now comes from the act of handing the panel a diagram.
 *
 * There is no expansion memory here — a PlantUML preview has no affordance to
 * expand from, which is exactly why the canvas host has one and this does not.
 *
 * `vscode`-free, like the canvas host, so ./previewHost.test.ts can hold it to
 * the invariants above against a fake panel.
 */

import type { CallGraph, UmlModel, UseCaseModel } from '../ir';
import type { PlantumlPreview } from '../preview';
import { PREVIEW_SESSION_ID, createDiagramSession } from './diagramSession';
import type { DiagramSessionSpec } from './diagramSession';
import type { DiagramSessionRegistry } from './diagramSessionRegistry';
import { createPreviewTarget } from './previewTarget';

// ---------------------------------------------------------------------------
// What can be in the preview
// ---------------------------------------------------------------------------

/** A class diagram in the preview — what the last successful run handed it. */
export interface GeneratedDiagram {
  readonly kind: 'class';
  /** The panel/diagram title — the basename of the file or folder. */
  readonly title: string;
  /** The exact PlantUML source passed to `preview.show`. */
  readonly source: string;
  readonly model: UmlModel;
  /**
   * The file or folder it was harvested from, as a URI string — the harvest
   * scope's own uri. Carried so "Save PlantUML Source" can propose the file
   * *next to the code* (features/export.feature, boards/project-backlog/11).
   */
  readonly sourceUri: string | undefined;
}

/** A sequence diagram in the preview. */
export interface GeneratedSequenceDiagram {
  readonly kind: 'sequence';
  /** `LendingService.checkout` — the diagram and panel title. */
  readonly title: string;
  /** The exact PlantUML source passed to `preview.show`. */
  readonly source: string;
  readonly graph: CallGraph;
  /** The document the walk started in, as a URI string. */
  readonly sourceUri: string | undefined;
}

/**
 * An activity diagram in the preview — the same `CallGraph` as a sequence
 * diagram, drawn as a call flow (decisions/18-call-flow-activity-view.md).
 *
 * A separate member of the union rather than a flag on
 * {@link GeneratedSequenceDiagram}, because the two are different pictures with
 * different panel titles and different `.puml` file names, and "which one is the
 * user looking at?" must have exactly one answer — the reason this host exists
 * at all.
 */
export interface GeneratedActivityDiagram {
  readonly kind: 'activity';
  /** `LendingService.checkout` — the diagram and panel title. */
  readonly title: string;
  /** The exact PlantUML source passed to `preview.show`. */
  readonly source: string;
  readonly graph: CallGraph;
  /** The document the walk started in, as a URI string. */
  readonly sourceUri: string | undefined;
}

/**
 * A derived use-case view in the preview
 * (decisions/17-derived-use-case-view.md).
 *
 * The fourth member of the union, and the second one that is about a *folder*
 * rather than a callable — but it is not a variant of {@link GeneratedDiagram}
 * either: a class diagram is a `UmlModel`, this is a `UseCaseModel`, and the
 * export command's `.puml` name and the panel title differ. One kind, one
 * answer to "what is on screen".
 */
export interface GeneratedUseCaseDiagram {
  readonly kind: 'usecase';
  /** `src/domain` — the boundary path, and the diagram and panel title. */
  readonly title: string;
  /** The exact PlantUML source passed to `preview.show`. */
  readonly source: string;
  readonly model: UseCaseModel;
  /** The folder the boundary was taken from, as a URI string. */
  readonly sourceUri: string | undefined;
}

/**
 * The four things the preview can be showing.
 *
 * Note what this union already is: `{ kind: 'class' | 'sequence' | 'activity' |
 * 'usecase', title, source, sourceUri }` plus one extra field each — which is
 * exactly `PlantumlDiagram`, the export use case's vocabulary
 * (src/app/exportCommand.ts). So the export command can be handed
 * {@link PreviewHost.onScreen} directly, and the two mapper functions that used
 * to sit in the composition root translating between the shapes are gone.
 */
export type PreviewContent =
  | GeneratedDiagram
  | GeneratedSequenceDiagram
  | GeneratedActivityDiagram
  | GeneratedUseCaseDiagram;

/** The half of a {@link DiagramSessionSpec} a client owns. See {@link CanvasSessionRequest}. */
export type PreviewSessionRequest = Omit<DiagramSessionSpec, 'id' | 'target'>;

// ---------------------------------------------------------------------------
// The host
// ---------------------------------------------------------------------------

export interface PreviewHostDeps {
  readonly preview: PlantumlPreview;
  readonly sessions: DiagramSessionRegistry;
}

export interface PreviewHost {
  /**
   * A freshly generated diagram: open (or reuse) the preview, render it, and
   * make it the preview session — replacing whatever was there.
   */
  present(content: PreviewContent, session: PreviewSessionRequest): void;
  /**
   * Record what a session refresh produced, without pushing it: the session
   * pushes through its own {@link DiagramTarget}.
   */
  record(content: PreviewContent): void;

  /** What the preview was last handed, tagged. `undefined` before anything was. */
  readonly onScreen: PreviewContent | undefined;
  /** The class diagram in the preview, or `undefined` when it shows something else. */
  readonly classDiagram: GeneratedDiagram | undefined;
  /** The sequence diagram in the preview, or `undefined` when it shows something else. */
  readonly sequenceDiagram: GeneratedSequenceDiagram | undefined;
  /** The activity diagram in the preview, or `undefined` when it shows something else. */
  readonly activityDiagram: GeneratedActivityDiagram | undefined;
  /** The use-case view in the preview, or `undefined` when it shows something else. */
  readonly useCaseDiagram: GeneratedUseCaseDiagram | undefined;
}

export function createPreviewHost(deps: PreviewHostDeps): PreviewHost {
  let onScreen: PreviewContent | undefined;

  return {
    present(content: PreviewContent, session: PreviewSessionRequest): void {
      onScreen = content;
      deps.preview.show(content.source, session.title);
      deps.sessions.adopt(
        createDiagramSession({
          ...session,
          id: PREVIEW_SESSION_ID,
          target: createPreviewTarget(deps.preview),
        }),
      );
    },
    record(content: PreviewContent): void {
      onScreen = content;
    },
    get onScreen(): PreviewContent | undefined {
      return onScreen;
    },
    get classDiagram(): GeneratedDiagram | undefined {
      return onScreen?.kind === 'class' ? onScreen : undefined;
    },
    get sequenceDiagram(): GeneratedSequenceDiagram | undefined {
      return onScreen?.kind === 'sequence' ? onScreen : undefined;
    },
    get activityDiagram(): GeneratedActivityDiagram | undefined {
      return onScreen?.kind === 'activity' ? onScreen : undefined;
    },
    get useCaseDiagram(): GeneratedUseCaseDiagram | undefined {
      return onScreen?.kind === 'usecase' ? onScreen : undefined;
    },
  };
}
