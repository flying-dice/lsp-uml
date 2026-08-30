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
| **Rust** | rust-analyzer (`rust-lang.rust-analyzer` 0.3.3025) | **VERIFIED** | 11 / 11, kinds exact | **3 / 3** (all read as implementation) | complete since card 22 — `impl`-block methods are folded onto the type they implement | **yes, from `documentSymbol`** — Rust syntax, `fn(&self) -> String`; enum variants carry nothing and the hover pass declines to invent any |
| **Go** | gopls (`golang.go` 0.56.1 + gopls 0.17.1) | **VERIFIED, in a container** | 12 / 12, kinds exact | **3 / 3** (all read as implementation) | complete | **yes, from `documentSymbol`** — Go syntax, `func(recipient *Member, message string)`, `[]Loan` |
| **C#** | Roslyn LSP (`ms-dotnettools.csharp`) | **UNVERIFIED** | — | — | — | — |

Nothing on any row has associations: phase 3 of the harvest (docs/04 §3) is unbuilt, so every entity honestly reports `associations: 'none'`, and inheritance is `'partial'` everywhere because the fallback can only see an edge whose supertype is in scope.

## Provider capabilities, as actually answered

Measured per run, at a type's own identifier, and printed as `[matrix] <lang>: prepareTypeHierarchy=… supertypes(Book)=…`.

| Server | `documentSymbol` | `prepareTypeHierarchy` | `provideSupertypes` | `executeImplementationProvider` |
|---|---|---|---|---|
| tsserver | yes | **no** (`[]`) | — | yes — subtypes of the queried type |
| jdtls | yes | **no** (`[]`) | — | yes |
| Pylance | yes | **yes** | **yes — `Book` → `MediaItem`** | yes |
| rust-analyzer | yes | **no** (`[]`) | — | yes, pointing at `impl` blocks (see below) |
| gopls | yes | **no** (`[]`) | — | yes — and in **both** directions (see below) |

Two of these contradict the desk research in docs/04 §4, and the measurement wins:

- **jdtls does not answer `vscode.prepareTypeHierarchy`.** docs/04 §4 has it as "Yes — standard LSP 3.17 since vscode-java#2376". Asked at `Book`'s identifier, with the server in Standard mode and the project imported, it returns an empty array. vscode-java has a *Type Hierarchy view*, but not through this command in this release.
- **Pylance is the one server in this matrix that does.** `prepareTypeHierarchy` returns an item and `provideSupertypes` answers `MediaItem` for `Book`. It is therefore the first fixture that could exercise a supertypes-first harvest path — the branch decision 07 phase 1 describes and `src/harvest/vscodeSymbolSource.ts` deliberately does not implement.

Call hierarchy was probed at a *type* name rather than a method name, so its column is not reported here: a `0` for rust-analyzer means "no call-hierarchy item for a struct", not "no call hierarchy". docs/04 spike correction 4 covers the method-level case for tsserver.

## Use-case derivation: which servers answer *incoming* calls

The derived use-case view (`decisions/17-derived-use-case-view.md`) asks a question no other view asks: `vscode.prepareCallHierarchy` at a member's identifier, then `vscode.provideIncomingCalls` on the item it returns. Everything else in this extension walks call hierarchy *outwards*; this walks it *in*.

**Only TypeScript is measured.** `src/test/integration/references.test.ts` is a permanent probe against tsserver on `corpus/typescript`, and it is the evidence decision 17 chose its provider on. The other five rows of the matrix are **unmeasured for incoming calls** — the matrix suite probes type hierarchy and implementations, not this. A server without an incoming-call provider degrades honestly: the pass reports `unsupported`, the command says "the language server for … answers no call hierarchy, so callers cannot be found", and no empty diagram is drawn in place of that sentence.

| Server | `provideIncomingCalls` at a method | notes |
|---|---|---|
| tsserver | **yes**, measured | 0-1 ms warm; names the calling function; carries `fromRanges` |
| jdtls | not measured | — |
| Pylance | not measured | — |
| rust-analyzer | not measured | — |
| gopls | not measured | — |
| C# | not measured | the row is UNVERIFIED for everything |

### What tsserver answers, exactly

Two properties matter for the view, and both were measured rather than assumed.

**It reports calls, not mentions.** Asked about `Notifier.notify` — an interface method — the *reference* provider returns two hits outside `src/domain`: the real call in `services/lendingService.ts` and the `implements` method declaration in `services/emailNotifier.ts`. Incoming calls returns the one call. Asked about the `Member` type, references returns five outside hits (an import, a re-export, three type positions) and incoming calls returns **zero**, because nothing in the corpus constructs a `Member`. That difference is why the view is built on incoming calls; a references-based view would claim `src/services` "uses Member" on the strength of a type annotation.

**It follows virtual dispatch.** `LendingService.checkout` writes `item.loanPeriodDays()` against the abstract `MediaItem`. tsserver answers the incoming-call question for the base declaration *and* for `Book.loanPeriodDays` and `Dvd.loanPeriodDays`. The view shows all three, deliberately: each override is genuinely a callable the folder offers that the call can land on, and collapsing them into the base would be deciding the polymorphism does not matter.

This is the property most likely to differ per server. A server that resolved only the static target would produce a shorter list — not a more correct one — and a folder's use-case view would look different between two languages holding the same design. Anyone extending the matrix should measure this first.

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

**This affected users, not only tests, and card 21 fixed it in the product.** The harvest layer's cold-start ladder treated "document symbols arrived" as "server is ready", which on a default (Hybrid) Java setup is satisfied by the syntax server — so a class diagram generated in the first minute of a Java session showed every type, no inheritance, and a note reading like a statement about the *code*.

The rule now (`src/harvest/readiness.ts`) is that **an empty answer proves nothing but a non-empty answer proves a lot**: readiness for the hierarchy pass is "some hierarchy query, anywhere in this harvest, came back non-empty". When nothing answers, `src/harvest/passes/hierarchy.ts` waits and re-probes a handful of types on a bounded ladder (~3.2 s), and only re-sweeps the scope if one of them starts talking. If the budget runs out the diagram is published exactly as before — a harvest that waits for a server is a harvest that never returns — but the note changes to say the server *may still be indexing* and that refreshing may improve the answer, instead of asserting anything about the code. A cold jdtls takes minutes, so in that case it is the note, not the patience, that does the work.

### Python — everything works, nothing is what it says

Pylance answers all eleven types, all three edges and every member. What it cannot do is preserve the *shapes*, because Python has no interface and no enum declaration:

- `Notifier` is a `typing.Protocol`, which is a class. It comes back as `SymbolKind.Class`, so the IR calls it a `class` and the realization edge `EmailNotifier ..|> Notifier` is drawn as **inheritance**, not implementation. `hierarchyKindFor` (`src/harvest/mapSymbols.ts`) keys off the supertype's kind, and the supertype genuinely is a class here.
- `LoanStatus(Enum)` is likewise a class, so its three values are `field`s, not `enumMember`s — the one place where the context-sensitive enum-member rule from card 01 has nothing to key off.

Neither is a defect to fix by guessing (a class named like an enum is still a class); both are why the Python row of `matrixLanguages.ts` carries its own expected kinds.

Python is also the row that proved the workspace layout matters. With `corpus/` opened as a single root, Pylance started, indexed the files, logged `Unable to find workspace for given file`, and answered **no document symbols at all for 160 seconds** — indistinguishable from an absent server. Opening one root per fixture (`corpus/python/`, where `pyproject.toml` lives) made it answer in 109 ms. The matrix host therefore opens a generated multi-root workspace, one folder per language.

### Rust — two gaps, both ours, both now closed

rust-analyzer names and classifies everything correctly: traits arrive as `Interface` (so the IR calls them `interface`; `EntityKind` has a `trait` member that nothing currently produces), structs as `Struct`, `LoanStatus` as `Enum`. Until card 22 two things were missing, and the server was not at fault for either:

1. **No methods on any struct.** Rust puts inherent and trait methods in `impl` blocks, which rust-analyzer reports as separate top-level symbols named `impl MediaItem for Book`. `mapDocument` walked *through* a symbol that was neither an entity nor a container and dropped its children, so a Rust class diagram was a field list.
2. **No edges, although the provider answers.** Asked about the trait `MediaItem`, rust-analyzer returns **2 hits** — the two `impl` blocks. `resolveDeclarationAt` accepted a hit only when it landed on a harvested type's *identifier*; that rule is what stops tsserver's fictional `Member ──▷ Loan` edge (docs/04 addendum 9), and it rejected Rust's real edges for exactly the same reason.

Both fell to one measurement. `LSP_UML_MATRIX_DUMP=1 LSP_UML_MATRIX_ONLY=rust npm run test:matrix` prints a server's raw symbol tree, and it showed that an `impl` block is a top-level **`SymbolKind.Object` (18)** whose `selectionRange` is **the target type's name token in the header line** — `impl MediaItem for Book` selects columns 19-23, i.e. `Book`. The implementation provider's hits land on exactly that range.

So the harvest now does two things (`src/harvest/mapSymbols.ts`):

- `mapDocument` defers every `Object` symbol to a second pass and folds its member children onto the type it names, so `Book` shows its fields *and* its methods in source order. The target is chosen by `resolveAssociatedTarget`, which matches the *server's own symbol name* against the types this document yielded and takes the **last whole-word match** — Rust's `impl Trait for Type` shape without knowing any Rust, and without reading a byte of the file. Two alternatives were tried and rejected: slicing the name by the `selectionRange` columns (exact for `impl MediaItem for Book`, wrong for `impl<T> Repository<T>`, whose name drops the `<T>` the line has), and location containment (the `Book` token in the header lies outside `Book`'s declaration).
- `MappedDocument.declarationRanges` carries **every** range that names an entity — its own identifier plus each folded `impl` header — and `resolveDeclarationAt` resolves against all of them. A hit inside an `impl` *body* is still rejected, so the `Member ──▷ Loan` guard is untouched.

The honest oddity this produces: `Book` has a *field* `id` and a *method* `id()`, because the corpus genuinely has both. The matrix pins Rust's complete member list for `Book` (`implBlockProbe`) rather than a name → kind map, so neither can hide the other.

Rust is now a fully green row: 11 entities, 3 implementation edges, complete members. All three edges read as `implementation` rather than `inheritance` because `MediaItem` and `Notifier` are traits and `hierarchyKindFor` keys off the supertype's kind.

### Go — verified in a container, after one real finding

Go has no toolchain on a bare developer machine, so its row is measured inside `ci/docker/go/` (`npm run conformance go`, decisions/11). The first such run found something no desk research predicted, and card 24 fixed it — see "Bidirectional implementation answers" below. The row is green as of 2026-08-30: twelve entities (`ItemDetails` is the embedded state holder with no counterpart in the other fixtures), `LoanStatus` as `class` because a named `int` is not an enum to gopls, and three `implementation` edges. gopls fills `DocumentSymbol.detail` itself (`Notify: func(recipient *Member, message string)`, `loans: []Loan`), which puts it alongside jdtls rather than tsserver.

#### Bidirectional implementation answers — the card-24 finding

`relationshipsFromImplementations` was written against tsserver, which answers one way: ask a type for its implementations and you get its *subtypes*. **gopls answers both ways.** Ask `MediaItem` and it names `Book`; ask `Book` and it names `MediaItem`. Both replies are true, both were mapped in good faith, and the result was six edges where the corpus has three:

```
Book  --implementation--> MediaItem      MediaItem --inheritance--> Book
Dvd   --implementation--> MediaItem      MediaItem --inheritance--> Dvd
EmailNotifier --implementation--> Notifier   Notifier --inheritance--> EmailNotifier
```

The three phantoms are worse than noise: they point *at a struct* and are drawn as inheritance, so a Go diagram claimed that an interface extends its own implementors.

The tie-break is a **kind** question, not a direction question, because kinds are the one thing both answers agree on: an `interface` (or Rust `trait`) can only ever be the supertype. `dedupeReversedHierarchy` (`src/harvest/mapSymbols.ts`) therefore keeps, of a pair harvested in both directions, the edge whose *target* is the interface, and drops its mirror. When neither end is an interface — two classes each claiming to extend the other — **both survive**, because nothing here can honestly pick a winner and hiding the pair would hide a real finding about the server.

### C# — why it is still UNVERIFIED

No .NET SDK on the test machine, and card 12 does not install toolchains: `ms-dotnettools.csharp` downloads a .NET runtime on activation. Installing the *extension* without the toolchain would be worse than leaving it out — the extension activates, the server never starts, and the matrix would report "no symbols" as though the server were at fault.

So the row carries a machine-level reason instead of a result. Both rows' expectations are written down in `src/test/integration/matrixLanguages.ts`, taken from the corpus contract:

- **Go** — twelve entities, not eleven: `ItemDetails` is the embedded struct standing in for the base class. Inheritance is interface satisfaction plus embedding, so `Book ──▷ MediaItem` should surface as *realization*, and `LoanStatus` (a named `int`) is expected as `class`, not `enum`.
- **C#** — the interface is `INotifier`; otherwise identical to the Java row.

Both light up with no new test code, and now with no code change at all, on a machine that has the toolchain. Install it, then say so:

```bash
LSP_UML_MATRIX_TOOLCHAINS=go,csharp npm run test:matrix
```

Each listed language id promotes that row's `toolchainExtensionId` to a real `extensionId` and clears its `blocked` reason (`src/test/integration/matrixLanguages.ts:361-383`), so the runner installs the extension and the suite asserts the row. Unlisted rows keep their reason and skip, which is why a bare laptop run is unchanged. CI's `matrix:languages` job sets exactly this variable after provisioning Go and the .NET SDK — see `docs/12-ci.md`.

## What would move a row up

- **A supertypes-first hierarchy path.** Today there is one route to an edge — ask a supertype for its implementors — and it structurally cannot see an edge whose supertype is out of scope, which is why every entity is stamped `inheritance: 'partial'`. Pylance answers `provideSupertypes` today; gopls and Roslyn advertise it. A `prepareTypeHierarchy` + `provideSupertypes` branch would upgrade the Python row to `full` and is worth a decision record. The matrix records what each server answers on every run, so the evidence keeps itself current.
- ~~**Rust `impl` blocks.**~~ Done — card 22. Rust went from 0/3 edges and no methods to a fully green row.
- ~~**Readiness that means what it says.**~~ Done — card 21. "Symbols arrived" is no longer taken as "the server is ready" on a server that has two of them; see the jdtls trap above.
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

### Containerized measurement of Go — reconciled

On 2026-08-30 the Go row ran for real for the first time, inside
`ci/docker/go/` (Go 1.23.4 + gopls 0.17.1 + golang.go 0.56.1, linux/arm64) via
`npm run conformance go`. Six of the row's seven assertions passed on that first
run; the edge assertion did not, and the reason was a finding rather than a
mistake in the image — gopls answers `executeImplementationProvider` in **both**
directions, so the harvest recorded each relationship twice, once reversed.

Card 24 fixed that in the harvest (see "Bidirectional implementation answers"
above) rather than by relaxing the row, and a re-run of the same command on the
same image now passes all seven assertions with exactly the three expected
edges. The `matrix:go` job is green.

One trap worth recording for the next person to run this locally: the
`lsp-uml-conformance-modules` volume is populated once and then reused whenever
`node_modules/.package-lock.json` exists (`scripts/conformance.mjs`), so a
volume created before a dependency was added fails the *build* inside the
container with `Could not resolve "three"` and reports as a language failure.
`docker volume rm lsp-uml-conformance-modules` and re-run.

**This is now wired up, and the toolchains live in images rather than on a runner** (`decisions/11-containerized-conformance.md`). `ci/docker/<lang>/` builds one image per language — one toolchain, one pre-installed extension, a baked VS Code — and `.gitlab-ci.yml` runs six parallel `matrix:<lang>` jobs on them in **strict** mode, where a server that never answers fails instead of pending. The same images run locally through `npm run conformance [lang…]`, so nobody needs a JDK, Go or .NET installed. Card `boards/project-backlog/13-ci-pipeline.md`; details in `docs/12-ci.md`.

## Graceful degradation for everything else

A language with no server at all is the common case, and it is covered offline by `src/test/integration/degradation.test.ts` in the default suite: opening a Java, Python, Go, Rust or C# corpus file in a host that has only VS Code's built-in language features yields an **empty, well-formed `UmlModel`** — right IR version, right scope, survives the webview bridge — plus a `meta.notes` line that blames the language server and carries no stack trace, per `features/graceful-degradation.feature`. The command entry points warn instead of drawing when there is no active editor or the resource has a non-`file` scheme.

One clause of that feature is **not** implemented in v0.1.0: the message does not suggest *installing or enabling a language extension* (`features/graceful-degradation.feature:40`). The harvest cannot tell "no server" from "empty file" (docs/04 spike correction 3), so its note says both are possible, and the command says "no types found". The gap is pinned as a pending test in that suite rather than quietly dropped.
