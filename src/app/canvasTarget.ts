/**
 * The {@link DiagramTarget} adapter for the interactive canvas panel
 * (boards/project-backlog/23).
 *
 * The sibling of `./previewTarget.ts`, and deliberately just as small. It
 * depends on the `CanvasPanel` *port* (src/canvas/types.ts), not on the panel
 * class, so it runs under bare vitest against a fake and stays `vscode`-free.
 *
 * The only asymmetry with the preview is which payload kinds it understands:
 * the canvas is handed the whole IR and does its own rendering and layout, so
 * it takes `{ kind: 'model' }` (a class diagram) and `{ kind: 'callgraph' }` (a
 * sequence diagram, card 28) and ignores `{ kind: 'plantuml' }`. That is the
 * union working as intended — a session can drive either target without
 * knowing which it has (src/app/diagramSession.ts).
 *
 * ## Why `update` and not `show`
 *
 * A session only ever *re*-renders a diagram that is already on screen: the
 * one-shot command opened the panel, and the session took over from there. So
 * this calls `update`, which is a no-op when the panel is closed, rather than
 * `show`, which would re-open a panel the user had deliberately shut. Closing
 * the panel is how a user ends a session, and `onDispose` below is how the
 * session finds out.
 */

import type { CanvasPanel } from '../canvas';
import type { DiagramPayload, DiagramTarget } from './diagramSession';

export function createCanvasTarget(canvas: CanvasPanel): DiagramTarget {
  return {
    update(payload: DiagramPayload): void {
      // The canvas draws a model or a call graph. A `plantuml` payload belongs
      // to the preview target; ignoring it here keeps the union open without
      // this adapter having to know what PlantUML is.
      if (payload.kind === 'model') {
        canvas.update(payload.model);
        return;
      }
      if (payload.kind === 'callgraph') {
        canvas.updateCallGraph(payload.graph);
      }
    },
    setTitle(title: string): void {
      canvas.setTitle(title);
    },
    onDispose(listener: () => void): () => void {
      const subscription = canvas.onDidDispose(listener);
      return () => {
        subscription.dispose();
      };
    },
    get isOpen(): boolean {
      return canvas.isOpen;
    },
  };
}
