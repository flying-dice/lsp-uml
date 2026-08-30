/**
 * The shape of what `activate()` returns — a **test seam**, not an API.
 *
 * It lives in its own module so `src/extension.ts` can stay what its header
 * says it is: composition and nothing else. Card 31 (COUPLING 0.45) moved a
 * hundred lines of interface and its reasoning out of the composition root for
 * exactly that reason.
 *
 * ## Why a seam is needed at all
 *
 * The extension host can see that a webview panel opened but not what is inside
 * it. So the panels' owners record what they were handed
 * (src/app/previewHost.ts, src/app/canvasHost.ts) and this exposes those
 * records — plus the two host-side message handlers a test cannot reach by
 * clicking inside a webview, and the one genuinely modal step
 * (`showSaveDialog`) a test cannot answer.
 *
 * Everything here is a getter, deliberately: a seam must report the *current*
 * state, not the state at activation. `lastCanvas` is `canvasHost.model` read
 * now, which is why opening a sequence diagram over a class one is visible here
 * rather than cached — that visibility is the whole point of card 31's canvas
 * fix.
 */

import type {
  CanvasCommand,
  CanvasHost,
  DiagramSessionRegistry,
  DiagramSessionSnapshot,
  ExportCommand,
  GeneratedActivityDiagram,
  GeneratedDiagram,
  GeneratedSequenceDiagram,
  GeneratedUseCaseDiagram,
  OpenedCanvas,
  OpenedSequenceCanvas,
  OpenedThreeView,
  PreviewHost,
  ResolveSavePath,
  SequenceCanvasCommand,
  ThreeViewCommand,
} from './app';
import type { SourceLocation } from './ir';

export interface LspUmlTestApi {
  /**
   * The class diagram in the PlantUML preview
   * (src/test/integration/commands.test.ts).
   *
   * `undefined` once something else is showing there — the preview holds one
   * diagram, and since card 31 the host that owns it says so rather than
   * letting two commands each keep a private answer.
   */
  readonly lastDiagram: GeneratedDiagram | undefined;
  /** The same seam for sequence diagrams (src/test/integration/sequenceCommand.test.ts). */
  readonly lastSequenceDiagram: GeneratedSequenceDiagram | undefined;
  /**
   * The same seam for activity diagrams (boards/project-backlog/35,
   * src/test/integration/activityCommand.test.ts). Distinct from
   * `lastSequenceDiagram` on purpose: the two views come from one walk but are
   * two different pictures, and a test that could not tell them apart could not
   * prove the preview is showing the one that was asked for.
   */
  readonly lastActivityDiagram: GeneratedActivityDiagram | undefined;
  /**
   * The derived use-case view in the preview (boards/project-backlog/34,
   * src/test/integration/useCaseCommand.test.ts).
   *
   * It exposes the `UseCaseModel` as well as the rendered source, because the
   * claims worth asserting are about the *model* — which callables were found to
   * receive outside calls, which modules make them, how many call sites — and a
   * test that could only read PlantUML text would be asserting on the emitter
   * instead of on the harvest.
   */
  readonly lastUseCaseDiagram: GeneratedUseCaseDiagram | undefined;
  /**
   * The class diagram on the canvas (src/test/integration/canvas.test.ts). The
   * canvas is handed the whole `UmlModel` rather than rendered text, so this
   * exposes the model the panel is showing.
   */
  readonly lastCanvas: OpenedCanvas | undefined;
  /**
   * The same seam for a *sequence* diagram on the canvas
   * (boards/project-backlog/28, src/test/integration/canvasSequence.test.ts).
   * The canvas is handed the `CallGraph`, so this exposes the graph the panel
   * is drawing — expansions folded in.
   */
  readonly lastSequenceCanvas: OpenedSequenceCanvas | undefined;
  /**
   * The same seam for the experimental 3D system view
   * (boards/project-backlog/30, src/test/integration/threeView.test.ts). The
   * view is handed a `Scene3dModel` — finished sphere coordinates, relationship
   * lines and aggregated call-flow edges — so this exposes that, which is also
   * the only way an extension-host test can see what the webview was asked to
   * draw.
   */
  readonly lastThreeView: OpenedThreeView | undefined;
  /**
   * The live-update seam (src/test/integration/liveupdate.test.ts). Staleness,
   * pinning and the refresh count are host-side state with no UI the extension
   * host can read back — the panel title carries the indicator, but the
   * *reason* for it lives in the session.
   */
  readonly activeSession: DiagramSessionSnapshot | undefined;
  /**
   * The host end of the canvas's `expandEntity` message, exposed so
   * src/test/integration/canvasRender.test.ts can exercise it. The real caller
   * is the canvas panel's `onExpandEntity` handler below — a webview cannot be
   * driven from an extension-host test, so the use case is reached directly
   * instead of through a webview that is not there.
   */
  expandCanvasEntity(entityId: string): Promise<void>;
  /**
   * The host end of the canvas's `expandCall` message
   * (features/generate-sequence-diagram.feature, "Expanding depth from within
   * the diagram"), exposed for the same reason `expandCanvasEntity` is. The
   * webview half — that the affordance exists, that clicking it posts the
   * message — is covered by the Storybook play functions.
   */
  expandCanvasCall(callNodeId: string, location: SourceLocation): Promise<void>;
  /**
   * The export seam (boards/project-backlog/11,
   * src/test/integration/export.test.ts). `showSaveDialog` is a modal an
   * extension-host test cannot answer, so the file-choosing step is swappable;
   * everything either side of it — producing the bytes, naming the file,
   * writing it — is the same code the user's gesture runs.
   *
   * This one *swaps live behaviour*, which is exactly why it belongs under
   * `__test` and not on a public surface.
   */
  useResolveSavePath(resolve: ResolveSavePath): () => void;
}

/** Everything under `LspUmlApi.__test`, assembled from what already exists. */
export function createTestSeam(parts: {
  readonly preview: PreviewHost;
  readonly canvas: CanvasHost;
  readonly canvasDiagram: CanvasCommand;
  readonly sequenceCanvas: SequenceCanvasCommand;
  readonly threeView: ThreeViewCommand;
  readonly exports: ExportCommand;
  readonly sessions: DiagramSessionRegistry;
}): LspUmlTestApi {
  return {
    get lastDiagram() {
      return parts.preview.classDiagram;
    },
    get lastSequenceDiagram() {
      return parts.preview.sequenceDiagram;
    },
    get lastActivityDiagram() {
      return parts.preview.activityDiagram;
    },
    get lastUseCaseDiagram() {
      return parts.preview.useCaseDiagram;
    },
    get lastCanvas() {
      return parts.canvas.model;
    },
    get lastSequenceCanvas() {
      return parts.canvas.callGraph;
    },
    get lastThreeView() {
      return parts.threeView.lastThreeView;
    },
    get activeSession() {
      return parts.sessions.active?.snapshot();
    },
    expandCanvasEntity: (entityId: string) => parts.canvasDiagram.expand(entityId),
    expandCanvasCall: (callNodeId: string, location: SourceLocation) =>
      parts.sequenceCanvas.expandCall(callNodeId, location),
    useResolveSavePath: (resolve: ResolveSavePath) => parts.exports.useResolveSavePath(resolve),
  };
}
