/**
 * Reading the editor theme out of the classes VS Code puts on `<body>`.
 *
 * The preview needs this as *data*, not as CSS: `@plantuml/core` renders its
 * own palette, so `renderToString(…, { dark })` has to be told which one. The
 * host swaps the body classes when the colour theme changes and the client
 * re-renders (src/preview/html.ts's theme note), which is what makes the
 * diagram itself follow the theme rather than just the chrome around it.
 */

/** The body classes VS Code sets, and which of them mean "render dark". */
export const DARK_BODY_CLASSES: readonly string[] = ['vscode-dark', 'vscode-high-contrast'];

/**
 * True when the diagram should be rendered in PlantUML's dark palette.
 *
 * Note that `vscode-high-contrast-light` starts with `vscode-high-contrast`,
 * so this deliberately matches whole class *tokens* rather than substrings —
 * the same thing `classList.contains` does, now testable without a DOM.
 */
export function isDarkTheme(classes: Iterable<string>): boolean {
  for (const token of classes) {
    if (DARK_BODY_CLASSES.includes(token)) {
      return true;
    }
  }
  return false;
}
