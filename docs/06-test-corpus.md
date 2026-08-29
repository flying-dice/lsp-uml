# Test Corpus

*A mirrored fixture corpus under `corpus/` — one small library-lending domain model implemented identically in spirit across six languages. Requested explicitly by the product owner as test data (exempt from the planning-phase no-bootstrapping gate: it contains no extension source and no test-harness code). First consumer: the card 01 spike (boards/project-backlog/01-spike-lsp-symbol-harvest.md), which runs the provider commands from docs/04-research-lsp-capabilities.md against each fixture. Later consumer: the automated matrix of card 12.*

## The domain model

Every language implements the same library lending system:

- **`MediaItem`** — abstract/base lendable item (`id`, `title`, `year`); abstract `loanPeriodDays()`, overridable `describe()`.
- **`Book`** and **`Dvd`** — concrete subclasses (`author`/`pages`, `director`/`runtimeMinutes`); `Book` overrides `describe()`.
- **`Notifier`** — interface with a single `notify(recipient, message)`; **`EmailNotifier`** implements it. The interface lives in `domain`, the implementation in `services`, so the realization edge crosses packages.
- **`Member`** — holds a `List<Loan>` (composition + collection); `addLoan`, `activeLoans`.
- **`Loan`** — references exactly one `MediaItem` (association), plus `memberId`, `dueDate`, `status`; `isOverdue(today)`.
- **`LoanStatus`** — enum: `Active`, `Overdue`, `Returned`.
- **`Repository<T>`** — generic keyed store (`add`, `get`, `all`); **`Catalog`** wraps a `Repository<MediaItem>`.
- **`LendingService`** — constructor-injected `Catalog` + `Notifier` (dependency injection, cross-file/cross-package deps); `checkout` drives the canonical call chain; `overdueFine(daysOverdue)` is directly recursive.

Canonical call chain (sequence-diagram fixture): `LendingService.checkout → Catalog.find → Repository.get`, then `Member.addLoan` and `Notifier.notify`. Recursion fixture: `LendingService.overdueFine` calls itself.

## UML feature checklist

| UML feature | Where it appears |
|---|---|
| Abstract class + inheritance | `MediaItem` ◁— `Book`, `Dvd` |
| Interface realization | `Notifier` ◁·· `EmailNotifier` (cross-package) |
| Method override | `Book.describe()` overrides `MediaItem.describe()` |
| Association | `Loan → MediaItem` (one) |
| Composition + collection | `Member ◆→ Loan` (list of) |
| Enum | `LoanStatus` (3 values) |
| Generics | `Repository<T>`; instantiated as `Repository<MediaItem>` in `Catalog` |
| Dependency / DI | `LendingService → Catalog`, `LendingService → Notifier` (constructor) |
| Cross-file, cross-package edges | services → domain in every language |
| Call chain (sequence depth ≥ 3) | `LendingService.checkout → Catalog.find → Repository.get` |
| Recursion | `LendingService.overdueFine(n)` → itself |
| Packages / components (≥ 2) | `domain` + `services` modules per language |

## Directory layout

```
corpus/
  typescript/
    tsconfig.json
    src/domain/       media.ts, loan.ts, member.ts, notifier.ts
    src/services/     repository.ts, catalog.ts, emailNotifier.ts, lendingService.ts
    src/index.ts      (barrel re-exports)
  java/
    pom.xml
    src/main/java/com/lspuml/corpus/domain/
                      MediaItem, Book, Dvd, LoanStatus, Loan, Member, Notifier (.java)
    src/main/java/com/lspuml/corpus/services/
                      Repository, Catalog, EmailNotifier, LendingService (.java)
  go/
    go.mod            (module lspuml.dev/corpus)
    domain/           media.go, loan.go, member.go, notifier.go
    services/         repository.go, catalog.go, emailnotifier.go, lendingservice.go
  rust/
    Cargo.toml
    src/lib.rs
    src/domain/       mod.rs, media.rs, loan.rs, member.rs, notifier.rs
    src/services/     mod.rs, repository.rs, catalog.rs, email_notifier.rs, lending_service.rs
  python/
    pyproject.toml
    lending/domain/   __init__.py, media.py, loan.py, member.py, notifier.py
    lending/services/ __init__.py, repository.py, catalog.py, email_notifier.py, lending_service.py
  csharp/
    Corpus.csproj
    Domain/           MediaItem, Book, Dvd, Loan (+LoanStatus), Member, INotifier (.cs)
    Services/         Repository, Catalog, EmailNotifier, LendingService (.cs)
```

Each project is minimal, standard, and dependency-free so the mainstream language server indexes it out of the box — no build step, no lockfiles, no network access needed.

## Per-language toolchain notes and mapping deviations

Class and member names match across languages wherever idiomatic casing allows (`checkout`/`Checkout`, `overdueFine`/`overdue_fine`/`OverdueFine`, etc.). Notes and deviations from the mirrored model, per language:

### TypeScript (tsserver)

The baseline: `abstract class`, `interface`, `enum`, `Repository<T>` all literal. `tsconfig.json` with `strict`; two folders under `src/` act as the modules. Recall tsserver has **no type hierarchy** (docs/04 §4) — this fixture is where the implementation-provider fallback gets validated.

### Java (jdtls)

Literal mapping. Minimal Maven `pom.xml` (no dependencies, Java 17) purely so jdtls resolves the source roots; two packages give the component split. `Repository.get` returns `Optional<T>` (idiomatic; the call chain is unchanged).

### Go (gopls)

**No inheritance.** `MediaItem` becomes an *interface* (`ID`, `Title`, `LoanPeriodDays`, `Describe`); the shared state lives in an embedded struct `ItemDetails` that `Book`/`Dvd` embed. The "MediaItem ◁— Book" edge therefore surfaces as *interface satisfaction + struct embedding*, not supertype/subtype — exactly the divergence the harvest layer must learn to map. `Book.Describe` shadowing `ItemDetails.Describe` stands in for override. Generics via `Repository[T any]`; enum via `LoanStatus int` + `iota` consts with a `String()` method. `services/emailnotifier.go` carries the idiomatic `var _ domain.Notifier = (*EmailNotifier)(nil)` compile-time assertion.

### Rust (rust-analyzer)

**Trait impl only.** `MediaItem` is a trait with a default `describe()` (overridden by `Book`'s impl); `Book`/`Dvd` are unrelated structs with duplicated `id`/`title`/`year` fields — there is no base-class edge, only `impl MediaItem for …`. `Loan.item` is `Rc<dyn MediaItem>` (shared ownership stands in for the association). Dates are plain `u32` day counters to stay dependency-free (no `chrono`). rust-analyzer also lacks type hierarchy (docs/04 §4), so this fixture exercises the same fallback path as TypeScript.

### Python (Pylance)

`MediaItem` is an `abc.ABC`; `Notifier` is a `typing.Protocol` that `EmailNotifier` *explicitly* subclasses, giving both structural-interface semantics and an explicit edge Pylance can index. Full type hints everywhere (Pylance needs them for member typing); `Repository(Generic[T])`, `LoanStatus(Enum)`, `Loan` as a `@dataclass`. `pyproject.toml` declares zero dependencies (setuptools backend only); the `lending` package with `domain`/`services` subpackages gives the component split.

### C# (Roslyn LSP)

Literal mapping, except the interface is **`INotifier`** — the `I` prefix is non-negotiable C# idiom. `LoanStatus` shares `Loan.cs` (multiple small types per file is idiomatic). SDK-style `Corpus.csproj`, `net8.0`, nullable enabled, implicit usings, no packages; two namespaces (`LspUml.Corpus.Domain`, `LspUml.Corpus.Services`) give the component split.

## How the corpus is used

1. **Card 01 spike (now):** open each `corpus/<lang>/` folder in VS Code with the mainstream language extension installed, run the provider commands from docs/04 §1 (`executeDocumentSymbolProvider`, `prepareTypeHierarchy` + supertypes/subtypes, `executeImplementationProvider`, call hierarchy, semantic tokens) against these files, and record per-language fidelity: does the `Loan → MediaItem` association survive? Does Go's embedding appear anywhere in a hierarchy? What lands in `DocumentSymbol.detail`?
2. **Card 12 matrix (later):** the same fixtures become the input to an automated run asserting the harvested IR per language/capability combination. Because every fixture encodes the *same* checklist above, the matrix reduces to "which rows of the feature table does each server yield" — the graceful-degradation ladder of docs/04 §6 made measurable.
3. **Golden files (later):** renderer cards (05, 10, 19) can pin expected PlantUML/Mermaid output for the corpus, since the model is frozen. Changing the corpus model is therefore a breaking change to every golden — treat this contract as append-only.

Maintenance rules: the corpus contains fixtures only — no extension source, no test runners, no harness code, no lockfiles or build output. Additions (a new language, a new UML feature) extend the checklist table first, then every language, in one change.
