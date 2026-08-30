/**
 * The shared canvas message bridge — imported by both the extension host
 * (`src/canvas/`) and the webview app (`webview/canvas/`).
 *
 * Nothing here touches `vscode` or the DOM; see ./protocol.ts for why.
 */

export type {
  CanvasCallGraphMessage,
  CanvasExpandCallMessage,
  CanvasExpandEntityMessage,
  CanvasExportFailedMessage,
  CanvasExportFormat,
  CanvasExportResultMessage,
  CanvasInbound,
  CanvasModelMessage,
  CanvasOutbound,
  CanvasPersistedState,
  CanvasReadyMessage,
  CanvasRequestExportMessage,
  CanvasRevealLocationMessage,
  CanvasStateChangedMessage,
  CanvasThemeKind,
  CanvasThemeMessage,
  CanvasViewport,
} from './protocol';

export {
  CANVAS_PROTOCOL_VERSION,
  callGraphMessage,
  expandCallMessage,
  expandEntityMessage,
  exportFailedMessage,
  exportResultMessage,
  isCanvasInbound,
  isCanvasOutbound,
  modelMessage,
  readyMessage,
  requestExportMessage,
  revealLocationMessage,
  stateChangedMessage,
  themeMessage,
} from './protocol';
