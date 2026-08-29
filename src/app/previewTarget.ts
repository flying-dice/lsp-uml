/**
 * The {@link DiagramTarget} adapter for the PlantUML preview panel.
 *
 * Deliberately tiny, and deliberately `vscode`-free: it depends on the
 * `PlantumlPreview` *port* (src/preview/types.ts), not on the panel class, so it
 * runs under bare vitest against a fake. Everything panel-shaped —
 * `createWebviewPanel`, the CSP, the message bridge — stays behind that port.
 *
 * This is the template for the canvas: `createCanvasTarget(panel)` returning the
 * same four members, forwarding `{ kind: 'model' }` payloads to
 * `CanvasPanel.show`/`update`, is all a canvas session needs
 * (boards/project-backlog/08 journal).
 */

import type { PlantumlPreview } from '../preview';
import type { DiagramPayload, DiagramTarget } from './diagramSession';

export function createPreviewTarget(preview: PlantumlPreview): DiagramTarget {
  return {
    update(payload: DiagramPayload): void {
      // The preview renders text. A `model` payload belongs to the canvas
      // target; ignoring it here keeps the union open for that adapter without
      // this one having to know the IR.
      if (payload.kind === 'plantuml') {
        preview.update(payload.source);
      }
    },
    setTitle(title: string): void {
      preview.setTitle(title);
    },
    onDispose(listener: () => void): () => void {
      const subscription = preview.onDidDispose(listener);
      return () => {
        subscription.dispose();
      };
    },
    get isOpen(): boolean {
      return preview.isOpen;
    },
  };
}
