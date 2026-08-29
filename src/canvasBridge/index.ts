/**
 * The shared canvas message bridge — imported by both the extension host
 * (`src/canvas/`) and the webview app (`webview/canvas/`).
 *
 * Nothing here touches `vscode` or the DOM; see ./protocol.ts for why.
 */

export type {
  CanvasInbound,
  CanvasModelMessage,
  CanvasExpandEntityMessage,
  CanvasOutbound,
  CanvasPersistedState,
  CanvasReadyMessage,
  CanvasRevealLocationMessage,
  CanvasStateChangedMessage,
  CanvasThemeKind,
  CanvasThemeMessage,
  CanvasViewport,
} from './protocol';

export {
  CANVAS_PROTOCOL_VERSION,
  expandEntityMessage,
  isCanvasInbound,
  isCanvasOutbound,
  modelMessage,
  readyMessage,
  revealLocationMessage,
  stateChangedMessage,
  themeMessage,
} from './protocol';
