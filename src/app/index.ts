/**
 * Use cases: the driving side of the hexagon.
 *
 * One module per user gesture. Each takes its adapters as constructor
 * arguments — the composition root (`src/extension.ts`) is the only place that
 * ever calls `new` on one.
 */

export type { ClassDiagramCommand, ClassDiagramDeps } from './classDiagramCommand';
export { createClassDiagramCommand } from './classDiagramCommand';

/**
 * One owner per panel (card 31). Each host owns its panel handle, its single
 * diagram-session slot and the tagged record of what that panel was last
 * handed — so "what is on screen" has exactly one answer and no use case keeps
 * a copy that another can silently invalidate.
 */
export type {
  CallExpansion,
  CanvasContent,
  CanvasExpansionMemory,
  CanvasHost,
  CanvasHostDeps,
  CanvasSessionRequest,
  OpenedCanvas,
  OpenedSequenceCanvas,
} from './canvasHost';
export { createCanvasHost } from './canvasHost';
export type {
  GeneratedActivityDiagram,
  GeneratedDiagram,
  GeneratedSequenceDiagram,
  GeneratedUseCaseDiagram,
  PreviewContent,
  PreviewHost,
  PreviewHostDeps,
  PreviewSessionRequest,
} from './previewHost';
export { createPreviewHost } from './previewHost';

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
  createDiagramSession,
  globalScheduler,
} from './diagramSession';

/**
 * The registry of live sessions — split out of `./diagramSession.ts` by card 31
 * (SRP 0.5). The state machine and the set of live targets are different jobs
 * that change for different reasons.
 *
 * The IR traversal that used to sit alongside them (`contributingUrisOfModel`,
 * `contributingUrisOfGraph`, `scopeContains`) is not re-exported here at all —
 * it lives in `src/ir/contributing.ts` and callers import it from `src/ir`.
 */
export type { DiagramSessionRegistry } from './diagramSessionRegistry';
export { createDiagramSessionRegistry } from './diagramSessionRegistry';

/**
 * The command ids the manifest contributes, so the host code and the status-bar
 * item cannot drift from each other (card 31, DRY 0.35).
 */
export type { CommandId } from './commandIds';
export { COMMAND_IDS } from './commandIds';

/** "What did the user point at?" — shared by the three URI-scoped commands. */
export type { HarvestTarget } from './harvestTarget';
export { basenameOfUri, resolveHarvestTarget } from './harvestTarget';

export type { LiveUpdate, LiveUpdateDeps } from './liveUpdate';
export { createLiveUpdate, refreshOnSaveEnabled } from './liveUpdate';

export { createPreviewTarget } from './previewTarget';
export { createCanvasTarget } from './canvasTarget';

export type { CanvasCommand, CanvasCommandDeps } from './canvasCommand';
export { createCanvasCommand } from './canvasCommand';

/**
 * Export (boards/project-backlog/11, features/export.feature) — three modules
 * since card 31: choosing the format (`./exportCommand.ts`), producing the
 * bytes (`./exportArtifacts.ts`) and saving them (`./exportSave.ts`).
 */
export type { ExportCommand, ExportDeps } from './exportCommand';
export { createExportCommand } from './exportCommand';
export type {
  ArtifactSource,
  ArtifactSourceDeps,
  CanvasDiagram,
  ExportArtifact,
  ExportFormat,
  ExportRenderer,
  ImageFormat,
  PlantumlDiagram,
} from './exportArtifacts';
export {
  EXPORT_FORMATS,
  activeRenderer,
  createArtifactSource,
  isExportFormat,
} from './exportArtifacts';
export type { ExportMemento, ResolveSavePath, SavePipeline, SaveRequest } from './exportSave';
export { LAST_DIRECTORY_KEY, createSavePipeline } from './exportSave';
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
  useCaseLookupBudget,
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
export { createThreeViewCommand } from './threeViewCommand';

/** The 3D view's bounded call-flow pass, and the two caps decision 16 fixes. */
export type { CallFlowPassDeps, Root } from './callFlowPass';
export {
  CALL_DEPTH,
  ROOT_CAP,
  emptyCallBudget,
  sampleCallFlows,
  selectRoots,
} from './callFlowPass';

/**
 * One walk, two deliveries (card 31, SRP 0.6). The shared resolve-and-harvest
 * step answers every failure mode in one voice; the two command modules do
 * nothing but deliver what it produced.
 */
export type {
  CallView,
  Harvested,
  SequenceHarvest,
  SequenceHarvestDeps,
} from './sequenceHarvest';
export { DEFAULT_MAX_DEPTH, createSequenceHarvest, sequenceTitle } from './sequenceHarvest';

export type { SequenceDiagramCommand, SequenceDiagramDeps } from './sequenceDiagramCommand';
export { createSequenceDiagramCommand } from './sequenceDiagramCommand';

/**
 * The derived use-case view (boards/project-backlog/34,
 * decisions/17-derived-use-case-view.md). Folder-scoped like the class diagram,
 * behind its own port because a `UseCaseModel` is neither a `UmlModel` nor a
 * `CallGraph`.
 */
export type { UseCaseDiagramCommand, UseCaseDiagramDeps } from './useCaseDiagramCommand';
export {
  createUseCaseDiagramCommand,
  useCaseDiagramTitle,
  useCaseTitle,
} from './useCaseDiagramCommand';

/**
 * The activity view (boards/project-backlog/35,
 * decisions/18-call-flow-activity-view.md): a third client of the same walk,
 * drawing the call graph as a flow of actions rather than a conversation.
 */
export type { ActivityDiagramCommand, ActivityDiagramDeps } from './activityDiagramCommand';
export { activityTitle, createActivityDiagramCommand } from './activityDiagramCommand';

export type { SequenceCanvasCommand, SequenceCanvasDeps } from './sequenceCanvasCommand';
export { createSequenceCanvasCommand } from './sequenceCanvasCommand';
