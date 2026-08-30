/**
 * Global Storybook wiring for the canvas components.
 *
 * Two jobs, and only two:
 *
 * 1. **Load the real stylesheet.** `webview/canvas/src/app.css` is the file the
 *    extension ships (compiled by `@tailwindcss/cli` in
 *    webview/canvas/build.mjs); here it goes through `@tailwindcss/vite`
 *    instead. Same input, same `@theme` mapping, same svelte-flow layer order —
 *    so a story is styled by the production tokens rather than by a Storybook
 *    approximation of them.
 * 2. **Supply the VS Code half of the theme.** See `vscode-theme.css`: outside
 *    a webview nothing defines `--vscode-*`, so every token would fall through
 *    to its dark literal fallback and "light theme" would be untestable.
 *
 * The theme is both a toolbar global (for browsing) and a story parameter (for
 * the headless run, where nobody is clicking a toolbar): `parameters.vscodeTheme`
 * wins when a story pins one, otherwise the toolbar's choice applies. That is
 * what lets the light/dark pairs in `CanvasGraph.stories.ts` assert themselves
 * under `npm run test:storybook`.
 */

import '../webview/canvas/src/app.css';
import './vscode-theme.css';

import type { Decorator, Preview } from '@storybook/svelte';

export type VsCodeTheme = 'dark' | 'light';

/**
 * Paint the document element, not a wrapper: `@theme` declares the shadcn
 * tokens on `:root`, and a `var()` in a `:root` declaration resolves against
 * `:root`. See the long note in `vscode-theme.css`.
 */
const withVsCodeTheme: Decorator = (story, context) => {
  const pinned = context.parameters['vscodeTheme'] as VsCodeTheme | undefined;
  const chosen = (context.globals['vscodeTheme'] as VsCodeTheme | undefined) ?? 'dark';
  document.documentElement.dataset['vscodeTheme'] = pinned ?? chosen;
  return story();
};

const preview: Preview = {
  decorators: [withVsCodeTheme],
  globalTypes: {
    vscodeTheme: {
      description: 'Which VS Code colour theme the --vscode-* variables imitate',
      toolbar: {
        title: 'VS Code theme',
        icon: 'contrast',
        items: [
          { value: 'dark', title: 'Dark Modern' },
          { value: 'light', title: 'Light Modern' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { vscodeTheme: 'dark' },
  parameters: {
    layout: 'fullscreen',
    controls: { expanded: false },
    // The canvas is chrome-less inside a webview; Storybook's own backgrounds
    // addon would paint over the `--vscode-editor-background` we are testing.
    backgrounds: { disable: true },
  },
};

export default preview;
