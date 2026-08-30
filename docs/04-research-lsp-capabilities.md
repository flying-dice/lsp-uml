# Research: LSP Harvest Capabilities

*Research track: LSP / VS Code feasibility for the harvest layer. Date: 2026-08-29. Verified against the [VS Code built-in commands reference](https://code.visualstudio.com/api/references/commands) and the [LSP 3.17 specification](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/).*

## Summary

The built-in provider commands give us everything for a **structural** class diagram (entities, members, nesting, source locations) plus **inheritance/implementation** edges via type hierarchy — where the server supports it (LSP 3.17; support is uneven, see matrix). What LSP does **not** give us anywhere is *typed members*: `DocumentSymbol` carries no type information, so associations ("class A has a field of type B") require fallback techniques — semantic tokens + definition resolution being the most robust. Prior art (crabviz) confirms the same command set works in production but needs retry/warm-up handling.

## 1. Built-in provider commands

All verified against the [commands reference](https://code.visualstudio.com/api/references/commands). Every command is invoked via `vscode.commands.executeCommand<T>(name, ...args)`; none accepts a `CancellationToken` (see §5).

| Command | Arguments | Returns |
|---|---|---|
| `vscode.executeDocumentSymbolProvider` | `uri` | `(SymbolInformation \| DocumentSymbol)[]` |
| `vscode.prepareTypeHierarchy` | `uri`, `position` | `TypeHierarchyItem[]` |
| `vscode.provideSupertypes` | `item: TypeHierarchyItem` | `TypeHierarchyItem[]` |
| `vscode.provideSubtypes` | `item: TypeHierarchyItem` | `TypeHierarchyItem[]` |
| `vscode.prepareCallHierarchy` | `uri`, `position` | `CallHierarchyItem[]` |
| `vscode.provideIncomingCalls` | `item: CallHierarchyItem` | `CallHierarchyIncomingCall[]` |
| `vscode.provideOutgoingCalls` | `item: CallHierarchyItem` | `CallHierarchyOutgoingCall[]` |
| `vscode.executeReferenceProvider` | `uri`, `position` | `Location[]` |
| `vscode.executeDefinitionProvider` | `uri`, `position` | `(Location \| LocationLink)[]` |
| `vscode.executeTypeDefinitionProvider` | `uri`, `position` | `(Location \| LocationLink)[]` |
| `vscode.executeImplementationProvider` | `uri`, `position` | `(Location \| LocationLink)[]` |
| `vscode.executeHoverProvider` | `uri`, `position` | `Hover[]` |
| `vscode.provideDocumentSemanticTokens` | `uri` | `SemanticTokens` |
| `vscode.provideDocumentSemanticTokensLegend` | `uri` | `SemanticTokensLegend` |
| `vscode.executeWorkspaceSymbolProvider` | `query: string` | `SymbolInformation[]` |

LSP feature vintages ([spec](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/)): type hierarchy **3.17**, call hierarchy **3.16**, semantic tokens **3.16**, implementation/typeDefinition **3.6**. The newer the feature, the patchier server support (this is exactly the pattern in the matrix below).

## 2. What DocumentSymbol gives — and what it doesn't

`DocumentSymbol` provides: `name`, `kind` (Class/Interface/Enum/Method/Property/Field/Constructor/...), `range`, `selectionRange`, `children`, and `detail`. That is the complete skeleton of a class diagram entity: names, member lists, nesting, and precise source locations for round-tripping.

It does **not** provide member types. Per the spec, `detail` is free-form: *"More detail for this symbol, e.g the signature of a function."* Some servers put usable type text there (rust-analyzer emits signatures; gopls emits field types), others leave it empty or emit something else (tsserver is sparse). `detail` is a display string with no grammar — usable as **presentation text**, never as a parseable type reference.

Consequence: structure and inheritance are first-class; **typed members and associations are not available from any single LSP request** and need the techniques in §3.

## 3. The hard problem: typed members and associations

Options, in increasing order of robustness:

| Technique | How | Verdict |
|---|---|---|
| `DocumentSymbol.detail` | Use as-is for member labels | Fine for display; per-server format, no resolution to a target entity. Never parse it. |
| Hover parsing | `executeHoverProvider` at each member's `selectionRange`, regex the markdown | **Fragile.** Every server formats hovers differently (tsserver `(property) x: Foo` code fences, Pylance variants, gopls Go syntax, jdtls Javadoc HTML) and formats change between releases. Use only as display text, never for edge extraction. |
| `executeTypeDefinitionProvider` at member position | Ask "where is the type of this field defined", match result URI/range against harvested entities | Good precision when supported; one request per member; misses generics' type arguments (`List<Customer>` may resolve to `List`); some servers resolve to primitives/aliases inconsistently. Solid **secondary** signal. |
| Semantic tokens + definition | `provideDocumentSemanticTokens` once per file; filter tokens with legend types `class`/`interface`/`enum`/`type` falling inside a member's range; `executeDefinitionProvider` on each such token; match target to a harvested entity | **Most robust.** Language-neutral, catches type arguments inside generics, one tokens request per file plus targeted definition lookups. This is the recommended association engine. |
| Per-language fallbacks | Language-specific parsing (e.g. TS via its compiler API) | Escape hatch only; breaks the language-neutral premise. Keep behind the harvest port if ever needed. |

**Prior art — crabviz** ([repo](https://github.com/chanhx/crabviz), [generator.ts](https://github.com/chanhx/crabviz/blob/main/editors/code/src/generator.ts)): the closest shipped analogue. It builds file-level call graphs from exactly our command set: `executeDocumentSymbolProvider` → `prepareCallHierarchy` → `provideIncomingCalls`/`provideOutgoingCalls`, plus `executeImplementationProvider` on `Interface` symbols to draw implementation edges. It processes files sequentially, and wraps document-symbol calls in a **retry helper (5 attempts, 600 ms apart) "if the LSP server is not ready"** — independent confirmation of both the approach and the warm-up problem. Notably, crabviz never attempts typed members/associations — it stops at symbols + calls + implementations, which is telling about where the cheap data ends.

Dependency edges (weaker than association) come almost free from call hierarchy: an outgoing call from a method of `A` to a method of `B` is `A ..> B`. This is crabviz's core trick and works on every server in the matrix.

## 4. Capability matrix (as of 2026-08)

| Server | documentSymbol | typeHierarchy | implementation | callHierarchy |
|---|---|---|---|---|
| TypeScript (tsserver) | Yes | **No** — open request [vscode#198604](https://github.com/microsoft/vscode/issues/198604); the menu item shows "No results" | Yes | Yes |
| Python (Pylance) | Yes | Yes — added 2023, [pylance-release#4978](https://github.com/microsoft/pylance-release/issues/4978); known edge bugs with `@override` | Yes | Yes ([#109](https://github.com/microsoft/pylance-release/issues/109), alias/override quirks) |
| Java (jdtls) | Yes | Yes — standard LSP 3.17 since [vscode-java#2376](https://github.com/redhat-developer/vscode-java/pull/2376) | Yes | Yes |
| Go (gopls) | Yes | Yes — since [gopls v0.19.0](https://go.dev/gopls/release/v0.19.0) (2025-06) | Yes | Yes |
| Rust (rust-analyzer) | Yes | **No** — absent from the [features list](https://rust-analyzer.github.io/book/features.html) | Yes | Yes ([PR #2698](https://github.com/rust-lang/rust-analyzer/pull/2698)) |
| C# (Roslyn LSP) | Yes | Yes — recent Roslyn LSP releases ([vscode-csharp releases](https://github.com/dotnet/vscode-csharp/releases)) | Yes | Yes ([#6297](https://github.com/dotnet/vscode-csharp/issues/6297)) |

TS and Pylance claims verified directly against their trackers; jdtls via the vscode-java PR; gopls via release notes; rust-analyzer via its feature book; C# via release notes (lower confidence — re-verify when we build the probe).

Key takeaway: **type hierarchy is missing on our two most likely first audiences (TypeScript and Rust).** The fallback for inheritance there: `executeImplementationProvider` on interface symbols (interface → implementors, crabviz-style) plus definition-provider resolution of the extends-clause token found via semantic tokens. The harvest layer must probe per-language, not assume.

## 5. Practical constraints

- **Warm-up / readiness.** Provider commands return `undefined`/empty before the server has indexed — a well-documented pain point ([vscode#133952](https://github.com/microsoft/vscode/issues/133952), [vscode#169566](https://github.com/microsoft/vscode/issues/169566) — an API to await readiness was requested and not provided). Mitigation: retry with backoff until a stable non-empty result (crabviz: 5×600 ms; we should back off longer for jdtls/Roslyn cold starts) and treat "still empty" as degraded, not failed.
- **Open documents.** Results come only for docs the server knows about. `workspace.openTextDocument(uri)` loads a document *without* showing an editor and fires `didOpen` to the server — sufficient for most servers. But some (notably cpptools) only respond after `window.showTextDocument` ([cpptools#7124](https://github.com/microsoft/vscode-cpptools/issues/7124)). Strategy: open programmatically without showing; per-server quirk list for the exceptions. Note docs opened this way are GC'd when unreferenced — harvest each file promptly after opening.
- **Workspace-wide harvesting.** There is no "give me all symbols with structure" request: `executeWorkspaceSymbolProvider` returns flat, query-driven `SymbolInformation` (no children, kind filtering only client-side). Whole-workspace diagrams therefore mean enumerating files (`workspace.findFiles` with exclude globs), opening and harvesting each — inherently O(files) with several requests per file.
- **Performance.** Budget roughly: 1× documentSymbol + 1× semanticTokens per file, then per-entity typeHierarchy (2 calls) and per-member definition lookups. On large workspaces this is thousands of requests; process sequentially or with small concurrency (crabviz is fully sequential), report progress, and make scope user-selected (file / folder / workspace) rather than defaulting to workspace.
- **Cancellation.** `executeCommand` takes no `CancellationToken` — in-flight requests can't be aborted. Cancellation must live in our loop: check a token between files/entities and stop issuing new commands. Wrap every command in a timeout (`Promise.race`) so a hung server degrades one file, not the whole harvest.

## 6. Recommended phased harvest strategy

**Phase 1 — honest structural diagram (ships first).**
`findFiles` → `openTextDocument` → `executeDocumentSymbolProvider` per file. IR gets: classes/interfaces/enums, members (names + `detail` as display-only signature text), nesting, source locations. Then per entity: `prepareTypeHierarchy` + `provideSupertypes` for inheritance/implementation edges; where typeHierarchy is unsupported (TS, Rust), fall back to `executeImplementationProvider` on interfaces (implementors → `..|>` edges). Retry-with-backoff for readiness; per-command timeouts; user-scoped selection. *This alone is a genuinely useful class diagram and works on every server in the matrix.*

**Phase 2 — dependencies via call hierarchy.**
Per method: `prepareCallHierarchy` + `provideOutgoingCalls`; map callee's containing entity → dependency edge (`A ..> B`). Proven by crabviz across many servers. Opt-in per scope (it multiplies request count).

**Phase 3 — typed associations (the fallback tricks).**
Per file: `provideDocumentSemanticTokens` + legend; for tokens typed class/interface/enum/type inside a field/property range, `executeDefinitionProvider` → match to harvested entity → association edge with the member as label. `executeTypeDefinitionProvider` at the member's `selectionRange` as a cross-check. Hover text used only to prettify member labels, never parsed for edges.

**Graceful degradation ladder** (already the architecture's stance, now concrete): no semantic tokens → no typed associations (keep call-hierarchy dependencies); no typeHierarchy → implementation-provider fallback, else entities without hierarchy edges; no callHierarchy → structure + inheritance only; no documentSymbol → that file is skipped with a diagnostic. Every degradation is recorded in the IR (per-entity provenance/completeness flags) so renderers can badge partial data instead of silently lying.

## Spike corrections (2026-08-30)

The body above was desk research. Card `boards/project-backlog/01-spike-lsp-symbol-harvest.md` ran the commands for real against `corpus/typescript/` inside `@vscode/test-electron` (VS Code 1.135.0, built-in TypeScript language features, no third-party extensions). The probe is a permanent integration test at `src/test/integration/lspProbe.test.ts` — it re-verifies every claim below on each `npm run test:integration`. Where the findings contradict the body, **the findings win**; the body is left untouched so the delta stays visible.

Scope note: TypeScript only. Python/Java/Go/Rust/C# remain desk research until card 12.

**Confirmed as written**

- `executeDocumentSymbolProvider` returns a hierarchical `DocumentSymbol[]` (every entry has `children` and `selectionRange`) — not the flat `SymbolInformation[]` the union type allows. Classes, interfaces and enums come back with correct `SymbolKind`s and full member trees.
- Warm-up is real. The very first `executeDocumentSymbolProvider` of a session returned `[]` and only succeeded on the second attempt (~400 ms later). Every subsequent call in the same session answered first try. §5's retry-with-backoff is necessary and sufficient.
- **No type hierarchy on tsserver**, as the matrix says. `prepareTypeHierarchy` resolves to `[]` — note *an empty array, not `undefined`*, so callers must test length, not nullishness.
- Call hierarchy works. `prepareCallHierarchy` on `LendingService.checkout` returns one item; `provideOutgoingCalls` returns 8 callees (`find`, `setDate`, `getDate`, `loanPeriodDays`, `Loan`, `addLoan`, `notify`, `describe`), including calls through an interface-typed field. Phase 2 is viable exactly as described.

**Corrections and additions**

1. **`detail` is not "sparse" for tsserver — it is always the empty string.** Every member of `MediaItem` (constructor, methods, parameter properties) reports `detail: ""`. §2's "some servers leave it empty" is the tsserver case, absolutely. Consequence: v0.1.0 TypeScript diagrams carry member *names only* — no signatures, no types, not even a return type. `UmlMember.detail` is populated only where a server actually fills it.

2. **tsserver reports enum members as `SymbolKind.Variable` (12), not `SymbolKind.EnumMember` (21).** `LoanStatus`'s `Active`/`Overdue`/`Returned` all come back as `Variable`. A flat `SymbolKind → MemberKind` lookup table is therefore *wrong*: the mapping must be **context-sensitive**, treating any child of an `Enum` symbol as an enum member regardless of the kind the server chose. This was not predicted anywhere in the body.

3. **A pure re-export barrel yields zero symbols.** `corpus/typescript/src/index.ts` is nothing but `export { … } from "./domain/…"`, and `executeDocumentSymbolProvider` returns `[]` for it — re-exported types are not symbols *of* the barrel. Two consequences: (a) "harvest the barrel" is not a shortcut to a workspace diagram, files must be enumerated; (b) an empty file is indistinguishable from a cold server, so a naive 10-attempt retry burned **26 seconds on one empty file**. §5's retry advice needs the qualifier below.

4. **Retry budget must be split into warm-up and steady state.** Retrying every file as though the server might be cold makes empty files cost the full backoff ladder, and a workspace harvest is O(files). The working policy: pay a generous retry budget *once* per harvest to establish readiness, then use a short budget (1–2 attempts) per file, treating a still-empty answer as an honest empty result. This cut the probe suite from 27 s to under 1 s.

5. **`executeImplementationProvider` is a *bidirectional* inheritance signal, and this is what makes phase 1 work on tsserver.** Queried at a type's `selectionRange.start` it returns that type's **subtypes/implementors**, as `Location`s pointing at each result's own name position:
   - on the abstract class `MediaItem` → `MediaItem` (itself), `Book`, `Dvd`;
   - on the interface `Notifier` → `EmailNotifier` only (no self-hit);
   - on the leaf class `EmailNotifier` → itself only.

   So the fallback path is not "interfaces only" as §4 and decision 07 phase 1 assume — it works for **classes too**, and it yields edges in the *reverse* direction to a supertypes query: each result that resolves to a different harvested entity `X` gives `X ──▷ E`. Self-hits must be discarded. The harvester runs this on every class *and* interface, not just interfaces.

6. **`executeDefinitionProvider` at a symbol's own name is a no-op for hierarchy.** Asked at `checkout`'s `selectionRange.start` it returns `checkout` itself, at the declaration's `range.start` (not its `selectionRange.start`). It cannot supply supertypes — there is no extends-clause position to query without parsing source, which the zero-parser rule forbids. Its real use in phase 1 is *canonicalisation*: when an implementation result does not land inside any harvested entity, a definition lookup at that position may redirect to the true declaration. On the TypeScript corpus this never fired — implementation results already point at declaration names.

7. **Member order is provider order, and provider order is not source order.** `MediaItem`'s members arrive as `constructor, describe, id, loanPeriodDays, title, year` while source order is `constructor, id, title, year, loanPeriodDays, describe`. LSP promises no ordering. The harvester sorts members by source position so renderer golden files are stable.

8. **`--disable-extensions` disables the built-in language features too.** An extension-host test launched with it gets no language server at all and every provider command answers `undefined` — which looks exactly like a passing "graceful degradation" test. `src/test/integration/runTests.ts` therefore launches *without* it and opens `corpus/typescript/` as the workspace folder; isolation comes from `@vscode/test-electron`'s own `--extensions-dir`/`--user-data-dir`. Any future harvest test must not reintroduce the flag.

### Addendum, same day — found while building the harvester (card 04)

9. **`executeImplementationProvider` also returns *values*, not only types.** Asked about the class `Loan`, tsserver answers with `Loan` itself **and** `domain/member.ts:3:35` — which is the `[]` in `private readonly loans: Loan[] = []`. TypeScript's structural typing treats that empty array literal as an implementation of the type. The consequence is sharp: resolving hits to entities by *body containment* (is this position inside some harvested type?) invents edges. It produced a confident, entirely fictional `Member ──▷ Loan` in the first working harvest.

   The fix, and the rule any future harvest pass must follow: a hierarchy hit counts only when it lands on a harvested type's **identifier** (`DocumentSymbol.selectionRange`), or exactly on the first character of its declaration. That is what a genuine subtype hit looks like from every provider observed — `Book` at its name, `EmailNotifier` at its name — and it rejects value hits without any knowledge of the language. Body containment remains the right rule for a *different* question (which type does this call-hierarchy callee belong to, phase 2), so both resolvers exist side by side in `src/harvest/mapSymbols.ts`.

## Multi-language corrections (card 12, 2026-08-30)

The §4 capability matrix above was desk research against trackers and release notes. Card `boards/project-backlog/12-multi-language-test-matrix.md` ran the same commands against real servers — jdtls, Pylance and rust-analyzer, on the `corpus/` fixtures inside `@vscode/test-electron` — and the per-language results, caveats and evidence now live in **docs/10-language-matrix.md**, which is the maintained version of that table. The corrections that change §4 itself:

10. **jdtls does NOT answer `vscode.prepareTypeHierarchy`.** §4 lists Java as "Yes — standard LSP 3.17 since vscode-java#2376". With `redhat.java` 1.55.0 in Standard mode, the project imported and the implementation provider answering normally, `prepareTypeHierarchy` at `Book`'s identifier returns an empty array. vscode-java ships a Type Hierarchy *view*; it is not reachable through this command in this release.

11. **Pylance is the only server measured that has a working type hierarchy.** `prepareTypeHierarchy` returns an item and `provideSupertypes` answers `MediaItem` for `Book`. That makes `corpus/python/` the fixture for the supertypes-first branch of decision 07 phase 1, which nothing in the repo currently exercises.

12. **"Document symbols arrived" is not "the server is ready" — some servers have two.** `redhat.java` defaults to `java.server.launchMode: "Hybrid"`: a syntax-only server answers `documentSymbol` in about a second while the real jdtls imports the project. Every hierarchy query in that window answers empty, so a harvest that starts on the strength of §5's readiness advice produces all the types and none of the edges, and blames the code for it. §5's retry-until-symbols mitigation needs a second stage — retry until the *capability you are about to use* answers — for servers that stage their startup.

13. **The workspace root a server is handed decides whether it answers at all.** With `corpus/` opened as one root, Pylance started, indexed the files, logged `Unable to find workspace for given file`, and returned no document symbols for 160 s — indistinguishable from an absent server. Opening `corpus/python/` (where `pyproject.toml` sits) as its own root made it answer in 109 ms. Servers look for their project file *at a workspace root*; §5's "open documents" advice is necessary but not sufficient.

14. **`DocumentSymbol.detail` is genuinely useful on jdtls.** §2 predicts per-server variation and card 01 found tsserver's `detail` to be `""` always. jdtls fills it with the return type (`: Optional<Loan>`, `: String`), and folds the parameter list into the symbol *name* (`add(String, T)`), including type parameters on the class itself (`Repository<T>`). Display text only, as §2 insists — but on Java there is finally something to display.

## Hover measurements (card 29, 2026-08-31)

§3 rates hover parsing **fragile** and rules that hover text may be used "only as display text, never for edge extraction". Card `boards/project-backlog/29-full-member-signatures.md` took that permission and measured what the text actually contains, because correction 1 above means TypeScript members otherwise carry no type information at all. The measurement is a permanent integration test — `src/test/integration/hover.test.ts` — so the shapes below are re-verified on every `npm run test:integration` rather than being a snapshot of one afternoon. The rules built on them are in `decisions/15-hover-display-signatures.md`.

15. **A tsserver hover is a fenced signature plus a JSDoc, and nothing else.** `executeHoverProvider` at a member's `selectionRange.start` returns one `Hover` with two content parts: ` ```typescript ` + one signature line + ` ``` `, then the doc comment — an **empty string** when there is none. There is no second fence, no HTML, no `(+n overloads)` on any corpus member. Verbatim, per member kind:

    | member | fenced code line |
    |---|---|
    | method | `(method) MediaItem.describe(): string` |
    | method with parameters | `(method) LendingService.checkout(member: Member, itemId: string, today: Date): Loan \| undefined` |
    | method on a generic type | `(method) Repository<T>.get(id: string): T \| undefined` |
    | property | `(property) Loan.item: MediaItem` |
    | private field | `(property) Member.loans: Loan[]` |
    | constructor | `constructor MediaItem(id: string, title: string, year: number): MediaItem` |
    | enum member | `(enum member) LoanStatus.Active = "active"` |
    | the type itself | `class MediaItem`, `interface Notifier`, `enum LoanStatus`, `class Repository<T>` |

16. **tsserver labels a private field `(property)`, not `(field)`.** `private readonly loans: Loan[]` hovers as `(property) Member.loans: Loan[]`. Consistent with correction 2's lesson — the server's own vocabulary is not the IR's — and harmless here, because the label is discarded either way. It does mean a hover cannot be used to recover a member kind we failed to map.

17. **The constructor hover names the *type*, not the member.** `DocumentSymbol.name` is the word `constructor`; the hover says `constructor MediaItem(…): MediaItem`. So the "strip the qualifier before the member's name" rule that works for every other kind cannot work here, and the constructor case is anchored on the parameter list instead. This is the one place where the cleanup has to know something about the member it is describing.

18. **The owner qualifier carries the *owner's* type parameters, not the member's.** `Repository<T>.get` is the qualifier for `get`; `<T>` belongs to `Repository`. Cutting at the member name (rather than at the first `(`) is what keeps a generic method's own type parameters — `map<U>(…)` — while dropping the owner's.

19. **Aim at `selectionRange.start`, never at `range.start`.** A parameter property's declaration begins at `public`, and a hover there describes a modifier keyword. Same lesson as corrections 5 and 6 for the hierarchy providers, and the reason `mapDocument` now returns member identifier ranges beside the model.

20. **Cost is linear and small, but it is per member.** A folder harvest of `corpus/typescript/src` (11 types, 47 members) against a warm tsserver: **278 ms** with the pass off, **363 ms** with it on — roughly 1.7 ms per member at concurrency 4. §5's "workspace harvesting is O(files) with several requests per file" gains a second term, O(members); hence the 500-lookup cap and the `lsp-uml.signatures` switch.

21. **A repeat harvest of the same Java folder loses field and constructor details.** Found while trying to prove non-overwrite by diffing two harvests: the second `documentSymbol` answer for `corpus/java` comes back with `detail: ""` on fields and constructors while methods keep `: String`. It reproduces with the signature pass disabled, so it is jdtls staging (correction 12), not this card — but it means "harvest twice and compare" is not a usable test technique on jdtls.