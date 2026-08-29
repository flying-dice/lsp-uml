/**
 * Canvas webview entry point.
 *
 * Two jobs, both of which have to happen exactly once per page:
 *
 * 1. `acquireVsCodeApi()` — the VS Code webview API can only be acquired once;
 *    a second call throws. It is acquired here and injected into the bridge, so
 *    every other module takes it as a parameter and stays testable.
 * 2. Mount `App` into the `#canvas-root` element that src/canvas/html.ts writes.
 *
 * The `ready` handshake that pulls the model down lives in `App.svelte`, not
 * here: it must not fire before the component is listening for `message`.
 */

import { mount } from 'svelte';

import App from './App.svelte';
import { createBridge, type VsCodeApi } from './bridge';

declare function acquireVsCodeApi(): VsCodeApi;

const root = document.getElementById('canvas-root');
if (root === null) {
  throw new Error('canvas: #canvas-root is missing from the webview document');
}

mount(App, { target: root, props: { bridge: createBridge(acquireVsCodeApi()) } });
