# PlantUML Renderer and Preview

Two pieces, deliberately separate: `src/render/plantuml/` turns the IR into PlantUML text, and
`src/preview/` turns that text into a picture inside VS Code.

# The emitter

The first renderer (decisions/03-pluggable-renderers-plantuml-first.md). It turns a
[UML IR](07-ir-reference.md) model into PlantUML class-diagram source text — nothing else.
Turning that text into a picture is the preview's job, not the renderer's.

Everything here is pure: no `vscode`, no I/O, no clock, no randomness. The same model with the
same options always produces byte-identical output, which is what makes golden tests and
"did anything actually change?" checks possible. The boundary is enforced by lint —
`src/render/**` may not import `vscode` or `src/harvest/**` (see `eslint.config.mjs`).

## The entry points

Two pure functions, and nothing wrapping them:

```ts
import { emitClassDiagram, emitSequenceDiagram } from './render';

const source = emitClassDiagram(model, { groupBy: 'directory', title: 'Library' });
```

There was a `Renderer<TOptions>`/`RenderArtifact` port here until 2026-08-31 (decision 03). It was
implemented once, by `plantumlRenderer`, and called by nothing: the commands, the preview and the
export path all import the emitter directly, and the two interactive renderers never produce an
artifact at all — they receive the IR over a bridge and draw it in a webview. It was deleted in the
wave-2 clean-code sprint (boards/project-backlog/31); see the dated amendment on
decisions/03-pluggable-renderers-plantuml-first.md and the as-built note in docs/02-architecture.md.

## Mapping

| IR | PlantUML |
| --- | --- |
| `class` | `class` |
| `class` owning an abstract member | `abstract class` — UML says a class with an abstract operation is abstract; the IR has no entity-level flag, so this is *derived*, never guessed |
| `interface` | `interface` |
| `enum` | `enum` |
| `struct` | `class … <<struct>>` |
| `trait` | `interface … <<trait>>` |
| `unknown` | `class … <<unknown>>` |
| `inheritance` | `--\|>` |
| `implementation` | `..\|>` |
| `association` | `-->` |
| `dependency` | `..>` |
| relationship `label` | `A --> B : label` |
| visibility `public/private/protected/package` | `+` / `-` / `#` / `~`; `unknown` emits no symbol (never silently promoted to public) |
| `isStatic` / `isAbstract` | `{static}` / `{abstract}` modifiers, before the visibility symbol |
| `method`, `constructor` | trailing `()` so PlantUML files it as an operation, not an attribute |
| `field`, `property` | `name : detail` |
| `enumMember` | bare name — enum constants carry no visibility in UML notation |

`detail` is display-only (docs/07): it is rendered, never parsed. Where a server supplies
`(a: string): void` the parens are reused verbatim; otherwise the emitter appends `()` and shows
the detail as a return type.

Every entity is declared as `<keyword> "<qualifiedName>" as <alias>`. The quoted label is the IR
qualified name verbatim, so `Library.Book` and `Box<T>` read correctly; the alias is a sanitized,
collision-free identifier, because PlantUML identifiers may not contain `.`, `<`, `>` or spaces.
Two entities with the same qualified name in different files get `Book` and `Book_2`.

## Determinism

- Entities are sorted by `qualifiedName`, then `id`.
- Relationships are sorted by rendered `from` alias, then `to` alias, then kind.
- Members keep IR order. Harvest order is the language server's order — *not* source order
  (the integration probes show this for TypeScript) — but it is stable, so the emitter preserves
  it rather than imposing its own; sorting members belongs in harvest, where the positions live.
- Comparisons are code-unit, deliberately not `localeCompare`: collation treats `.`, `<` and `_`
  as low-weight punctuation and varies with the host's ICU data, which would make golden output
  environment-dependent.

## Dangling relationship endpoints

`mergeModels` never drops a relationship whose endpoint is outside the harvest scope (docs/07).
The emitter therefore has to make a call, and it does so visibly:

- `danglingEndpoints: 'stub'` (**default**) — declares the missing endpoint as
  `class "Member" as Member <<external>>` under a `' endpoints outside the harvest scope` comment,
  and draws the edge. The reader sees the relationship *and* that the target was not harvested.
- `danglingEndpoints: 'skip'` — drops those edges and emits
  `' N relationship(s) omitted: endpoint outside the harvest scope`.

Silently dropping them is not an option either way.

## Partial data is disclosed, never hidden

When any entity reports a `completeness` axis below `full`, or `meta.notes` is non-empty, the
diagram ends with a note:

```
note as PARTIAL_DATA
Partial data — this diagram is not a complete picture:
* inheritance missing — the language server exposes no type hierarchy
* associations partial — some typed member references were not resolved
end note
```

The worst level across entities wins per axis. This is the mechanism decision 07 asks for:
a diagram whose entities report `inheritance: 'none'` must never be presented as a complete
hierarchy. Pass `completenessNote: false` to suppress it (export flows that badge partiality
elsewhere).

## Options

| Option | Default | Effect |
| --- | --- | --- |
| `title` | – | emits `title <text>` |
| `groupBy` | `'none'` | `'directory'` wraps entities in `package` blocks keyed by their source directory, with the directory prefix common to every entity stripped so names read as `domain`, `services` |
| `danglingEndpoints` | `'stub'` | see above |
| `skinparams` | `DEFAULT_HEADER` | header directives emitted verbatim; `false` emits none |
| `completenessNote` | `true` | the partial-data footer |

## Escaping

Arbitrary identifiers reach the emitter, so labels and member lines are sanitized: whitespace is
collapsed (a newline would end the statement), braces are removed (a `}` would close the class
body early) and `"` becomes `'` (PlantUML has no escape for a quote inside a quoted name).

## Verified against the real parser — `npm run test:render`

The emitted syntax is not assumed, and it is not verified once by hand either. **`npm run
test:render` is a standing gate**: `src/render/plantuml/renderValidity.render.test.ts` renders
*both* emitters' output for corpus-shaped models — with caveats, partial completeness, recursion,
truncation, dangling endpoints, generics and hostile symbol names — across **every combination of
every option each emitter exposes**, through the real `@plantuml/core` (the very files
`npm run build` copies to `out/media/plantuml/`) in a headless Chromium, and fails on any
syntax-error marker in the SVG that comes back. Roughly 200 renders, both palettes for the
corpus-shaped fixtures, in a couple of seconds on one warm page.

It has its own vitest config (`vitest.render.config.ts`) and its own `*.render.test.ts` suffix so
that `npm test` stays a pure, sub-second, browser-free run. Run it like `test:integration`: as its
own gate, after a build.

**Why it exists.** Golden tests assert the text we meant to write, and for months nothing asked
PlantUML whether that text was a diagram. It was not: the sequence emitter wrote `note as
PARTIAL_DATA`, a class-diagram construct, and since a tsserver harvest always reports caveats,
*every* TypeScript sequence diagram came back as "Syntax Error? (Assumed diagram type: sequence)".
Adding the gate immediately found three more ways the same file produced unparseable output — a
`...` delay marker next to an `activate`, `autonumber` on a diagram with no messages, and
`note across` with no lifelines to span. See
`boards/project-backlog/25-sequence-note-syntax-render-validity.md`.

The suite's first two cases assert the gate can still *fail* — it renders the exact broken source
from the bug report and requires it to be caught. A validity gate that cannot fail is worse than
none, because it looks like one.

# The preview panel

`src/preview/` turns that text into a picture. It is a *delivery mechanism*, not a renderer, which
is why it lives outside `src/render/`: lint rule 1 forbids `vscode` there, and the preview needs
the webview API. The renderer stays pure and vitest-testable; the preview imports its output as a
plain string.

## Export surface

```ts
import { createPlantumlPreview } from './preview';

const preview = createPlantumlPreview(context);   // pushes itself onto context.subscriptions
preview.show(source, 'UML — library.ts');         // create-or-reveal, ViewColumn.Beside
preview.update(nextSource);                        // no-op when nothing is open
preview.dispose();
```

One panel is reused for the lifetime of the preview: `show` retitles and reveals rather than
stacking tabs.

## Where the rendering happens

Inside the webview, not the extension host. `@plantuml/core` is a browser module — under Node its
*parser* runs but SVG generation dies on `document is not defined`, and Viz.js needs a `require`
that ES modules do not have. So the host posts PlantUML **text** across the bridge and the webview
owns the render. See the 2026-08-30 amendment on
[decision 05](../decisions/05-plantuml-rendering-via-plantuml-core.md) for the evidence.

The two engine files are copied from `node_modules/@plantuml/core` into `out/media/plantuml/` by
`esbuild.mjs` (`.vscodeignore` excludes `node_modules/**` but ships `out/`), so `@plantuml/core`
is a **devDependency**: a build-time asset source, never a runtime import.

## CSP

```
default-src 'none';
img-src <cspSource> data:;
font-src <cspSource>;
style-src <cspSource> 'unsafe-inline';
script-src 'nonce-…' <cspSource> 'wasm-unsafe-eval';
```

- `'wasm-unsafe-eval'` is **required** — Viz.js is WebAssembly and fails to instantiate without it.
- `<cspSource>` must appear in `script-src` because an ES module's imports cannot inherit a nonce.
- There is deliberately **no `connect-src`**: the WASM binary is inlined as a `data:` URI, so the
  page makes no network requests. Rendering is offline and private, which was the whole point of
  decision 05.

## Behaviour

- **Theme-aware.** Every colour is a `--vscode-*` variable, and the diagram itself is re-rendered
  through `renderToString(…, { dark })` when the host switches theme, so PlantUML uses its own
  dark palette rather than a filtered light one.
- **Zoom** is a CSS transform on the diagram container (0.2x–5x), with reset.
- **Copy PlantUML source** posts a message to the host, which owns the clipboard.
- **Graceful failure.** If the engine cannot load — a missing or corrupt asset, a CSP that blocks
  it — the page shows the reason, reveals the source pane with the full PlantUML text, and posts
  `renderFailed` to the host. The text is always available even when the picture is not, which is
  exactly the guarantee decision 03 makes. (Verified by pointing the engine URI at a 404: the
  status turns red, the source pane opens, `renderFailed` arrives.) A *syntax* problem is
  different: PlantUML does not call the error callback for one, it renders its own explanatory
  error diagram — which is more useful than anything we would write, so it is left alone.
- **State.** `retainContextWhenHidden` is off. The webview persists `{ zoom, showSource }` via
  `getState`/`setState`; the host keeps the last source and rewrites the HTML if a panel returns
  to view with stale content, so no `update()` is ever lost.

## Message bridge

Typed in `src/preview/protocol.ts`, and every inbound message is validated with
`isPreviewOutbound` before it is trusted.

| Direction | Message |
| --- | --- |
| host → webview | `{ type: 'render', source }` |
| webview → host | `{ type: 'ready' }` |
| webview → host | `{ type: 'copySource' }` |
| webview → host | `{ type: 'renderFailed', message }` |

# As-built: the sequence emitter (2026-08-30)

Added by `boards/project-backlog/17-sequence-diagram-from-call-hierarchy.md`, per
`decisions/08-sequence-call-model.md`. Everything above describes the *class* emitter; this is
its sibling and shares its rules (pure, deterministic, `vscode`-free, IR-only input) but not its
input type.

**It does not consume a `UmlModel`.** A sequence diagram is an *ordered list of calls* where the
same pair called twice is two messages — invariants the `UmlModel` breaks, since `mergeModels`
deduplicates relationships by `kind|from|to` and relationships carry no call site. So decision 08
adds a sibling structure, `CallGraph` (`src/ir/callGraph.ts`), and the emitter takes that:

```ts
emitSequenceDiagram(graph: CallGraph, options?: EmitSequenceDiagramOptions): string
```

There is deliberately no `sequenceRenderer` wrapper: the command calls the emitter directly, as the
preview and export paths do for classes. That used to be a note about the `Renderer<TOptions>` port
being typed for `UmlModel`; the port is gone (see "The entry points" above), and calling the emitter
directly is simply what every caller does now.

## Mapping

| IR (`CallGraph`) | PlantUML |
| --- | --- |
| `CallParticipant` | `participant "<name>" as <alias>`, declared in **first-use order** |
| `participant.isExternal` | `… <<external>>` |
| `Call` | `A -> B : method()` |
| a call whose callee was expanded | `activate B` … `deactivate B` |
| `marker: 'recursion'` | a self-message plus `note right of B: recursive call — …` |
| `marker: 'truncated'` | the message, then `note right of B: depth limit N reached — …` |
| `meta.notes` | a `legend` … `endlegend` caption box under the diagram |
| always | a `note across` stating the diagram reflects static call sites |
| no participants at all | the caveats move *into* the legend, and `autonumber` is dropped |

First-use ordering is the one place this emitter diverges from the class emitter's
sort-everything rule: the order is already meaningful *and* already deterministic, because the
harvest walk assigns `Call.order` as a pre-order traversal with source-ordered siblings.

## Honesty, concretely

Three spec requirements are lines of output rather than things a reader must infer:

- **Truncation keeps its message.** An arrow with no children below it would read as "this callee
  calls nothing"; that is a different and false claim, so a depth-limited call is drawn *and*
  followed by a note on the callee's lifeline naming the limit.
- **Recursion is drawn once and labelled.** The walk marks and stops; the emitter never expands a
  marked call, so a cycle cannot produce an infinite diagram.
- **The static-data caveat is unconditional.** Static call hierarchy never observes a branch, a
  loop, or dynamic dispatch, so the note is never untrue and is not gated on detecting a
  conditional (which is not detectable without parsing — the zero-parser rule).

Alias generation, escaping and code-unit ordering moved to `src/render/plantuml/text.ts` and are
now shared by both emitters, so a name with a brace in it is sanitized identically in either
diagram.

## Where the data comes from

`src/harvest/vscodeCallGraphSource.ts` behind the `CallGraphSource` port — a *second* port, not a
third method on `SymbolSource` (decision 08). One trap worth recording: `provideOutgoingCalls`
resolves its argument through VS Code's call-hierarchy session, so it must be handed the
provider's own `CallHierarchyItem`. A structurally identical `new vscode.CallHierarchyItem(...)`
type-checks and returns **zero calls for every node** — a walk that silently reports an entire
codebase as calling nothing. The walk therefore carries the raw item alongside the plain
projection; only the plain data crosses into the `vscode`-free `src/harvest/mapCalls.ts`.

Settings: `lsp-uml.sequence.maxDepth` (default 3 — an interim value, see the card journal) and
`lsp-uml.sequence.includeExternal` (default false).
