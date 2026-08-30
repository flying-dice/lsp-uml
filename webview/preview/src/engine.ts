/**
 * The `@plantuml/core` engine, given a type.
 *
 * `@plantuml/core` is the official TeaVM JavaScript build of PlantUML and ships
 * no type declarations. It is a **browser** module — it needs a DOM, so it runs
 * here rather than in the extension host (decisions/05) — and it is loaded by
 * dynamic `import()` of an `asWebviewUri`, which is a URL known only at run
 * time. So this is the one genuinely untyped edge of the client, and it is
 * confined to this file: everything downstream sees {@link RenderToString}.
 *
 * `viz-global.js` must already have run as a classic script (it defines
 * `window.Viz`, the Graphviz/WebAssembly layout engine) before this import
 * resolves. src/preview/html.ts orders the two script tags to guarantee it.
 */

/** How PlantUML hands back a diagram: callbacks, not a promise. */
export type RenderToString = (
  lines: readonly string[],
  onSuccess: (svg: string) => void,
  onError: (error: unknown) => void,
  options: { readonly dark: boolean },
) => void;

/** Split source the way the engine wants it: one array element per line, any line ending. */
export function toEngineLines(source: string): string[] {
  return source.split(/\r\n|\r|\n/);
}

/**
 * Load the engine module and pull `renderToString` off it.
 *
 * Rejects when the module fails to load *or* loads without the export — a
 * `renderToString` that is not a function would otherwise fail later, at the
 * first render, with a much worse message.
 */
export async function loadEngine(plantumlUri: string): Promise<RenderToString> {
  const module: unknown = await import(/* @vite-ignore */ plantumlUri);
  const candidate = (module as Record<string, unknown> | null)?.renderToString;
  if (typeof candidate !== 'function') {
    throw new Error('the module loaded but exported no renderToString');
  }
  return candidate as RenderToString;
}
