# Language Support Matrix

*The honest public answer to "does my language work?". Every VERIFIED row below was produced by `npm run test:matrix` against the frozen fixture corpus (docs/06-test-corpus.md) inside `@vscode/test-electron`, with that language's real extension installed. Every UNVERIFIED row states exactly what was missing. Card: `boards/project-backlog/12-multi-language-test-matrix.md`. Measured 2026-08-30 on VS Code 1.135.0, macOS arm64.*

## How to read this

lsp-uml has **no parsers**. It asks whichever language server VS Code already has running for document symbols and implementations, and draws what comes back (decisions/01, CLAUDE.md). So this is not a list of languages we support — it is a list of languages whose *servers* were measured, and of what they gave up.

Every row is the same eleven-type lending domain, implemented six times (docs/06-test-corpus.md). Three things are measured:

| Column | Means |
|---|---|
| **Entities** | boxes on the diagram — did all eleven corpus types come back, with the right kind? |
| **Edges** | `──▷` inheritance and `..|>` realization. v0.1.0 finds them one way only: ask a supertype for its implementors (`executeImplementationProvider`) |
| **Members** | fields and methods inside each box, and whether their kinds came back right |
| **Member types** | the signature text on a member row — parameters and return type. `documentSymbol` where the server fills `DocumentSymbol.detail`, `hover` where it does not and the signature pass fills it instead (decisions/15) |

## The matrix

| Language | Server | Status | Entities | Edges | Members | Member types |
|---|---|---|---|---|---|---|
| **TypeScript** | tsserver (built in) | **VERIFIED** | 11 / 11, kinds exact | **3 / 3** | complete, kinds exact | **yes, from `hover`** — `detail` is always `""`, so signatures are read from the hover provider (`checkout` → `(member: Member, itemId: string, today: Date): Loan \| undefined`) |
| **Java** | jdtls (`redhat.java` 1.55.0) | **VERIFIED** | 11 / 11, kinds exact | **3 / 3** | complete; fields, methods, constructors and enum constants all distinguished | **yes, from `documentSymbol`** — `detail` carries the return type (`: Optional<Loan>`), fields read `String title` |
| **Python** | Pylance (`ms-python.python` 2026.4.0 + Pylance 2026.3.1) | **VERIFIED** | 11 / 11 — but no `interface` and no `enum` exist | **3 / 3** (all read as inheritance) | complete | **yes, from `documentSymbol`** — Pylance's own syntax, `(self: Self@MediaItem, id: str) -> None` |
| **Rust** | rust-analyzer (`rust-lang.rust-analyzer` 0.3.3025) | **VERIFIED, degraded** | 11 / 11, kinds exact | **0 / 3** | struct **fields only — every method is missing** | **yes, from `documentSymbol`** — Rust syntax, `fn(&self) -> String`; enum variants carry nothing and the hover pass declines to invent any |
| **Go** | gopls (`golang.go`) | **UNVERIFIED** | — | — | — | — |
| **C#** | Roslyn LSP (`ms-dotnettools.csharp`) | **UNVERIFIED** | — | — | — | — |

Nothing on any row has associations: phase 3 of the harvest (docs/04 §3) is unbuilt, so every entity honestly reports `associations: 'none'`, and inheritance is `'partial'` everywhere because the fallback can only see an edge whose supertype is in scope.

## Provider capabilities, as actually answered

Measured per run, at a type's own identifier, and printed as `[matrix] <lang>: prepareTypeHierarchy=… supertypes(Book)=…`.

| Server | `documentSymbol` | `prepareTypeHierarchy` | `provideSupertypes` | `executeImplementationProvider` |
|---|---|---|---|---|
| tsserver | yes | **no** (`[]`) | — | yes — subtypes of the queried type |
| jdtls | yes | **no** (`[]`) | — | yes |
| Pylance | yes | **yes** | **yes — `Book` → `MediaItem`** | yes |
| rust-analyzer | yes | **no** (`[]`) | — | yes, but pointing at `impl` blocks (see below) |

Two of these contradict the desk research in docs/04 §4, and the measurement wins:

- **jdtls does not answer `vscode.prepareTypeHierarchy`.** docs/04 §4 has it as "Yes — standard LSP 3.17 since vscode-java#2376". Asked at `Book`'s identifier, with the server in Standard mode and the project imported, it returns an empty array. vscode-java has a *Type Hierarchy view*, but not through this command in this release.
- **Pylance is the one server in this matrix that does.** `prepareTypeHierarchy` returns an item and `provideSupertypes` answers `MediaItem` for `Book`. It is therefore the first fixture that could exercise a supertypes-first harvest path — the branch decision 07 phase 1 describes and `src/harvest/vscodeSymbolSource.ts:11-20` deliberately does not implement.

Call hierarchy was probed at a *type* name rather than a method name, so its column is not reported here: a `0` for rust-analyzer means "no call-hierarchy item for a struct", not "no call hierarchy". docs/04 spike correction 4 covers the method-level case for tsserver.

## Per-language findings

### TypeScript — the reference row

Everything the corpus contract asks for, minus associations. Eleven entities with exact kinds, all three edges, members with correct kinds in source order. This row is asserted twice over: here and in `src/test/integration/harvest.test.ts`.

**Signatures come from the hover provider, not from `documentSymbol`.** `DocumentSymbol.detail` is the empty string for every member tsserver reports (docs/04 spike correction 1), so until card 29 a TypeScript diagram carried member *names* and nothing else. It now carries full signatures — `checkout(member: Member, itemId: string, today: Date): Loan | undefined`, `item : MediaItem`, `Active = "active"` — read from `executeHoverProvider` at each bare member's identifier and cleaned down to display text (`decisions/15-hover-display-signatures.md`, docs/04 corrections 15-21).

Two things that text is **not**:

- it is **not parsed**. `item : MediaItem` is a label. No edge connects `Loan` to `MediaItem`, `associations` stays `'none'`, and no member kind is derived from it. That is the zero-parser rule, and the harvest integration suite asserts it directly.
- it is **not a substitute for phase 3**. A resolved association still needs the definition provider (docs/04 §3). The signature makes the gap easier to see, not smaller.

Cost: one hover per bare member, ~1.7 ms each against a warm tsserver (folder harvest of the corpus 278 ms → 363 ms for 47 members). Bounded by a 500-lookup cap per harvest, and switchable off with `lsp-uml.signatures`.

### Java — the richest row, behind a trap

jdtls fills `DocumentSymbol.detail` itself, so the hover pass never fires for Java — the rule is *never overwrite*, and the matrix pins jdtls's exact strings so a regression would show up immediately. Member `detail` carries the return type (`checkout(Member, String, LocalDate)` → `: Optional<Loan>`), fields arrive as `Field` rather than `Property`, constructors as `Constructor`, enum constants as real `EnumMember`s. Two deviations a renderer has to live with:

1. **Generic type parameters are part of the symbol name.** The store comes back as the entity `Repository<T>`; tsserver calls the same class `Repository`. Normalising that would mean parsing a name, which the zero-parser rule forbids, so the IR carries what the server said.
2. **Member names are signatures.** `add(String, T)` is the *name*, not the `detail`. Golden files pinned to one language's member names do not transfer to another.

#### The jdtls trap — a product bug, not just a test one

`redhat.java` defaults to `java.server.launchMode: "Hybrid"`: a **syntax-only** server answers `documentSymbol` within a second or two while the real jdtls imports the project in the background. A readiness check that waits for document symbols therefore succeeds far too early — and every hierarchy query then answers empty.

The first matrix run recorded *"Java: 11 entities, 0 relationships"* and would have published "jdtls has no implementation provider", which is flatly untrue. Fixed here in two places:

- `src/test/integration/runTests.ts` writes `java.server.launchMode: "Standard"` into the matrix profile, so the server answers nothing until it can answer everything;
- `src/test/integration/matrix.test.ts` waits for the *implementation provider*, not just for symbols, before harvesting.

**This affects users, not only tests.** The harvest layer's cold-start ladder (`src/harvest/vscodeSymbolSource.ts:58-69`) treats "document symbols arrived" as "server is ready". On a default (Hybrid) Java setup that is satisfied by the syntax server, so a class diagram generated in the first minute of a Java session will show every type and no inheritance — with the note "no inheritance or implementation edges were found", which reads like a statement about the *code*. Journalled on card 12 as harvest follow-up; not fixed there, because card 12 does not own `src/harvest/`.

### Python — everything works, nothing is what it says

Pylance answers all eleven types, all three edges and every member. What it cannot do is preserve the *shapes*, because Python has no interface and no enum declaration:

- `Notifier` is a `typing.Protocol`, which is a class. It comes back as `SymbolKind.Class`, so the IR calls it a `class` and the realization edge `EmailNotifier ..|> Notifier` is drawn as **inheritance**, not implementation. `hierarchyKindFor` (`src/harvest/mapSymbols.ts:433-435`) keys off the supertype's kind, and the supertype genuinely is a class here.
- `LoanStatus(Enum)` is likewise a class, so its three values are `field`s, not `enumMember`s — the one place where the context-sensitive enum-member rule from card 01 has nothing to key off.

Neither is a defect to fix by guessing (a class named like an enum is still a class); both are why the Python row of `matrixLanguages.ts` carries its own expected kinds.

Python is also the row that proved the workspace layout matters. With `corpus/` opened as a single root, Pylance started, indexed the files, logged `Unable to find workspace for given file`, and answered **no document symbols at all for 160 seconds** — indistinguishable from an absent server. Opening one root per fixture (`corpus/python/`, where `pyproject.toml` lives) made it answer in 109 ms. The matrix host therefore opens a generated multi-root workspace, one folder per language.

### Rust — the two gaps, and both are ours

rust-analyzer names and classifies everything correctly: traits arrive as `Interface` (so the IR calls them `interface`; `EntityKind` has a `trait` member that nothing currently produces), structs as `Struct`, `LoanStatus` as `Enum`. Then two things are missing, and the server is not at fault for either:

1. **No methods on any struct.** Rust puts inherent and trait methods in `impl` blocks, which rust-analyzer reports as separate top-level symbols named `impl MediaItem for Book`. `mapDocument` (`src/harvest/mapSymbols.ts:251-298`) walks *through* a symbol that is neither an entity nor a container and drops its children, so the methods inside an `impl` end up belonging to nothing. `Book` has five fields and zero methods; the trait `MediaItem`, whose methods are declared in the trait body, shows all five of its. A Rust class diagram is currently a field list.
2. **No edges, although the provider answers.** Asked about the trait `MediaItem`, rust-analyzer returns **2 hits** — the two `impl` blocks. `resolveDeclarationAt` (`src/harvest/mapSymbols.ts:404-422`) accepts a hit only when it lands on a harvested type's *identifier*; that rule is what stops tsserver's fictional `Member ──▷ Loan` edge (docs/04 addendum 9), and it rejects Rust's real edges for exactly the same reason.

Both are pinned by tests rather than described: `matrixLanguages.ts` declares Rust's expected edges as `[]` and declares `Book.describe`/`Book.loan_period_days` as a `memberGap`, so **closing either gap fails `test:matrix`** and forces this page to be updated with the improvement.

### Go and C# — why they are UNVERIFIED

Neither toolchain is on the test machine, and card 12 does not install toolchains: `golang.go` builds gopls on first activation, and `ms-dotnettools.csharp` downloads a .NET runtime. Installing the *extension* without the toolchain would be worse than leaving it out — the extension activates, the server never starts, and the matrix would report "no symbols" as though the server were at fault.

So both rows carry a machine-level reason instead of a result. Their expectations are already written down in `src/test/integration/matrixLanguages.ts`, taken from the corpus contract:

- **Go** — twelve entities, not eleven: `ItemDetails` is the embedded struct standing in for the base class. Inheritance is interface satisfaction plus embedding, so `Book ──▷ MediaItem` should surface as *realization*, and `LoanStatus` (a named `int`) is expected as `class`, not `enum`.
- **C#** — the interface is `INotifier`; otherwise identical to the Java row.

Both light up with no new test code, and now with no code change at all, on a machine that has the toolchain. Install it, then say so:

```bash
LSP_UML_MATRIX_TOOLCHAINS=go,csharp npm run test:matrix
```

Each listed language id promotes that row's `toolchainExtensionId` to a real `extensionId` and clears its `blocked` reason (`src/test/integration/matrixLanguages.ts:361-383`), so the runner installs the extension and the suite asserts the row. Unlisted rows keep their reason and skip, which is why a bare laptop run is unchanged. CI's `matrix:languages` job sets exactly this variable after provisioning Go and the .NET SDK — see `docs/12-ci.md`.

## What would move a row up

- **A supertypes-first hierarchy path.** Today there is one route to an edge — ask a supertype for its implementors — and it structurally cannot see an edge whose supertype is out of scope, which is why every entity is stamped `inheritance: 'partial'`. Pylance answers `provideSupertypes` today; gopls and Roslyn advertise it. A `prepareTypeHierarchy` + `provideSupertypes` branch would upgrade the Python row to `full` and is worth a decision record. The matrix records what each server answers on every run, so the evidence keeps itself current.
- **Rust `impl` blocks.** Attaching an `impl` symbol's children to the type it names, and resolving a hierarchy hit that lands on an `impl` to that type, would give Rust both its methods and its trait edges — the largest single win available in this table.
- **Readiness that means what it says.** See the jdtls trap: "symbols arrived" is not "the server is ready" on a server that has two of them.
- **Associations.** Phase 3 (semantic tokens + definitions, docs/04 §3) is unbuilt; no row has them.

## Running it yourself

```bash
npm run test:matrix                                   # every language
LSP_UML_MATRIX_ONLY=java,rust npm run test:matrix     # one or two rows
```

The runner installs the language extensions into `.vscode-test/matrix-extensions`, uses `.vscode-test/matrix-user-data`, and generates `.vscode-test/matrix-corpus.code-workspace` (one root per fixture — `corpus/` itself stays frozen fixture data with no harness files in it). The separate profile means `npm run test:integration` never sees a third-party extension and the two runs do not fight over one user-data directory.

**A missing server skips; it does not fail.** Each skip prints `[matrix] SKIP <language>: <reason>`, and those reasons are what the UNVERIFIED rows above quote. That is what makes the script safe to run on any machine, and what lets CI light up rows this laptop cannot. The run recorded above: **33 passing, 14 pending (Go and C#, 7 assertions each), 0 failing.**

### What CI would need

| Row | CI needs |
|---|---|
| TypeScript | nothing — built in |
| Java | a JDK 17+ on `PATH` (`actions/setup-java`) |
| Python | a Python 3 on `PATH` (`actions/setup-python`); the runner writes `python.defaultInterpreterPath` from `which python3` |
| Rust | `cargo`/`rustc` on `PATH` (`dtolnay/rust-toolchain`) |
| Go | `go` on `PATH`, then `LSP_UML_MATRIX_TOOLCHAINS=go` |
| C# | the .NET 8 SDK, then `LSP_UML_MATRIX_TOOLCHAINS=csharp` |

All rows also need a display for the Electron host (`xvfb-run` on Linux) and network access on the first run, for the marketplace downloads. First runs are slow — jdtls imports the Maven project and rust-analyzer runs `cargo metadata` — so cache `.vscode-test/` between builds; a warm run of the whole matrix is about five seconds. `test:matrix` is deliberately not part of `test:integration`.

### First containerized measurement of Go — pending reconciliation

On 2026-08-30 the Go row ran for real for the first time, inside
`ci/docker/go/` (Go 1.23.4 + gopls 0.17.1 + golang.go 0.56.1, linux/arm64) via
`npm run conformance go`. **Six of the row's seven assertions passed**: all
twelve entities including `ItemDetails`, every kind exactly as this page
predicted (`LoanStatus` as `class`, `MediaItem`/`Notifier` as `interface`), the
locations, and the honest-completeness check. gopls also carries member types in
`detail` (`Notify: func(recipient *Member, message string)`, `loans: []Loan`),
which puts it alongside jdtls rather than tsserver.

The edge assertion failed, and the reason is a finding rather than a mistake in
the image. The harvest produced **six** edges where the row expects three:

```
Book  --implementation--> MediaItem      Dvd --implementation--> MediaItem
EmailNotifier --implementation--> Notifier
MediaItem --inheritance--> Book          MediaItem --inheritance--> Dvd
Notifier  --inheritance--> EmailNotifier
```

The three expected edges are all there; the extra three are the same
relationships *reversed*. gopls answers `executeImplementationProvider` in both
directions for Go's structural interfaces — ask the struct and it names the
interface, ask the interface and it names the structs — and the harvest records
both hits without noticing they are one relationship seen twice.

That is card 12's row to reconcile (and possibly harvest's to de-duplicate), not
CI's to relax, so the `matrix:go` job is honestly red until it is. Nothing above
this section has been changed on the strength of one run.

**This is now wired up, and the toolchains live in images rather than on a runner** (`decisions/11-containerized-conformance.md`). `ci/docker/<lang>/` builds one image per language — one toolchain, one pre-installed extension, a baked VS Code — and `.gitlab-ci.yml` runs six parallel `matrix:<lang>` jobs on them in **strict** mode, where a server that never answers fails instead of pending. The same images run locally through `npm run conformance [lang…]`, so nobody needs a JDK, Go or .NET installed. Card `boards/project-backlog/13-ci-pipeline.md`; details in `docs/12-ci.md`.

## Graceful degradation for everything else

A language with no server at all is the common case, and it is covered offline by `src/test/integration/degradation.test.ts` in the default suite: opening a Java, Python, Go, Rust or C# corpus file in a host that has only VS Code's built-in language features yields an **empty, well-formed `UmlModel`** — right IR version, right scope, survives the webview bridge — plus a `meta.notes` line that blames the language server and carries no stack trace, per `features/graceful-degradation.feature`. The command entry points warn instead of drawing when there is no active editor or the resource has a non-`file` scheme.

One clause of that feature is **not** implemented in v0.1.0: the message does not suggest *installing or enabling a language extension* (`features/graceful-degradation.feature:40`). The harvest cannot tell "no server" from "empty file" (docs/04 spike correction 3), so its note says both are possible, and the command says "no types found". The gap is pinned as a pending test in that suite rather than quietly dropped.
