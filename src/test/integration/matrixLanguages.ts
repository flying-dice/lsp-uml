/**
 * The multi-language compatibility matrix, as data.
 *
 * One row per `corpus/` fixture (docs/06-test-corpus.md). Two consumers:
 *
 *  - `runTests.ts` reads {@link matrixExtensionIds} to install the language
 *    extensions into the matrix profile *before* the host launches;
 *  - `matrix.test.ts` turns each row into a suite that either asserts the row's
 *    expectations against a live server or **skips with a logged reason**.
 *
 * The expectations below are the corpus contract (docs/06-test-corpus.md:22-35)
 * restated per language, including the deviations that doc already records —
 * Go's interface+embedding instead of inheritance, Rust's trait impls, C#'s
 * `INotifier`. Where a *server* deviates from the contract in a way the doc did
 * not predict, the expectation here records the observed truth and
 * docs/10-language-matrix.md explains it. Nothing here is relaxed silently.
 *
 * This module is `vscode`-free on purpose: the runner (a plain Node process)
 * imports it too.
 */

export interface MatrixEdge {
  /** Subtype / implementor entity name. */
  readonly from: string;
  /** Supertype / interface entity name. */
  readonly to: string;
  readonly kind: 'inheritance' | 'implementation';
}

export interface MatrixLanguage {
  readonly id: string;
  readonly label: string;
  /** Fixture folder under `corpus/`. */
  readonly folder: string;
  /** Harvest scope, relative to `corpus/<folder>` (`.` for the fixture root). */
  readonly sourceRoot: string;
  /** Glob restricting the harvest to this language's sources. */
  readonly include: string;
  /** Human-readable server name, for docs/10-language-matrix.md. */
  readonly server: string;
  /**
   * Marketplace extension installed into the matrix profile. Absent means the
   * capability ships with VS Code (TypeScript) — or that installing it would be
   * pointless without a toolchain, in which case {@link blocked} says why.
   */
  readonly extensionId?: string;
  /**
   * Why this language cannot be verified on a bare developer machine. Set means
   * "expected to skip"; the suite still probes, so a machine that *does* have
   * the toolchain lights the row up without a code change.
   */
  readonly blocked?: string;
  /**
   * The extension this row *would* install if the machine had the toolchain
   * {@link blocked} names. It is promoted to {@link extensionId} — and the
   * block lifted — when this row's {@link id} is listed in
   * `LSP_UML_MATRIX_TOOLCHAINS` (see {@link MATRIX_LANGUAGES}).
   */
  readonly toolchainExtensionId?: string;
  /** File whose symbols prove the server is up, relative to `corpus/<folder>`. */
  readonly probeFile: readonly string[];
  /** A symbol that file must contain once the server is ready. */
  readonly probeSymbol: string;
  /** Every entity a folder harvest of `sourceRoot` should produce, sorted. */
  readonly expectedEntities: readonly string[];
  /** Expected IR `EntityKind` per entity — the per-language deviations live here. */
  readonly expectedKinds: Readonly<Record<string, string>>;
  /** Expected hierarchy edges. An empty list is a claim too: "this server gives none". */
  readonly expectedEdges: readonly MatrixEdge[];
  /** One entity whose members are asserted by name → `MemberKind`. */
  readonly memberProbe?: {
    readonly entity: string;
    readonly members: Readonly<Record<string, string>>;
  };
  /**
   * Expected `UmlMember.detail` — the signature text a diagram shows — for one
   * entity, and **where it came from**.
   *
   * The `source` column is the point. Card 29 added a hover pass that fills
   * members the symbol provider left bare (decisions/15), and the rule that
   * makes it safe is that it never overwrites: a server that fills
   * `DocumentSymbol.detail` itself keeps its own text, in its own shape. Pinning
   * the exact strings per language is how that rule is enforced rather than
   * asserted — jdtls's `String fromAddress` and rust-analyzer's
   * `fn(&self) -> String` are shapes the hover cleaner would never produce, so
   * this test fails the moment the pass starts stamping over them.
   *
   * Absent for a row that has never run on a machine with its toolchain: an
   * expectation nobody has measured is a guess, and this file does not guess.
   */
  readonly detailProbe?: {
    readonly entity: string;
    readonly source: 'hover' | 'documentSymbol';
    readonly details: Readonly<Record<string, string>>;
  };
  /**
   * Members the corpus contains that this pipeline provably does **not**
   * harvest. Pinned rather than described, so that fixing the gap fails this
   * suite and forces the matrix — and docs/10 — to be updated with it.
   */
  readonly memberGap?: {
    readonly entity: string;
    readonly absent: readonly string[];
    readonly why: string;
  };
  /**
   * The **complete** member list of one entity, as `<kind> <name>` in source
   * order — the assertion for a language whose members do not all live inside
   * the type's own symbol.
   *
   * Only Rust needs it (card 22): rust-analyzer puts methods in `impl` blocks,
   * which the harvest folds onto the impl'd type. Spot-checking a few names
   * would not notice the fold silently reverting to "fields only", and it would
   * not notice the honest oddity this language produces either — `Book` has a
   * *field* `id` and a *method* `id()`, so the list is ordered and exhaustive
   * rather than a name → kind map that one of the two would win.
   */
  readonly implBlockProbe?: {
    readonly entity: string;
    readonly members: readonly string[];
  };
  /** Patience for the *first* answer from a cold server. jdtls needs minutes. */
  readonly readinessMs: number;
  /** Free text carried into docs/10-language-matrix.md. */
  readonly caveat: string;
}

const TS_KINDS = {
  Book: 'class',
  Catalog: 'class',
  Dvd: 'class',
  EmailNotifier: 'class',
  LendingService: 'class',
  Loan: 'class',
  LoanStatus: 'enum',
  MediaItem: 'class',
  Member: 'class',
  Notifier: 'interface',
  Repository: 'class',
} as const;

const CLASSIC_ENTITIES = [
  'Book',
  'Catalog',
  'Dvd',
  'EmailNotifier',
  'LendingService',
  'Loan',
  'LoanStatus',
  'MediaItem',
  'Member',
  'Notifier',
  'Repository',
];

const CLASSIC_EDGES: readonly MatrixEdge[] = [
  { from: 'Book', to: 'MediaItem', kind: 'inheritance' },
  { from: 'Dvd', to: 'MediaItem', kind: 'inheritance' },
  { from: 'EmailNotifier', to: 'Notifier', kind: 'implementation' },
];

const ROWS: readonly MatrixLanguage[] = [
  {
    id: 'typescript',
    label: 'TypeScript',
    folder: 'typescript',
    sourceRoot: 'src',
    include: '**/*.ts',
    server: 'tsserver (built into VS Code)',
    probeFile: ['src', 'domain', 'media.ts'],
    probeSymbol: 'MediaItem',
    expectedEntities: CLASSIC_ENTITIES,
    expectedKinds: TS_KINDS,
    expectedEdges: CLASSIC_EDGES,
    memberProbe: {
      entity: 'MediaItem',
      members: {
        constructor: 'constructor',
        describe: 'method',
        loanPeriodDays: 'method',
        title: 'property',
      },
    },
    // The only row whose signatures come from the hover provider, because it is
    // the only server measured that leaves `DocumentSymbol.detail` empty.
    detailProbe: {
      entity: 'MediaItem',
      source: 'hover',
      details: {
        constructor: '(id: string, title: string, year: number): MediaItem',
        id: ': string',
        title: ': string',
        year: ': number',
        loanPeriodDays: '(): number',
        describe: '(): string',
      },
    },
    readinessMs: 60_000,
    caveat:
      'No type hierarchy provider; inheritance comes from the implementation-provider fallback. DocumentSymbol.detail is always "", so member signatures are read from the hover provider instead (decisions/15) — display text only.',
  },
  {
    id: 'java',
    label: 'Java',
    folder: 'java',
    sourceRoot: 'src/main/java/com/lspuml/corpus',
    include: '**/*.java',
    server: 'jdtls (redhat.java)',
    extensionId: 'redhat.java',
    probeFile: ['src', 'main', 'java', 'com', 'lspuml', 'corpus', 'domain', 'MediaItem.java'],
    probeSymbol: 'MediaItem',
    // Observed, not assumed: jdtls puts the type parameters *in the symbol
    // name*, so the generic store is the entity `Repository<T>` while tsserver
    // calls the same class `Repository`. Normalising that would mean parsing a
    // name, which the zero-parser rule forbids — so the matrix records it.
    expectedEntities: [...CLASSIC_ENTITIES.filter((name) => name !== 'Repository'), 'Repository<T>'],
    expectedKinds: { ...TS_KINDS, 'Repository<T>': 'class' },
    expectedEdges: CLASSIC_EDGES,
    memberProbe: {
      entity: 'MediaItem',
      // Same story one level down: a jdtls member *name* carries its signature.
      members: {
        'MediaItem(String, String, int)': 'constructor',
        'describe()': 'method',
        'loanPeriodDays()': 'method',
        title: 'field',
      },
    },
    // jdtls fills `detail` itself, so the hover pass never fires for Java —
    // and these shapes prove it: a return type with no parameters for a method
    // (the parameters are in the *name*), and a bare `Type name` for a field.
    detailProbe: {
      entity: 'MediaItem',
      source: 'documentSymbol',
      details: {
        id: 'String id',
        title: 'String title',
        year: 'int year',
        'MediaItem(String, String, int)': '(String id, String title, int year)',
        'loanPeriodDays()': ': int',
        'describe()': ': String',
      },
    },
    // jdtls has to start a JVM, import the Maven project and index it. Card 01
    // measured tsserver waking in ~400ms; jdtls is two orders of magnitude worse
    // on a cold workspace, and this budget is the whole reason test:matrix is a
    // separate script.
    readinessMs: 300_000,
    caveat:
      'Needs a JDK 17+ on PATH. First run imports the Maven project, which is minutes, not seconds.',
  },
  {
    id: 'python',
    label: 'Python',
    folder: 'python',
    sourceRoot: 'lending',
    include: '**/*.py',
    server: 'Pylance (ms-python.python + ms-python.vscode-pylance)',
    extensionId: 'ms-python.python',
    probeFile: ['lending', 'domain', 'media.py'],
    probeSymbol: 'MediaItem',
    expectedEntities: CLASSIC_ENTITIES,
    // Python has no `interface` keyword: `Notifier` is a typing.Protocol and
    // `LoanStatus` an Enum *class*, so both come back as SymbolKind.Class. The
    // realization edge therefore reads as inheritance — see docs/10.
    expectedKinds: { ...TS_KINDS, Notifier: 'class', LoanStatus: 'class' },
    expectedEdges: [
      { from: 'Book', to: 'MediaItem', kind: 'inheritance' },
      { from: 'Dvd', to: 'MediaItem', kind: 'inheritance' },
      { from: 'EmailNotifier', to: 'Notifier', kind: 'inheritance' },
    ],
    memberProbe: {
      entity: 'MediaItem',
      members: {
        __init__: 'method',
        describe: 'method',
        loan_period_days: 'method',
      },
    },
    // Pylance fills `detail` with its own inference syntax, `Self@MediaItem`
    // and all. Untouched by the hover pass.
    detailProbe: {
      entity: 'MediaItem',
      source: 'documentSymbol',
      details: {
        __init__: '(self: Self@MediaItem, id: str, title: str, year: int) -> None',
        id: ': str',
        year: ': int',
        loan_period_days: '(self: Self@MediaItem) -> int',
        describe: '(self: Self@MediaItem) -> str',
      },
    },
    readinessMs: 180_000,
    caveat:
      'Pylance is the default language server of ms-python.python. Protocols and Enums are ordinary classes to the symbol provider.',
  },
  {
    id: 'rust',
    label: 'Rust',
    folder: 'rust',
    sourceRoot: 'src',
    include: '**/*.rs',
    server: 'rust-analyzer (rust-lang.rust-analyzer)',
    extensionId: 'rust-lang.rust-analyzer',
    probeFile: ['src', 'domain', 'media.rs'],
    probeSymbol: 'MediaItem',
    expectedEntities: CLASSIC_ENTITIES,
    // docs/06 §Rust: MediaItem and Notifier are traits, everything else a
    // struct; there is no base class anywhere in the fixture.
    expectedKinds: {
      Book: 'struct',
      Catalog: 'struct',
      Dvd: 'struct',
      EmailNotifier: 'struct',
      LendingService: 'struct',
      Loan: 'struct',
      LoanStatus: 'enum',
      MediaItem: 'interface',
      Member: 'struct',
      Notifier: 'interface',
      Repository: 'struct',
    },
    /*
     * Three edges since card 22, and every one of them is a trait impl.
     *
     * The corpus has no inheritance: `MediaItem` and `Notifier` are traits, so
     * `hierarchyKindFor` calls all three edges `implementation` where the
     * TypeScript row calls the first two `inheritance`. Until card 22 this list
     * was empty, because rust-analyzer's implementation provider answers with
     * the position of the target-type token inside `impl MediaItem for Book` —
     * a range that names `Book` without being `Book`'s own identifier, so
     * `resolveDeclarationAt` rejected it. `MappedDocument.declarationRanges`
     * (src/harvest/mapSymbols.ts) now carries impl headers as naming ranges.
     */
    expectedEdges: [
      { from: 'Book', to: 'MediaItem', kind: 'implementation' },
      { from: 'Dvd', to: 'MediaItem', kind: 'implementation' },
      { from: 'EmailNotifier', to: 'Notifier', kind: 'implementation' },
    ],
    memberProbe: {
      // A trait's methods are declared in the trait body, so they do arrive.
      entity: 'MediaItem',
      members: { id: 'method', describe: 'method', loan_period_days: 'method' },
    },
    // rust-analyzer writes Rust: `fn(&self) -> String`, receiver included. The
    // hover pass leaves every one of them alone.
    detailProbe: {
      entity: 'MediaItem',
      source: 'documentSymbol',
      details: {
        id: 'fn(&self) -> &str',
        title: 'fn(&self) -> &str',
        year: 'fn(&self) -> u16',
        loan_period_days: 'fn(&self) -> u32',
        describe: 'fn(&self) -> String',
      },
    },
    // Card 22 closed the `memberGap` this row used to pin (`Book` without
    // `describe`/`loan_period_days`). The replacement is stronger than the gap
    // was: an exact member list for the struct whose methods all live in an
    // `impl` block, so a regression to "fields only" fails here immediately.
    implBlockProbe: {
      entity: 'Book',
      members: [
        'field id',
        'field title',
        'field year',
        'field author',
        'field pages',
        'method id',
        'method title',
        'method year',
        'method loan_period_days',
        'method describe',
      ],
    },
    readinessMs: 240_000,
    caveat:
      'Needs cargo/rustc on PATH (the extension bundles the rust-analyzer binary). No type hierarchy provider — same fallback path as TypeScript. Methods live in `impl` blocks, which the harvest folds onto the impl’d type (card 22); a struct therefore shows a field and a method of the same name where the corpus has both.',
  },
  {
    id: 'go',
    label: 'Go',
    folder: 'go',
    sourceRoot: '.',
    include: '**/*.go',
    server: 'gopls (golang.go)',
    // Deliberately no extensionId by default: golang.go without a Go toolchain
    // installs fine and then fails to start gopls, which would look like a
    // server bug rather than a missing toolchain. Installing Go is out of scope
    // for a developer machine — CI declares the toolchain it provisioned with
    // `LSP_UML_MATRIX_TOOLCHAINS=go`, which promotes the id below.
    blocked: 'no `go` toolchain on this machine; golang.go builds gopls from source on first run',
    toolchainExtensionId: 'golang.go',
    probeFile: ['domain', 'media.go'],
    probeSymbol: 'MediaItem',
    expectedEntities: [...CLASSIC_ENTITIES, 'ItemDetails'].sort(),
    expectedKinds: {
      Book: 'struct',
      Catalog: 'struct',
      Dvd: 'struct',
      EmailNotifier: 'struct',
      ItemDetails: 'struct',
      LendingService: 'struct',
      Loan: 'struct',
      LoanStatus: 'class',
      MediaItem: 'interface',
      Member: 'struct',
      Notifier: 'interface',
      Repository: 'struct',
    },
    expectedEdges: [
      { from: 'Book', to: 'MediaItem', kind: 'implementation' },
      { from: 'Dvd', to: 'MediaItem', kind: 'implementation' },
      { from: 'EmailNotifier', to: 'Notifier', kind: 'implementation' },
    ],
    readinessMs: 240_000,
    caveat:
      'Inheritance is interface satisfaction plus struct embedding (docs/06 §Go); `ItemDetails` is the embedded state holder and has no counterpart in the other fixtures.',
  },
  {
    id: 'csharp',
    label: 'C#',
    folder: 'csharp',
    sourceRoot: '.',
    include: '**/*.cs',
    server: 'Roslyn LSP (ms-dotnettools.csharp)',
    blocked:
      'no `dotnet` SDK on this machine; ms-dotnettools.csharp acquires a .NET runtime on activation',
    toolchainExtensionId: 'ms-dotnettools.csharp',
    probeFile: ['Domain', 'MediaItem.cs'],
    probeSymbol: 'MediaItem',
    expectedEntities: [...CLASSIC_ENTITIES.filter((name) => name !== 'Notifier'), 'INotifier'].sort(),
    expectedKinds: {
      Book: 'class',
      Catalog: 'class',
      Dvd: 'class',
      EmailNotifier: 'class',
      INotifier: 'interface',
      LendingService: 'class',
      Loan: 'class',
      LoanStatus: 'enum',
      MediaItem: 'class',
      Member: 'class',
      Repository: 'class',
    },
    expectedEdges: [
      { from: 'Book', to: 'MediaItem', kind: 'inheritance' },
      { from: 'Dvd', to: 'MediaItem', kind: 'inheritance' },
      { from: 'EmailNotifier', to: 'INotifier', kind: 'implementation' },
    ],
    readinessMs: 300_000,
    caveat: 'The interface is `INotifier` (C# idiom, docs/06 §C#).',
  },
];

/**
 * Toolchains the *machine* claims to provide, as language ids:
 * `LSP_UML_MATRIX_TOOLCHAINS=go,csharp npm run test:matrix`.
 *
 * The rows above are written for a bare developer laptop, where installing
 * `golang.go` without a `go` on PATH (or `ms-dotnettools.csharp` without a
 * .NET SDK) would report "the server never answered" for what is really a
 * missing toolchain — a lie the matrix must not publish (docs/10 §Go and C#).
 * CI *does* provision those toolchains, so it says so with this variable
 * instead of the repo carrying a second, CI-only copy of the table. Anything
 * unlisted keeps its `blocked` reason and skips, so the default local run is
 * unchanged.
 */
const TOOLCHAINS_PROVIDED = new Set(
  (process.env.LSP_UML_MATRIX_TOOLCHAINS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0),
);

function withProvidedToolchain(language: MatrixLanguage): MatrixLanguage {
  if (language.toolchainExtensionId === undefined || !TOOLCHAINS_PROVIDED.has(language.id)) {
    return language;
  }
  // `blocked` is cleared, not kept: it is a machine-level claim ("no go here")
  // that this machine has just falsified, and `prepare()` folds it into every
  // skip reason (matrix.test.ts:320-327) — a Go row that skipped for a real
  // reason must not still blame a missing toolchain.
  return { ...language, extensionId: language.toolchainExtensionId, blocked: undefined };
}

/**
 * The matrix, resolved for *this* machine. Identical to {@link ROWS} unless
 * `LSP_UML_MATRIX_TOOLCHAINS` promotes a toolchain-gated row.
 */
export const MATRIX_LANGUAGES: readonly MatrixLanguage[] = ROWS.map(withProvidedToolchain);

/**
 * Which rows this run is about.
 *
 * Three levels, narrowest first:
 *
 *  - `LSP_UML_MATRIX_LANG=go` — **one** row. This is the conformance mode
 *    (decisions/11): a per-language container holds exactly one toolchain and
 *    one baked extension, so it must run exactly one row and must not so much
 *    as *try* to install the other five extensions.
 *  - `LSP_UML_MATRIX_ONLY=java,python` — a subset, for iterating on a laptop.
 *  - neither — every row, which is what a bare-host `npm run test:matrix` does.
 *
 * An id nobody recognises is a hard error rather than an empty run: a typo in a
 * container's `LSP_UML_MATRIX_LANG` would otherwise pass CI by testing nothing.
 */
export function selectedMatrixLanguages(): readonly MatrixLanguage[] {
  const single = (process.env.LSP_UML_MATRIX_LANG ?? '').trim().toLowerCase();
  const list = (process.env.LSP_UML_MATRIX_ONLY ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  const wanted = single.length > 0 ? [single] : list;
  if (wanted.length === 0) {
    return MATRIX_LANGUAGES;
  }

  const known = new Set(MATRIX_LANGUAGES.map((language) => language.id));
  const unknown = wanted.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new Error(
      `unknown matrix language id(s): ${unknown.join(', ')} — known ids are ${[...known].join(', ')}`,
    );
  }
  return MATRIX_LANGUAGES.filter((language) => wanted.includes(language.id));
}

/**
 * Strict mode: an unavailable language **fails** instead of skipping.
 *
 * The default is deliberately forgiving — a laptop without a Go toolchain must
 * still get an honest partial answer, so a missing server prints
 * `[matrix] SKIP …` and the row stays pending (docs/10). That forgiveness is
 * exactly wrong inside a container built *around* one language: there, a skip
 * means the image is broken, and a broken image that reports "pending" is a
 * green pipeline claiming a row it never measured. `LSP_UML_MATRIX_STRICT=1`
 * turns every skip into a failure.
 */
export function matrixStrictMode(): boolean {
  return process.env.LSP_UML_MATRIX_STRICT === '1';
}

/**
 * Extensions the matrix run installs into its own profile, in priority order —
 * for the *selected* rows only, so a Go container never reaches for jdtls.
 */
export function matrixExtensionIds(): readonly string[] {
  return selectedMatrixLanguages().flatMap((language) =>
    language.extensionId === undefined ? [] : [language.extensionId],
  );
}
