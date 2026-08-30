/**
 * The shared 3D-view message bridge — imported by both the extension host
 * (`src/three/`) and the webview app (`webview/three/`).
 *
 * Nothing here touches `vscode` or the DOM; see ./protocol.ts for why it is a
 * separate surface from `src/canvasBridge/`.
 */

export type {
  ThreeCameraState,
  ThreeInbound,
  ThreeOutbound,
  ThreePersistedState,
  ThreeReadyMessage,
  ThreeRevealLocationMessage,
  ThreeSceneMessage,
  ThreeStateChangedMessage,
  ThreeThemeKind,
  ThreeThemeMessage,
} from './protocol';

export {
  THREE_PROTOCOL_VERSION,
  isThreeInbound,
  isThreeOutbound,
  sceneMessage,
  threeReadyMessage,
  threeRevealLocationMessage,
  threeStateChangedMessage,
  threeThemeMessage,
} from './protocol';
