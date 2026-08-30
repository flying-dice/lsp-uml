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
 * **Class *and* sequence diagrams** since card 28. It used to be class-only,
 * because the canvas drew entity boxes from a `UmlModel` and a `CallGraph` is
 * not one (decisions/08-sequence-call-model.md) — honouring the setting for
 * `lsp-uml.generateSequenceDiagram` would have opened an empty canvas. The
 * canvas now has a sequence view of its own
 * (decisions/14-canvas-sequence-layout.md), so that limit is gone and both
 * commands read this setting. `lsp-uml.openInCanvas` still ignores it: the user
 * has just named the target.
 *
 * Read fresh, in the composition root, so the choice of *which use case a
 * gesture runs* stays where composition lives (src/extension.ts).
 */
export function defaultRenderer(): RendererChoice {
  const value = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<string>('defaultRenderer', 'plantuml');
  return value === 'canvas' ? 'canvas' : 'plantuml';
}

/**
 * `lsp-uml.signatures` (decisions/15-hover-display-signatures.md, card 29).
 *
 * Default `on`: tsserver reports `DocumentSymbol.detail: ""` for every member
 * (docs/04 §"Spike corrections" 1), so without the hover pass a TypeScript
 * diagram shows member *names* and nothing else — no parameters, no return
 * types. `off` is for a slow server or a scope big enough that one hover per
 * bare member is not worth it.
 *
 * Read here rather than in `src/harvest/`: that package is settings-free by
 * contract, so it takes the answer as a `HarvestOptions` field
 * (src/ir/ports.ts) and never learns that a Settings UI exists.
 */
export function signatureLookup(): 'on' | 'off' {
  const value = vscode.workspace.getConfiguration(CONFIG_SECTION).get<string>('signatures', 'on');
  return value === 'off' ? 'off' : 'on';
}

/** Bounds match the `package.json` schema; a hand-edited settings file may not. */
export const MIN_USE_CASE_LOOKUPS = 10;
export const MAX_USE_CASE_LOOKUPS = 2_000;
export const DEFAULT_USE_CASE_LOOKUPS = 200;

/**
 * `lsp-uml.useCase.maxCallerLookups`
 * (decisions/17-derived-use-case-view.md, card 34).
 *
 * How many callables a boundary scan asks "who calls you?" about. 200 by
 * default, which covers a normal folder and stops a whole-`src` gesture from
 * becoming hundreds of round trips. It is a *cap*, never a silent one: past it
 * the view's legend says how many of how many were scanned.
 *
 * Read here rather than in `src/harvest/`, for the reason
 * {@link signatureLookup} gives — that package is settings-free by contract and
 * takes the answer as a `UseCaseOptions` field (src/ir/ports.ts).
 */
export function useCaseLookupBudget(): number {
  const value = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<number>('useCase.maxCallerLookups', DEFAULT_USE_CASE_LOOKUPS);
  return clampLookups(value);
}

export function clampLookups(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_USE_CASE_LOOKUPS;
  }
  return Math.min(MAX_USE_CASE_LOOKUPS, Math.max(MIN_USE_CASE_LOOKUPS, Math.floor(value)));
}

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
