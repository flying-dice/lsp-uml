/**
 * Entry point for the preview webview bundle (`out/media/preview/preview.js`).
 *
 * Deliberately the only file in this app that touches `document` or `window`
 * directly. It does three things and stops: look the elements up, build the
 * client, boot the engine. Everything that could go wrong in an interesting way
 * lives in a module ./client.ts can be handed instead.
 *
 * Boot order matters and matches the inline controller it replaces exactly:
 * listeners and the initial paint first, then the engine import, then `ready`.
 * The engine load is the slow step (~5 MB of TeaVM PlantUML plus Viz.js), and
 * doing it last is what makes the zoom buttons and the source pane work while
 * it is still in flight.
 */

import { BOOT_ELEMENT_ID, parseBoot } from './boot';
import { ENGINE_LOAD_FAILURE_PREFIX, ENGINE_LOAD_FAILURE_SUFFIX, createPreviewClient } from './client';
import type { PreviewElements } from './client';
import { loadEngine } from './engine';
import { readyMessage } from '../../../src/preview/protocol';
import { acquirePreviewApi } from './vscodeApi';

/**
 * Throws rather than returning null: every one of these ids is written by
 * src/preview/html.ts in the same commit as this file, so a miss is a build
 * mismatch and failing loudly in the console beats silently losing a button.
 */
function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`preview: the document has no #${id}`);
  }
  return element as T;
}

function collectElements(): PreviewElements {
  return {
    body: document.body,
    diagram: required('diagram'),
    sourcePane: required('source'),
    status: required('status'),
    zoomLabel: required('zoom-label'),
    toggleButton: required('toggle-source'),
    zoomIn: required('zoom-in'),
    zoomOut: required('zoom-out'),
    zoomReset: required('zoom-reset'),
    copyButton: required('copy-source'),
  };
}

const boot = parseBoot(document.getElementById(BOOT_ELEMENT_ID)?.textContent);
const api = acquirePreviewApi();
const client = createPreviewClient({ elements: collectElements(), api, source: boot.source });

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  client.receive(event.data);
});

client.start();

loadEngine(boot.plantumlUri).then(
  (renderToString) => {
    client.useEngine(renderToString);
  },
  (error: unknown) => {
    client.failEngine(ENGINE_LOAD_FAILURE_PREFIX + String(error) + ENGINE_LOAD_FAILURE_SUFFIX);
  },
);

api.postMessage(readyMessage());
