/**
 * Use cases: the driving side of the hexagon.
 *
 * One module per user gesture. Each takes its adapters as constructor
 * arguments — the composition root (`src/extension.ts`) is the only place that
 * ever calls `new` on one.
 */

export type { ClassDiagramCommand, ClassDiagramDeps, GeneratedDiagram } from './classDiagramCommand';
export { createClassDiagramCommand } from './classDiagramCommand';

/**
 * Live update (boards/project-backlog/08, features/live-update.feature): a
 * session ties a rendered diagram to the files it came from and knows how to
 * regenerate it. The bookkeeping half is `vscode`-free on purpose; only
 * `./liveUpdate.ts` touches the editor.
 */
export type {
  CancellationSignal,
  DiagramKind,
  DiagramPayload,
  DiagramSession,
  DiagramSessionRegistry,
  DiagramSessionSnapshot,
  DiagramSessionSpec,
  DiagramTarget,
  RefreshOutcome,
  RefreshReason,
  RefreshRequest,
  Scheduler,
  SessionStatus,
  TimerHandle,
} from './diagramSession';
export {
  DEFAULT_DEBOUNCE_MS,
  PREVIEW_SESSION_ID,
  contributingUrisOfGraph,
  contributingUrisOfModel,
  createDiagramSession,
  createDiagramSessionRegistry,
  globalScheduler,
  scopeContains,
} from './diagramSession';

export type { LiveUpdate, LiveUpdateDeps } from './liveUpdate';
export { createLiveUpdate, refreshOnSaveEnabled } from './liveUpdate';

export { createPreviewTarget } from './previewTarget';

export type { CanvasCommand, CanvasCommandDeps, OpenedCanvas } from './canvasCommand';
export { createCanvasCommand } from './canvasCommand';

export type {
  GeneratedSequenceDiagram,
  SequenceDiagramCommand,
  SequenceDiagramDeps,
} from './sequenceDiagramCommand';
export { createSequenceDiagramCommand } from './sequenceDiagramCommand';
