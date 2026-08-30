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
  CANVAS_SESSION_ID,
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
export { createCanvasTarget } from './canvasTarget';

export type { CanvasCommand, CanvasCommandDeps, OpenedCanvas } from './canvasCommand';
export { createCanvasCommand } from './canvasCommand';

/** Export (boards/project-backlog/11, features/export.feature). */
export type {
  CanvasDiagram,
  ExportArtifact,
  ExportCommand,
  ExportDeps,
  ExportFormat,
  ExportMemento,
  ExportRenderer,
  ImageFormat,
  PlantumlDiagram,
  ResolveSavePath,
  SaveRequest,
} from './exportCommand';
export {
  EXPORT_FORMATS,
  LAST_DIRECTORY_KEY,
  activeRenderer,
  createExportCommand,
  isExportFormat,
} from './exportCommand';
export {
  basenameOfPath,
  exportBaseName,
  pathOfUri,
  slugify,
  sourceFolderOf,
  stripExtension,
} from './exportNaming';

/** Settings read fresh at the point of use (boards/project-backlog/11, 23). */
export type { RendererChoice } from './settings';
export {
  DEFAULT_PNG_SCALE,
  MAX_PNG_SCALE,
  MIN_PNG_SCALE,
  clampScale,
  defaultRenderer,
  pngExportScale,
  signatureLookup,
} from './settings';

/**
 * The experimental 3D system view (boards/project-backlog/30,
 * decisions/16-3d-system-view.md). Deliberately session-free — see the module
 * header for what that defers.
 */
export type {
  OpenedThreeView,
  ThreeViewCommand,
  ThreeViewCommandDeps,
} from './threeViewCommand';
export { CALL_DEPTH, ROOT_CAP, createThreeViewCommand } from './threeViewCommand';

export type {
  GeneratedSequenceDiagram,
  OpenedSequenceCanvas,
  SequenceDiagramCommand,
  SequenceDiagramDeps,
} from './sequenceDiagramCommand';
export { createSequenceDiagramCommand } from './sequenceDiagramCommand';
