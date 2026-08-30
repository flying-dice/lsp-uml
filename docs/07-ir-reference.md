# UML IR Reference

The UML intermediate representation is the single contract between the harvest layer and every renderer (decisions/02-language-neutral-uml-ir.md). It lives in `src/ir/` as pure TypeScript — no `vscode` import, no I/O, no `async` — so it runs under bare vitest and crosses the webview bridge unchanged. Import it from the barrel `src/ir/index.ts`; never reach into `src/ir/model.ts` directly.

Nothing language-specific may leak in. Where a language server cannot supply a field, the field is optional or the value is `'unknown'`; where a whole capability is missing, the entity says so through its completeness flags rather than guessing.

## Shape

```
UmlModel
├── entities:      UmlEntity[]
├── relationships: UmlRelationship[]
└── meta:          UmlModelMeta
```

**`UmlEntity`** — one box on the diagram.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `EntityId` | stable, `uri#qualifiedName` — see below |
| `name` | `string` | display name, e.g. `Book` |
| `qualifiedName` | `string` | dotted path within the document, e.g. `Library.Book` |
| `kind` | `'class' \| 'interface' \| 'enum' \| 'struct' \| 'trait' \| 'unknown'` | `struct`/`trait` exist because Go, Rust and C# report them distinctly |
| `members` | `UmlMember[]` | |
| `location` | `SourceLocation` | |
| `completeness` | `Completeness` | |

**`UmlMember`** — one line inside a box: `name`, `kind` (`field` \| `method` \| `property` \| `constructor` \| `enumMember`), `location`, plus optional `detail`, `visibility`, `isStatic`, `isAbstract`.

`detail` carries free-form signature text whose format differs per server and changes between releases. Its source is `DocumentSymbol.detail` where the server fills it, and the **hover provider** where the server does not — on tsserver `detail` is always `""`, so a TypeScript signature comes from a cleaned hover instead (`decisions/15-hover-display-signatures.md`). Both sources are the same kind of thing and carry the same contract: **display-only — render it, never parse it** (docs/04-research-lsp-capabilities.md §2). Edges, kinds and completeness come from providers, never from string-scraping `detail`, whichever provider it came from. In particular a `detail` naming a type does not license an association edge or an `associations` level above `'none'`.

`visibility` uses `public | private | protected | package | unknown`. `package` covers Java's default access and Go's lowercase identifiers. `unknown` means the server reported no modifier and must never be silently rewritten to `public`.

**`UmlRelationship`** — one arrow: `from` and `to` (both `EntityId`), `kind` (`inheritance` \| `implementation` \| `association` \| `dependency`), and an optional display-only `label` (typically the member name that produced an association).

An endpoint may reference an entity that is **not** in `entities` — the target was outside the harvest scope. Renderers must tolerate dangling edges (drop them, or draw a stub); they must not assume every id resolves.

**`SourceLocation`** is `{ uri: string, range: { start, end } }` with zero-based `{ line, character }` positions, matching both LSP and VS Code. `uri` is a *string*, not a `vscode.Uri`, so the IR survives the postMessage bridge. Every entity and member carries one, which is what makes click-through-to-code work.

**Build one with `makeSourceLocation(uri, range)`, never as an object literal over provider output.** "Survives the bridge" is a property that has to be constructed, not assumed: a `vscode.Range` is *structurally* a `Range` and type-checks perfectly, but it carries a `toJSON` answering `[start, end]`, so a model holding one arrives in a webview with `range.start === undefined`. That shipped in 0.3.0 and broke the canvas on every real harvest (0.3.1 fixed it). `makeSourceLocation` rebuilds the four numbers as plain data; `src/harvest/mapSymbols.test.ts` guards it with a Range whose getters work and whose serialisation lies.

**`UmlModelMeta`** records `irVersion`, `generatedAt` (ISO 8601), and optionally `scope` (`file` \| `folder` \| `workspace`, plus its uri), `phases` (which of decision 07's harvest phases contributed), and `notes` (human-readable degradation messages to surface in the UI).

## Identity

An entity id is `` `${uri}#${qualifiedName}` `` — for example `file:///work/src/library.ts#Library.Book`. Build it with `makeEntityId(uri, qualifiedName)` and take it apart with `parseEntityId(id)`; never concatenate by hand. `parseEntityId` splits on the **last** `#`, because a qualified name never contains one but a URI may.

Stability matters twice over: an incremental re-harvest diffs against the previous model by id, and the canvas keeps node positions keyed by id. Consequences worth knowing:

- The id is scoped to a document. The same type name in two files yields two ids — correct, since they are two types.
- Renaming a file or a type changes the id. That is a delete plus an add, not an edit; incremental regeneration (card 08) must handle it as such.
- Ids are not diagram-global identifiers to persist anywhere; the IR is a snapshot of a workspace, not a document format.

`makeRelationshipKey(rel)` gives a matching stable key for an edge (`kind|from|to`), usable directly as the edge id svelte-flow needs. The label is deliberately excluded from the key: two edges differing only in label are the same edge.

## Completeness

`Completeness` has three axes, each `'full' | 'partial' | 'none'`:

- `members` — did we enumerate the entity's members?
- `inheritance` — did we resolve supertypes and implemented interfaces? `'none'` on a TypeScript or Rust entity is *expected*, not a bug: neither server ships a type hierarchy provider (docs/04-research-lsp-capabilities.md §4).
- `associations` — did we resolve typed member references to other entities? `'none'` until harvest phase 3 runs.

Each axis answers "how far did the harvest get?", never "how much is there". `members: 'full'` on an empty interface is the correct reading.

This is the mechanism decision 07 requires so that **renderers badge partial data instead of silently lying**. A diagram whose entities report `inheritance: 'none'` must not be presented as a complete class hierarchy — say so in the UI. `COMPLETENESS_NONE` and `COMPLETENESS_FULL` are exported as the two obvious starting points.

## Helpers

All pure functions, all exported from `src/ir`:

| Function | Purpose |
| --- | --- |
| `createModel(input?)` | build a model, stamping `irVersion` and defaulting `generatedAt` to now (pass one explicitly for deterministic tests) |
| `findEntity(model, id)` | look up an entity by id |
| `makeEntityId` / `parseEntityId` | the id scheme |
| `makeRelationshipKey` | stable edge key |
| `mergeCompleteness(a, b)` | best level per axis |
| `mergeEntities(base, next)` | fold a later observation of one entity into an earlier one |
| `mergeModels(...models)` | combine models from successive harvest passes |

`mergeModels` is the one harvest depends on most. Decision 07 harvests in phases — structure first, then dependency edges, then typed associations — and each phase produces its own model to fold in. Its rules:

- Entities are deduped by `id`; duplicates fold through `mergeEntities`, which unions members (deduped by kind + name + start position, so overloads survive as distinct members), upgrades an `'unknown'` kind but never overwrites a known one, and takes the best completeness per axis. Knowledge only accumulates.
- Relationships are deduped by `makeRelationshipKey`; the first label wins, and a later pass may fill in a label the first pass lacked.
- Order is first-seen and therefore deterministic — golden-file renderer tests depend on this.
- Inputs are never mutated, and relationships with unresolved endpoints are never dropped (a later pass may supply the entity).

## Versioning

`IR_VERSION` (currently `'1'`) is stamped into every model's `meta`. Bump it when a change to these shapes is not backward compatible, and record the change as a decision — adding a concept (aggregation vs. composition, generics, packages as first-class nodes) touches the contract every renderer consumes, not just one renderer.
