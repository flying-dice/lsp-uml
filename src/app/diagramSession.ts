/**
 * Diagram sessions: what keeps a rendered diagram tied to the code it came from
 * (boards/project-backlog/08, features/live-update.feature).
 *
 * A *session* is the memory a one-shot command does not have. The class-diagram
 * and sequence-diagram commands each know how to run one harvest and hand the
 * result to a panel; a session remembers **which files that result came from**,
 * **how to run the exact same harvest again**, and **whether what is on screen
 * still matches the code**. Everything the live-update feature asks for —
 * refresh on save, a stale indicator, pinning, manual refresh — is bookkeeping
 * on top of those three facts.
 *
 * ## Deliberately `vscode`-free
 *
 * Nothing in this module imports `vscode`, touches a clock it was not given, or
 * knows what a webview is. Saves arrive as URI strings, time arrives as an
 * injectable {@link Scheduler}, and the render target is the
 * {@link DiagramTarget} interface below. That is what makes the stale rules, the
 * debounce and the contributing-URI extraction testable under bare vitest
 * (./diagramSession.test.ts), and it is what lets a second render target — the
 * interactive canvas — plug in later without this file changing.
 *
 * ## The target seam (for the canvas owner)
 *
 * A session never talks to a panel directly; it talks to a {@link DiagramTarget}:
 *
 * ```ts
 * interface DiagramTarget {
 *   update(payload: DiagramPayload): void;   // push a freshly generated diagram
 *   setTitle(title: string): void;           // the "(stale)" / "(pinned)" suffix
 *   onDispose(listener: () => void): () => void; // panel closed → session ends
 *   readonly isOpen: boolean;
 * }
 * ```
 *
 * {@link DiagramPayload} is a union: `{ kind: 'plantuml', source }` for the
 * preview, `{ kind: 'model', model }` for a canvas that wants the IR and does
 * its own layout. A target ignores payload kinds it does not understand. The
 * PlantUML adapter is `./previewTarget.ts`; a `createCanvasTarget(canvasPanel)`
 * of the same shape is all the canvas needs to become live, plus a session
 * whose `regenerate` re-runs the canvas command's harvest.
 *
 * ## Invariants worth keeping
 *
 * - **One harvest per session at a time.** Refreshes are serialised through a
 *   single queue with coalescing: a burst of saves collapses into one re-harvest
 *   (plus at most one follow-up if a save lands *during* a harvest). A language
 *   server is one process; two concurrent scope harvests of the same target are
 *   pure waste.
 * - **`dispose()` detaches, it never closes the panel.** Adopting a new session
 *   on the same target (the panel is reused for every diagram) disposes the old
 *   one, and disposing it must not take the panel with it.
 * - **An empty re-harvest is not a diagram.** It keeps the last good payload and
 *   raises {@link DiagramSession.warning}, matching the one-shot command's rule
 *   that an empty model never overwrites a useful picture.
 */

import type { CallGraph, HarvestScope, UmlModel } from '../ir';
import { parseEntityId } from '../ir';

// ---------------------------------------------------------------------------
// The target seam
// ---------------------------------------------------------------------------

/**
 * What a session hands a target when it has a new diagram.
 *
 * Three kinds, one per (renderer, IR structure) pair: PlantUML text for the
 * preview, a `UmlModel` for a class diagram on the canvas, and a `CallGraph`
 * for a sequence diagram on the canvas
 * (decisions/14-canvas-sequence-layout.md). A target ignores the kinds it does
 * not understand, which is what lets one session drive either panel.
 */
export type DiagramPayload =
  | { readonly kind: 'plantuml'; readonly source: string }
  | { readonly kind: 'model'; readonly model: UmlModel }
  | { readonly kind: 'callgraph'; readonly graph: CallGraph };

/**
 * A render target a session can drive. Implemented by `./previewTarget.ts`;
 * a canvas adapter of the same shape plugs in unchanged (see the header).
 */
export interface DiagramTarget {
  /** Push a freshly generated diagram. Targets ignore payload kinds they cannot show. */
  update(payload: DiagramPayload): void;
  /** Retitle the view — this is where the `(stale)` / `(pinned)` suffix lands. */
  setTitle(title: string): void;
  /** Subscribe to the view closing. Returns an unsubscribe function. */
  onDispose(listener: () => void): () => void;
  /** False once the user closed the view; a session stops working when it is. */
  readonly isOpen: boolean;
}

// ---------------------------------------------------------------------------
// Regeneration
// ---------------------------------------------------------------------------

/** The one thing a session needs from a cancellation token. */
export interface CancellationSignal {
  readonly isCancellationRequested: boolean;
}

/** Why a refresh is happening. Only used for logging and for progress copy. */
export type RefreshReason = 'save' | 'manual' | 'unpin';

export interface RefreshRequest {
  readonly reason: RefreshReason;
  /** Flips once the session is disposed — the panel closed mid-harvest. */
  readonly cancellation: CancellationSignal;
}

/**
 * What re-running the harvest produced. Mirrors the one-shot commands' four
 * outcomes so a session can behave exactly as the original gesture did.
 */
export type RefreshOutcome =
  | {
      readonly status: 'ok';
      readonly payload: DiagramPayload;
      /** The files the *new* diagram came from; replaces the previous set. */
      readonly contributingUris: readonly string[];
    }
  /** Harvest succeeded but found nothing to draw: keep the last good diagram. */
  | { readonly status: 'empty'; readonly detail?: string }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly detail?: string };

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

export type TimerHandle = unknown;

/** Injectable `setTimeout`, so the debounce is testable without real time. */
export interface Scheduler {
  setTimeout(handler: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/**
 * Reads the globals lazily on each call, so `vi.useFakeTimers()` (which swaps
 * them out) works against the default scheduler too.
 */
export const globalScheduler: Scheduler = {
  setTimeout: (handler, ms) => globalThis.setTimeout(handler, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
  },
};

/**
 * Long enough to swallow a formatter's save-then-save and a burst of
 * `Cmd+S`, short enough that a deliberate save feels immediate.
 */
export const DEFAULT_DEBOUNCE_MS = 500;

// ---------------------------------------------------------------------------
// The session
// ---------------------------------------------------------------------------

export type DiagramKind = 'class' | 'sequence';

/**
 * `refreshing` is transient and only exists so the status bar can spin;
 * `stale` and `pinned` are the states the feature file talks about.
 */
export type SessionStatus = 'fresh' | 'stale' | 'refreshing';

/** A flat, `vscode`-free view of a session — the test seam on `LspUmlApi`. */
export interface DiagramSessionSnapshot {
  readonly id: string;
  readonly kind: DiagramKind;
  /** The base title, without a state suffix. */
  readonly title: string;
  /** What the panel is actually called right now, suffix included. */
  readonly displayTitle: string;
  readonly status: SessionStatus;
  readonly pinned: boolean;
  readonly stale: boolean;
  readonly warning: string | undefined;
  readonly contributingUris: readonly string[];
  /** How many regenerations have completed — lets a test prove one did *not* run. */
  readonly refreshCount: number;
}

export interface DiagramSessionSpec {
  /**
   * Identifies the *target*, not the diagram: two sessions with the same id
   * cannot coexist, because they would be fighting over one panel. The PlantUML
   * preview is a single panel, so every preview session uses
   * {@link PREVIEW_SESSION_ID}.
   */
  readonly id: string;
  readonly kind: DiagramKind;
  /** Base title, e.g. `UML — media.ts`. Suffixes are added by the session. */
  readonly title: string;
  readonly target: DiagramTarget;
  /** The files the diagram on screen was built from. */
  readonly contributingUris: readonly string[];
  /**
   * The harvest scope, when there is one. A folder scope also claims files
   * *created inside it* after the fact — see {@link DiagramSession.contributes}.
   */
  readonly scope?: HarvestScope;
  /** Re-run the same harvest + emit. Must never reject; report failure instead. */
  regenerate(request: RefreshRequest): Promise<RefreshOutcome>;
  /** Read `lsp-uml.refreshOnSave` fresh — a settings change needs no reload. */
  refreshOnSave(): boolean;
  readonly debounceMs?: number;
  readonly scheduler?: Scheduler;
  readonly log?: (line: string) => void;
}

export interface DiagramSession {
  readonly id: string;
  readonly kind: DiagramKind;
  readonly title: string;
  /** `UML — media.ts (stale)` — what the panel title and status bar show. */
  readonly displayTitle: string;
  readonly status: SessionStatus;
  readonly pinned: boolean;
  readonly stale: boolean;
  /** Set when the last refresh could not produce a diagram; cleared by a good one. */
  readonly warning: string | undefined;
  readonly disposed: boolean;
  readonly contributingUris: readonly string[];
  readonly refreshCount: number;

  /** Did this file contribute to what is on screen? */
  contributes(uri: string): boolean;
  /** A contributing document has unsaved edits: mark stale, never refresh. */
  markDirty(uri: string): void;
  /** A contributing document was saved: debounced refresh, or mark stale. */
  notifySaved(uri: string): void;
  /** Refresh now, regardless of pin or setting. Resolves when the queue drains. */
  refresh(reason?: RefreshReason): Promise<void>;
  /** Pinning never refreshes; unpinning a stale session refreshes once. */
  setPinned(pinned: boolean): Promise<void>;
  togglePin(): Promise<void>;

  onDidChange(listener: (session: DiagramSession) => void): () => void;
  snapshot(): DiagramSessionSnapshot;
  /** Detach from the target and cancel anything in flight. Never closes the panel. */
  dispose(): void;
}

/** Every PlantUML preview session shares one panel, so they share one id. */
export const PREVIEW_SESSION_ID = 'preview';

/**
 * The canvas is a second single panel, so it is a second id
 * (boards/project-backlog/23). Keying by *target* is what lets a preview and a
 * canvas be live at the same time: the registry fans every save out to both,
 * and adopting a new canvas diagram only disposes the previous *canvas*
 * session.
 */
export const CANVAS_SESSION_ID = 'canvas';

export function createDiagramSession(spec: DiagramSessionSpec): DiagramSession {
  const scheduler = spec.scheduler ?? globalScheduler;
  const debounceMs = spec.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const listeners = new Set<(session: DiagramSession) => void>();

  let contributing = new Set(spec.contributingUris);
  let extensions = extensionsOf(contributing);
  let pinned = false;
  let stale = false;
  let refreshing = false;
  let warning: string | undefined;
  let disposed = false;
  let refreshCount = 0;

  let timer: TimerHandle | undefined;
  let loop: Promise<void> | undefined;
  let queued: RefreshReason | undefined;

  const cancellation: CancellationSignal = {
    get isCancellationRequested(): boolean {
      return disposed || !spec.target.isOpen;
    },
  };

  const session: DiagramSession = {
    id: spec.id,
    kind: spec.kind,
    title: spec.title,
    get displayTitle() {
      return spec.title + suffix();
    },
    get status(): SessionStatus {
      return refreshing ? 'refreshing' : stale ? 'stale' : 'fresh';
    },
    get pinned() {
      return pinned;
    },
    get stale() {
      return stale;
    },
    get warning() {
      return warning;
    },
    get disposed() {
      return disposed;
    },
    get contributingUris() {
      return [...contributing];
    },
    get refreshCount() {
      return refreshCount;
    },
    contributes,
    markDirty,
    notifySaved,
    refresh,
    setPinned,
    togglePin,
    onDidChange,
    snapshot,
    dispose,
  };

  const detachTarget = spec.target.onDispose(() => {
    dispose();
  });

  // -------------------------------------------------------------------------

  /**
   * Suffix policy (features/live-update.feature, "Pin a diagram to stop
   * updates"): a pinned diagram shows `(pinned)` *instead of* `(stale)` — the
   * scenario says the pinned indicator replaces the stale one. Staleness is
   * still tracked underneath, which is what makes "unpinning refreshes once"
   * possible.
   */
  function suffix(): string {
    if (pinned) {
      return ' (pinned)';
    }
    return stale ? ' (stale)' : '';
  }

  /**
   * A file contributes when it produced something in the diagram, or when it
   * lives inside the harvested scope *and looks like the same kind of source*.
   *
   * The second half is what lets a brand-new file in a folder diagram show up
   * on the next refresh — it contributed nothing yet, precisely because it did
   * not exist. The extension check keeps the spec's "edits to unrelated files"
   * scenario honest: saving a README or a lockfile inside the folder is not a
   * change to the diagram.
   */
  function contributes(uri: string): boolean {
    if (contributing.has(uri)) {
      return true;
    }
    return scopeContains(spec.scope, uri) && extensions.has(extensionOf(uri));
  }

  function markDirty(uri: string): void {
    if (disposed || stale || !contributes(uri)) {
      return;
    }
    stale = true;
    changed();
  }

  function notifySaved(uri: string): void {
    if (disposed || !contributes(uri)) {
      return;
    }
    if (pinned) {
      // features/live-update.feature: a pinned diagram is a snapshot. It still
      // knows it has drifted, so unpinning can catch up in one go.
      if (!stale) {
        stale = true;
        changed();
      }
      return;
    }
    if (!spec.refreshOnSave()) {
      if (!stale) {
        stale = true;
        changed();
      }
      return;
    }
    scheduleRefresh();
  }

  function scheduleRefresh(): void {
    if (timer !== undefined) {
      scheduler.clearTimeout(timer);
    }
    timer = scheduler.setTimeout(() => {
      timer = undefined;
      void enqueue('save');
    }, debounceMs);
  }

  function refresh(reason: RefreshReason = 'manual'): Promise<void> {
    if (timer !== undefined) {
      // A manual refresh subsumes the pending debounced one.
      scheduler.clearTimeout(timer);
      timer = undefined;
    }
    return enqueue(reason);
  }

  /**
   * The serialisation point. One harvest of a session runs at a time; anything
   * that arrives while one is in flight is coalesced into a single follow-up,
   * and the returned promise resolves only once the queue has drained — so a
   * caller (or a test) can await "the diagram is up to date".
   */
  function enqueue(reason: RefreshReason): Promise<void> {
    if (disposed || !spec.target.isOpen) {
      return Promise.resolve();
    }
    if (loop !== undefined) {
      queued = reason;
      return loop;
    }
    const running = Promise.resolve()
      .then(() => runQueue(reason))
      .finally(() => {
        loop = undefined;
      });
    loop = running;
    return running;
  }

  async function runQueue(first: RefreshReason): Promise<void> {
    let next: RefreshReason | undefined = first;
    while (next !== undefined && !disposed) {
      await runRefresh(next);
      next = queued;
      queued = undefined;
    }
    queued = undefined;
  }

  async function runRefresh(reason: RefreshReason): Promise<void> {
    if (disposed || !spec.target.isOpen) {
      return;
    }
    refreshing = true;
    changed();

    const outcome = await spec.regenerate({ reason, cancellation });

    if (disposed) {
      return;
    }
    refreshing = false;
    refreshCount += 1;

    switch (outcome.status) {
      case 'ok': {
        contributing = new Set(outcome.contributingUris);
        extensions = extensionsOf(contributing);
        stale = false;
        warning = undefined;
        spec.target.update(outcome.payload);
        break;
      }
      case 'empty': {
        // Same rule as the one-shot command: an empty model never replaces a
        // useful diagram. The session stays stale — the picture no longer
        // matches the code and we could not fix it — and says why.
        stale = true;
        warning = outcome.detail ?? 'the last harvest found nothing to draw';
        spec.log?.(`[session] ${spec.title}: refresh found nothing to draw; kept the last diagram`);
        break;
      }
      case 'failed': {
        stale = true;
        warning = outcome.detail ?? 'the last refresh failed';
        spec.log?.(`[session] ${spec.title}: refresh failed — ${warning}`);
        break;
      }
      case 'cancelled': {
        // Leave stale as it was: nothing was learned either way.
        break;
      }
    }

    changed();
  }

  async function setPinned(next: boolean): Promise<void> {
    if (disposed || pinned === next) {
      return;
    }
    pinned = next;
    if (pinned) {
      // Pinning is a snapshot request: drop any pending debounced refresh.
      if (timer !== undefined) {
        scheduler.clearTimeout(timer);
        timer = undefined;
      }
      changed();
      return;
    }
    changed();
    if (stale) {
      // "When I unpin the diagram / Then live updating resumes and staleness is
      // re-evaluated" — one catch-up refresh, not a queue of the saves missed.
      await refresh('unpin');
    }
  }

  function togglePin(): Promise<void> {
    return setPinned(!pinned);
  }

  function onDidChange(listener: (session: DiagramSession) => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function snapshot(): DiagramSessionSnapshot {
    return {
      id: session.id,
      kind: session.kind,
      title: session.title,
      displayTitle: session.displayTitle,
      status: session.status,
      pinned,
      stale,
      warning,
      contributingUris: [...contributing],
      refreshCount,
    };
  }

  function changed(): void {
    if (!disposed) {
      spec.target.setTitle(session.displayTitle);
    }
    for (const listener of [...listeners]) {
      listener(session);
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    refreshing = false;
    if (timer !== undefined) {
      scheduler.clearTimeout(timer);
      timer = undefined;
    }
    queued = undefined;
    detachTarget();
    for (const listener of [...listeners]) {
      listener(session);
    }
    listeners.clear();
  }

  return session;
}

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

/**
 * Every live session, and the fan-out of workspace events to them.
 *
 * Today it holds at most one — the PlantUML preview is a single panel — but the
 * shape is a set on purpose: a canvas session is a second target with its own
 * id, and both want the same save events.
 */
export interface DiagramSessionRegistry {
  /**
   * Take ownership of a session, disposing any existing one with the same id
   * (they would be fighting over one panel). Returns the session.
   */
  adopt(session: DiagramSession): DiagramSession;
  /** The most recently adopted live session, if any. */
  readonly active: DiagramSession | undefined;
  readonly all: readonly DiagramSession[];
  notifySaved(uri: string): void;
  markDirty(uri: string): void;
  onDidChange(listener: (session: DiagramSession | undefined) => void): () => void;
  dispose(): void;
}

export function createDiagramSessionRegistry(): DiagramSessionRegistry {
  /** Insertion-ordered; the last entry is the most recently adopted. */
  const sessions = new Map<string, DiagramSession>();
  const unsubscribes = new Map<string, () => void>();
  const listeners = new Set<(session: DiagramSession | undefined) => void>();

  function announce(): void {
    const current = active();
    for (const listener of [...listeners]) {
      listener(current);
    }
  }

  function active(): DiagramSession | undefined {
    let last: DiagramSession | undefined;
    for (const session of sessions.values()) {
      if (!session.disposed) {
        last = session;
      }
    }
    return last;
  }

  function drop(id: string): void {
    unsubscribes.get(id)?.();
    unsubscribes.delete(id);
    sessions.delete(id);
  }

  return {
    adopt(session: DiagramSession): DiagramSession {
      const existing = sessions.get(session.id);
      if (existing !== undefined && existing !== session) {
        drop(session.id);
        // Detaches only — the panel belongs to the new session now.
        existing.dispose();
      }
      sessions.set(session.id, session);
      unsubscribes.set(
        session.id,
        session.onDidChange((changed) => {
          if (changed.disposed && sessions.get(changed.id) === changed) {
            drop(changed.id);
          }
          announce();
        }),
      );
      announce();
      return session;
    },
    get active() {
      return active();
    },
    get all() {
      return [...sessions.values()];
    },
    notifySaved(uri: string): void {
      for (const session of [...sessions.values()]) {
        session.notifySaved(uri);
      }
    },
    markDirty(uri: string): void {
      for (const session of [...sessions.values()]) {
        session.markDirty(uri);
      }
    },
    onDidChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose(): void {
      for (const session of [...sessions.values()]) {
        session.dispose();
      }
      sessions.clear();
      unsubscribes.clear();
      listeners.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Contributing URIs
// ---------------------------------------------------------------------------

/**
 * Which files a class diagram was built from.
 *
 * Entity and member locations are the obvious half. Relationship endpoints are
 * the half that is easy to miss: an edge may point at a supertype *outside* the
 * harvested scope (src/harvest/vscodeSymbolSource.ts's fallback finds subtypes
 * by asking the supertype), and editing that file genuinely changes the
 * diagram. Ids carry their URI (docs/07-ir-reference.md), so no extra data is
 * needed to recover it.
 *
 * Note the consequence of ids being `<uri>#<qualifiedName>`: a rename changes an
 * id, so a refresh is a delete+add rather than an update. That is fine here —
 * this set is rebuilt wholesale from every successful refresh.
 */
export function contributingUrisOfModel(model: UmlModel): readonly string[] {
  const uris = new Set<string>();
  for (const entity of model.entities) {
    uris.add(entity.location.uri);
    for (const member of entity.members) {
      uris.add(member.location.uri);
    }
  }
  for (const relationship of model.relationships) {
    for (const id of [relationship.from, relationship.to]) {
      const parsed = parseEntityId(id);
      if (parsed !== undefined) {
        uris.add(parsed.uri);
      }
    }
  }
  return [...uris];
}

/**
 * Which files a sequence diagram was built from: the lifelines' declarations,
 * the callables on them, and the call sites. Externals carry no location and
 * contribute nothing — editing `lib.es5.d.ts` is not a thing the user does.
 */
export function contributingUrisOfGraph(graph: CallGraph): readonly string[] {
  const uris = new Set<string>();
  for (const participant of graph.participants) {
    if (participant.location !== undefined) {
      uris.add(participant.location.uri);
    }
  }
  for (const node of graph.nodes) {
    if (node.location !== undefined) {
      uris.add(node.location.uri);
    }
  }
  for (const call of graph.calls) {
    if (call.callSite !== undefined) {
      uris.add(call.callSite.uri);
    }
  }
  return [...uris];
}

/** Is `uri` inside the harvested scope? String comparison — URIs are normalised. */
export function scopeContains(scope: HarvestScope | undefined, uri: string): boolean {
  if (scope === undefined) {
    return false;
  }
  if (scope.kind === 'workspace') {
    return true;
  }
  if (scope.uri === undefined) {
    return false;
  }
  if (scope.kind === 'file') {
    return scope.uri === uri;
  }
  const folder = scope.uri.endsWith('/') ? scope.uri.slice(0, -1) : scope.uri;
  return uri.startsWith(`${folder}/`);
}

function extensionOf(uri: string): string {
  const name = uri.slice(uri.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

function extensionsOf(uris: Iterable<string>): ReadonlySet<string> {
  const extensions = new Set<string>();
  for (const uri of uris) {
    const extension = extensionOf(uri);
    if (extension !== '') {
      extensions.add(extension);
    }
  }
  return extensions;
}
