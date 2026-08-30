/**
 * Settings the use cases read, each one read *fresh* at the point of use so a
 * change in the Settings UI takes effect without a reload.
 *
 * `lsp-uml.refreshOnSave` is the odd one out and stays in `./liveUpdate.ts`
 * next to the only code that reads it (src/app/liveUpdate.ts:40-42); moving it
 * here would be churn for its own sake.
 */

import * as vscode from 'vscode';

const CONFIG_SECTION = 'lsp-uml';

/** Which render target a diagram opens in when the user did not say. */
export type RendererChoice = 'plantuml' | 'canvas';

/**
 * `lsp-uml.defaultRenderer` (features/render-targets.feature, "Default render
 * target is a user setting").
 *
 * Default `plantuml`: it renders faster, has no layout step, and is the target
 * every scenario in phase 1 assumes. Anything unrecognised falls back to it
 * rather than being trusted — a settings file is user-editable text.
 *
 * **Class diagrams only.** `lsp-uml.generateSequenceDiagram` ignores this,
 * because the canvas has no sequence renderer at all: it draws entity boxes and
 * relationship edges from a `UmlModel`, and a `CallGraph` is neither
 * (decisions/08-sequence-call-model.md). Honouring the setting there would mean
 * opening an empty canvas. Recorded as a known limit on
 * boards/project-backlog/23 and in features/render-targets.feature.
 */
export function defaultRenderer(): RendererChoice {
  const value = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<string>('defaultRenderer', 'plantuml');
  return value === 'canvas' ? 'canvas' : 'plantuml';
}

/** Bounds match the `package.json` schema; a hand-edited settings file may not. */
export const MIN_PNG_SCALE = 1;
export const MAX_PNG_SCALE = 8;
export const DEFAULT_PNG_SCALE = 2;

/**
 * `lsp-uml.export.pngScale` — the raster multiplier for a PNG export
 * (boards/project-backlog/11). 2× by default: a 1× PNG of a class diagram is
 * unreadable on a high-DPI display, and the SVG export is there for anyone who
 * wants resolution independence.
 */
export function pngExportScale(): number {
  const value = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<number>('export.pngScale', DEFAULT_PNG_SCALE);
  return clampScale(value);
}

export function clampScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_PNG_SCALE;
  }
  return Math.min(MAX_PNG_SCALE, Math.max(MIN_PNG_SCALE, value));
}
