/**
 * Inbound message routing for the preview webview.
 *
 * The point of this module is the import on the next line. The preview client
 * used to be a template literal in src/preview/html.ts, so it could not import
 * anything: it re-implemented the inbound check as
 * `message.type === 'render' && typeof message.source === 'string'` and left
 * `isPreviewInbound` to run on the host side only. Two checks, one protocol,
 * and nothing to stop them drifting — the *typed* bridge covered exactly half
 * the bridge.
 *
 * Now the real guard runs where the messages actually arrive. It is stricter
 * than the hand-written checks were (a `requestExport` needs a non-empty id, a
 * known format and a finite positive scale), which costs nothing because every
 * message the host sends is built by `requestExportMessage`/`renderMessage`
 * from the same file.
 */

import type { PreviewExportFormat } from '../../../src/preview/protocol';
import { isPreviewInbound } from '../../../src/preview/protocol';

/**
 * What the client should *do* about a message — the routing decision, separated
 * from doing it so it can be asserted without a DOM (./routing.test.ts).
 */
export type PreviewCommand =
  | { readonly kind: 'render'; readonly source: string }
  | {
      readonly kind: 'export';
      readonly requestId: string;
      readonly format: PreviewExportFormat;
      readonly scale: number;
    }
  /** Not for us, or malformed. Dropped silently, as it always was. */
  | { readonly kind: 'ignore' };

const IGNORE: PreviewCommand = { kind: 'ignore' };

/** Route one `MessageEvent.data`. Never throws; anything unknown is ignored. */
export function routeInbound(raw: unknown): PreviewCommand {
  if (!isPreviewInbound(raw)) {
    return IGNORE;
  }
  if (raw.type === 'render') {
    return { kind: 'render', source: raw.source };
  }
  return {
    kind: 'export',
    requestId: raw.requestId,
    format: raw.format,
    scale: raw.scale,
  };
}
