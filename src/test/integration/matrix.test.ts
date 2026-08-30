/**
 * The multi-language compatibility matrix (card 12), run against **real
 * language servers** inside `@vscode/test-electron`.
 *
 * `npm run test:matrix` opens `corpus/` whole, with the extensions of
 * `matrixLanguages.ts` installed into a profile of its own, and asks one
 * question per language: *harvest this fixture — how much of the frozen corpus
 * contract (docs/06-test-corpus.md:22-35) survives?*
 *
 * ## Skipping is a first-class result
 *
 * A language whose server is absent (no toolchain, no extension, never became
 * ready) **skips with a logged reason** instead of failing. That is the whole
 * point of the script: a laptop without a Go toolchain must still be able to
 * run the matrix and get an honest partial answer, and CI — or a machine with
 * more toolchains — lights the same rows up with no code change. Every skip
 * prints `[matrix] SKIP <language>: <reason>`, and those reasons are what
 * docs/10-language-matrix.md's UNVERIFIED column quotes.
 *
 * ## Why the assertions are exact
 *
 * The corpus is frozen and identical in spirit across six languages, so
 * "which rows of the feature table does this server yield" is a *set*
 * comparison, not a spot check. Entity names, entity kinds and hierarchy edges
 * are asserted exactly. Where a server genuinely reports something different
 * from the other five — Python's Protocol is an ordinary class, Rust puts
 * methods in `impl` blocks — the expectation in `matrixLanguages.ts` records the
 * observed truth and docs/10 explains it. Nothing is loosened to a
 * `length > 0`.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import * as vscode from 'vscode';

import { VscodeSymbolSource } from '../../harvest';
import { PROVIDER_COMMANDS, executeProvider, executeProviderList } from '../../harvest/providerCommands';
import { withTimeout } from '../../harvest/retry';
import type { UmlModel } from '../../ir';
import type { MatrixLanguage } from './matrixLanguages';
import { matrixStrictMode, selectedMatrixLanguages } from './matrixLanguages';

/** How long a language extension gets to finish `activate()` before it skips. */
const ACTIVATION_TIMEOUT_MS = 120_000;

/**
 * The matrix host opens a generated multi-root workspace with one folder per
 * fixture, so every server finds its project file (`pom.xml`, `Cargo.toml`,
 * `pyproject.toml`, `tsconfig.json`) exactly where it expects it: at a root.
 */
function fixtureRoot(language: MatrixLanguage): vscode.Uri {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const folder = folders.find((candidate) => candidate.name === language.folder);
  assert.ok(
    folder,
    `no workspace folder named ${language.folder} — runTests.ts must launch the generated ` +
      `matrix-corpus.code-workspace (got ${folders.map((f) => f.name).join(', ')})`,
  );
  return folder.uri;
}

function fixtureUri(language: MatrixLanguage, ...segments: string[]): vscode.Uri {
  return vscode.Uri.joinPath(fixtureRoot(language), ...segments);
}

function scopeUri(language: MatrixLanguage): vscode.Uri {
  return language.sourceRoot === '.'
    ? fixtureUri(language)
    : vscode.Uri.joinPath(fixtureUri(language), ...language.sourceRoot.split('/'));
}

interface PreparedLanguage {
  /** Set when the language could not be exercised; the suite then skips. */
  readonly skip?: string;
  readonly model?: UmlModel;
  /** Provider capabilities observed while probing, for docs/10. */
  readonly capabilities?: {
    readonly typeHierarchy: boolean;
    readonly supertypesOfSubclass: readonly string[];
    readonly callHierarchy: boolean;
  };
}

/**
 * Wait for the server to answer `documentSymbols` for the probe file.
 *
 * This deliberately reuses the harvest layer's own retry ladder
 * (src/harvest/retry.ts) rather than inventing a readiness check: whatever
 * patience the matrix needs, the product needs too. The budget is per language
 * because jdtls imports a Maven project before it says anything, and 20s of
 * TypeScript-shaped patience would report that as "unsupported".
 */
async function awaitServer(language: MatrixLanguage): Promise<string | undefined> {
  const uri = fixtureUri(language, ...language.probeFile);

  let document: vscode.TextDocument;
  try {
    document = await vscode.workspace.openTextDocument(uri);
  } catch (error) {
    return `probe file ${language.probeFile.join('/')} could not be opened (${String(error)})`;
  }

  // Half the budget opened-but-not-shown, half with the file in a visible
  // editor. `openTextDocument` fires `didOpen` and is enough for most servers,
  // but not all: cpptools is the documented exception
  // (docs/04-research-lsp-capabilities.md §5), and a server that needs the
  // second half is a finding worth printing, because the harvest layer only
  // ever does the first (src/harvest/vscodeSymbolSource.ts:302).
  const attempts = Math.max(4, Math.round(language.readinessMs / 2 / 8_000));
  const ladder = { attempts, initialDelayMs: 1_000, maxDelayMs: 8_000, timeoutMs: 30_000 };

  const started = Date.now();
  let outcome = await executeProviderList<vscode.DocumentSymbol>(
    PROVIDER_COMMANDS.documentSymbols,
    [uri],
    ladder,
  );

  if (outcome.degraded) {
    console.log(
      `[matrix] ${language.label}: silent for an opened-but-not-shown document after ` +
        `${Math.round((Date.now() - started) / 1_000)}s — showing it in an editor and retrying`,
    );
    await vscode.window.showTextDocument(document, { preview: true, preserveFocus: true });
    outcome = await executeProviderList<vscode.DocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [uri],
      ladder,
    );
    if (!outcome.degraded) {
      console.log(
        `[matrix] ${language.label}: FINDING — answers only for a *visible* editor. ` +
          'A folder harvest, which never shows documents, will come back empty.',
      );
    }
  }

  const waited = Date.now() - started;

  if (outcome.degraded) {
    return (
      `no document symbols for ${language.probeFile.join('/')} after ${Math.round(waited / 1_000)}s ` +
      `(opened and shown) — ${language.server} never became ready`
    );
  }

  console.log(`[matrix] ${language.label}: server ready in ${waited}ms`);
  const names = outcome.value.map((symbol) => symbol.name);
  if (!names.some((name) => name === language.probeSymbol)) {
    return `server answered but did not report ${language.probeSymbol}; got ${JSON.stringify(names)}`;
  }
  return undefined;
}

/**
 * Second-stage readiness: wait for the *implementation* provider, not just for
 * document symbols.
 *
 * Symbols and hierarchy come up at different times, and on jdtls they used to
 * come from different servers entirely (see MATRIX_SETTINGS in runTests.ts).
 * Harvesting the moment symbols appear produced a Java model with all eleven
 * types and zero edges — indistinguishable, from the outside, from a server
 * with no implementation provider. So the probe asks the base type for its
 * implementors until it hears something.
 *
 * A budget that runs out is **not** a skip: the harvest still runs and the edge
 * assertion records whatever the server offers. Some servers really do answer
 * nothing here, and that is a matrix result, not a test failure.
 */
async function awaitHierarchy(language: MatrixLanguage): Promise<boolean> {
  const uri = fixtureUri(language, ...language.probeFile);
  const symbols = await executeProviderList<vscode.DocumentSymbol>(
    PROVIDER_COMMANDS.documentSymbols,
    [uri],
    { attempts: 2, initialDelayMs: 500, timeoutMs: 30_000 },
  );
  const base = symbols.value.find((symbol) => symbol.name.startsWith(language.probeSymbol));
  if (base === undefined) {
    return false;
  }

  const attempts = Math.max(4, Math.round(language.readinessMs / 8_000));
  const started = Date.now();
  const outcome = await executeProviderList<vscode.Location | vscode.LocationLink>(
    PROVIDER_COMMANDS.implementation,
    [uri, base.selectionRange.start],
    { attempts, initialDelayMs: 1_000, maxDelayMs: 8_000, timeoutMs: 30_000 },
  );
  const waited = Date.now() - started;

  console.log(
    `[matrix] ${language.label}: implementations of ${language.probeSymbol} — ` +
      `${outcome.value.length} hit(s) after ${waited}ms`,
  );
  return !outcome.degraded;
}

/**
 * Ask the two hierarchy providers what they support, for the record.
 *
 * Card 12 must not *implement* a type-hierarchy harvest path — that is a
 * harvest-phase upgrade — but it is the first chance to find out which servers
 * would repay one. `supertypesOfSubclass` is the interesting column: a server
 * that answers it can give `Book ──▷ MediaItem` from the subclass side, which
 * the implementation-provider fallback structurally cannot (it only sees
 * subtypes of supertypes that are already in scope).
 */
async function probeHierarchy(
  language: MatrixLanguage,
  model: UmlModel,
): Promise<PreparedLanguage['capabilities']> {
  const subclass =
    model.entities.find((entity) => entity.name.startsWith('Book')) ?? model.entities[0];
  if (subclass === undefined) {
    return { typeHierarchy: false, supertypesOfSubclass: [], callHierarchy: false };
  }

  const uri = vscode.Uri.parse(subclass.location.uri);
  // Aim at the *identifier*, from the server's own `selectionRange` — asking
  // about the `class` keyword resolves to nothing, and guessing the column by
  // searching the line for the name is exactly the kind of parsing this project
  // does not do. This is the same position the implementation provider answered.
  const symbols = await executeProviderList<vscode.DocumentSymbol>(
    PROVIDER_COMMANDS.documentSymbols,
    [uri],
    { attempts: 2, initialDelayMs: 500, timeoutMs: 30_000 },
  );
  const declaration = symbols.value.find((symbol) => symbol.name === subclass.name);
  if (declaration === undefined) {
    return { typeHierarchy: false, supertypesOfSubclass: [], callHierarchy: false };
  }
  const namePosition = declaration.selectionRange.start;

  const prepared =
    (await executeProvider<vscode.TypeHierarchyItem[]>(
      PROVIDER_COMMANDS.prepareTypeHierarchy,
      uri,
      namePosition,
    )) ?? [];

  let supertypes: string[] = [];
  const first = prepared[0];
  if (first !== undefined) {
    const answered =
      (await executeProvider<vscode.TypeHierarchyItem[]>(PROVIDER_COMMANDS.supertypes, first)) ?? [];
    supertypes = answered.map((item) => item.name);
  }

  const callItems =
    (await executeProvider<vscode.CallHierarchyItem[]>(
      PROVIDER_COMMANDS.prepareCallHierarchy,
      uri,
      namePosition,
    )) ?? [];

  console.log(
    `[matrix] ${language.label}: prepareTypeHierarchy=${prepared.length} ` +
      `supertypes(${subclass.name})=${JSON.stringify(supertypes)} ` +
      `prepareCallHierarchy=${callItems.length}`,
  );

  return {
    typeHierarchy: prepared.length > 0,
    supertypesOfSubclass: supertypes,
    callHierarchy: callItems.length > 0,
  };
}

function describeModel(language: MatrixLanguage, model: UmlModel): void {
  console.log(
    `[matrix] ${language.label}: ${model.entities.length} entities, ` +
      `${model.relationships.length} relationships`,
  );
  console.log(
    `[matrix] ${language.label} entities:`,
    JSON.stringify(model.entities.map((entity) => `${entity.kind} ${entity.qualifiedName}`)),
  );
  console.log(
    `[matrix] ${language.label} edges:`,
    JSON.stringify(
      model.relationships.map(
        (relationship) =>
          `${relationship.from.split('#')[1]} --${relationship.kind}--> ${relationship.to.split('#')[1]}`,
      ),
    ),
  );
  console.log(`[matrix] ${language.label} notes:`, JSON.stringify(model.meta.notes ?? []));
  for (const entity of model.entities) {
    console.log(
      `[matrix] ${language.label} members of ${entity.name}:`,
      JSON.stringify(
        entity.members.map(
          (member) =>
            `${member.name}:${member.kind}${member.detail === undefined ? '' : ` [${member.detail}]`}`,
        ),
      ),
    );
  }
}

/**
 * `LSP_UML_MATRIX_DUMP=1` — print one file's raw symbol tree and the
 * implementation provider's answer for each of its top-level symbols.
 *
 * Asserts nothing; it exists because the alternative to measuring a server is
 * guessing at it. Card 22's whole fix turned on two facts no doc records — that
 * rust-analyzer reports an `impl` block as a top-level `SymbolKind.Object`, and
 * that its `selectionRange` is the *target type's* name token in the header
 * line — and both fell straight out of this dump. Keep it for the next server
 * whose shapes surprise us (`LSP_UML_MATRIX_ONLY=rust LSP_UML_MATRIX_DUMP=1
 * npm run test:matrix`).
 */
async function dumpRawSymbols(language: MatrixLanguage, uri: vscode.Uri): Promise<void> {
  const symbols = await executeProviderList<vscode.DocumentSymbol>(
    PROVIDER_COMMANDS.documentSymbols,
    [uri],
    { attempts: 2, initialDelayMs: 500, timeoutMs: 30_000 },
  );
  const dump = (list: readonly vscode.DocumentSymbol[], depth: number): unknown[] =>
    list.map((s) => ({
      d: depth,
      name: s.name,
      kind: s.kind,
      detail: s.detail,
      range: `${s.range.start.line}:${s.range.start.character}-${s.range.end.line}:${s.range.end.character}`,
      sel: `${s.selectionRange.start.line}:${s.selectionRange.start.character}-${s.selectionRange.end.line}:${s.selectionRange.end.character}`,
      children: dump(s.children, depth + 1),
    }));
  console.log(
    `[dump] ${language.label} raw symbols ${uri.path.split('/').pop()}:`,
    JSON.stringify(dump(symbols.value, 0), undefined, 1),
  );

  for (const top of symbols.value) {
    const hits = await executeProviderList<vscode.Location | vscode.LocationLink>(
      PROVIDER_COMMANDS.implementation,
      [uri, top.selectionRange.start],
      { attempts: 1, timeoutMs: 20_000 },
    );
    console.log(
      `[dump] ${language.label} implementations(${top.name}):`,
      JSON.stringify(
        hits.value.map((hit) =>
          'targetUri' in hit
            ? `${hit.targetUri.path.split('/').pop()}@${(hit.targetSelectionRange ?? hit.targetRange).start.line}:${(hit.targetSelectionRange ?? hit.targetRange).start.character}`
            : `${hit.uri.path.split('/').pop()}@${hit.range.start.line}:${hit.range.start.character}`,
        ),
      ),
    );
  }
}

/**
 * `LSP_UML_CAPTURE_DIR=… npm run test:matrix` — write the harvested model to
 * JSON, next to the dumps `src/test/integration/capture.ts` writes.
 *
 * The gallery rule is that a screenshot's model comes from a real server, and
 * `capture.ts` covers the two workspaces a plain host can serve (this repository
 * and `corpus/typescript`, both answered by tsserver). A picture of a *second*
 * language needs that language's server, and the only place one runs is here:
 * the matrix profile already installs `redhat.java`, already forces
 * `java.server.launchMode: Standard`, and already waits out jdtls's Maven
 * import. So the second-language figure is taken from the run that was going to
 * harvest Java anyway, rather than from a second copy of that machinery.
 *
 * Asserts nothing and changes nothing when the variable is unset, in the spirit
 * of `LSP_UML_MATRIX_DUMP` above: the matrix's job is still the contract, and
 * this is a side door for `scripts/shoot.mjs`
 * (`LSP_UML_MATRIX_LANG=java LSP_UML_CAPTURE_DIR=.vscode-test/capture npm run test:matrix`).
 */
function writeCaptureDump(language: MatrixLanguage, model: UmlModel): void {
  const outDir = process.env.LSP_UML_CAPTURE_DIR ?? '';
  if (outDir === '') {
    return;
  }
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `matrix-${language.id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(model, undefined, 1)}\n`, 'utf8');
  console.log(`[matrix] wrote ${file}`);
}

async function prepare(language: MatrixLanguage): Promise<PreparedLanguage> {
  if (language.extensionId !== undefined) {
    const extension = vscode.extensions.getExtension(language.extensionId);
    if (extension === undefined) {
      return { skip: `${language.extensionId} is not installed in the test host` };
    }
    try {
      // Bounded on purpose. An extension that never finishes activating (an
      // interpreter prompt nobody answers, a runtime it wants to download) must
      // become a *skip with a reason*, not a mocha hook timeout that fails the
      // whole language and reads like a bug in this repo.
      await withTimeout(
        async () => extension.activate(),
        ACTIVATION_TIMEOUT_MS,
        `${language.extensionId}.activate`,
      );
    } catch (error) {
      return { skip: `${language.extensionId} did not activate: ${String(error)}` };
    }
  } else if (language.blocked !== undefined) {
    return { skip: language.blocked };
  }

  const notReady = await awaitServer(language);
  if (notReady !== undefined) {
    return { skip: language.blocked === undefined ? notReady : `${language.blocked}; ${notReady}` };
  }

  await awaitHierarchy(language);

  const source = new VscodeSymbolSource();
  const model = await source.harvestScope(
    { kind: 'folder', uri: scopeUri(language).toString() },
    { include: language.include },
  );
  describeModel(language, model);

  if (process.env.LSP_UML_MATRIX_DUMP === '1') {
    for (const target of new Set(model.entities.map((entity) => entity.location.uri))) {
      await dumpRawSymbols(language, vscode.Uri.parse(target));
    }
  }

  writeCaptureDump(language, model);

  const capabilities = await probeHierarchy(language, model);
  return { model, capabilities };
}

function edgeKey(from: string, to: string, kind: string): string {
  return `${from} --${kind}--> ${to}`;
}

/**
 * Which rows run, and how hard they land — both decided in `matrixLanguages.ts`
 * so that the *runner* (a plain Node process, which installs extensions before
 * the host even starts) and this suite can never disagree about them.
 *
 * `LSP_UML_MATRIX_LANG=go` is one row, `LSP_UML_MATRIX_ONLY=java,python` a
 * subset, neither is everything. `LSP_UML_MATRIX_STRICT=1` turns a skip into a
 * failure — what a per-language conformance container wants, because there a
 * skip means the image is broken (decisions/11).
 */
const SELECTED = selectedMatrixLanguages();
const STRICT = matrixStrictMode();

for (const language of SELECTED) {
  describe(`language matrix: ${language.label} (${language.server})`, function () {
    // Readiness plus a folder harvest plus the hierarchy pass, with room to
    // spare — a cold jdtls dominates everything else here.
    this.timeout(language.readinessMs + 300_000);

    let prepared: PreparedLanguage = {};

    before(async function () {
      this.timeout(language.readinessMs + 300_000);
      prepared = await prepare(language);
      if (prepared.skip !== undefined) {
        console.log(`[matrix] SKIP ${language.label}: ${prepared.skip}`);
        if (STRICT) {
          // Thrown from `before`, so every assertion in the suite is reported as
          // failing rather than pending — the point of strict mode is that a
          // conformance image which cannot answer for its own language is a
          // build failure, not a shrug.
          throw new Error(
            `[matrix] STRICT ${language.label}: ${prepared.skip} — this image is expected to ` +
              'provide that toolchain and extension (decisions/11-containerized-conformance.md)',
          );
        }
      }
    });

    beforeEach(function () {
      if (prepared.skip !== undefined) {
        this.skip();
      }
    });

    it('harvests exactly the entities the corpus contract declares', () => {
      const model = prepared.model;
      assert.ok(model);
      const names = [...new Set(model.entities.map((entity) => entity.name))].sort();
      assert.deepEqual(names, [...language.expectedEntities].sort());
    });

    it('classifies every entity with the kind this language maps onto', () => {
      const model = prepared.model;
      assert.ok(model);
      for (const entity of model.entities) {
        const expected = language.expectedKinds[entity.name];
        assert.ok(expected, `${entity.name} has no expected kind in matrixLanguages.ts`);
        assert.equal(entity.kind, expected, `${entity.name} came back as ${entity.kind}`);
      }
    });

    it('draws exactly the hierarchy edges this server can see', () => {
      const model = prepared.model;
      assert.ok(model);
      const byName = new Map(model.entities.map((entity) => [entity.id, entity.name]));
      const found = model.relationships
        .map((relationship) =>
          edgeKey(
            byName.get(relationship.from) ?? relationship.from,
            byName.get(relationship.to) ?? relationship.to,
            relationship.kind,
          ),
        )
        .sort();
      const expected = language.expectedEdges
        .map((edge) => edgeKey(edge.from, edge.to, edge.kind))
        .sort();
      assert.deepEqual(found, expected);
    });

    it('never invents an edge from a type to itself', () => {
      const model = prepared.model;
      assert.ok(model);
      for (const relationship of model.relationships) {
        assert.notEqual(relationship.from, relationship.to, 'a self-edge leaked through');
      }
    });

    it('reports completeness honestly: members full, inheritance partial, associations none', () => {
      const model = prepared.model;
      assert.ok(model);
      assert.ok(model.entities.length > 0);
      for (const entity of model.entities) {
        assert.equal(entity.completeness.members, 'full', entity.qualifiedName);
        assert.equal(entity.completeness.inheritance, 'partial', entity.qualifiedName);
        assert.equal(entity.completeness.associations, 'none', entity.qualifiedName);
      }
    });

    it('locates every entity and member back in the fixture', () => {
      const model = prepared.model;
      assert.ok(model);
      const root = fixtureUri(language).toString();
      for (const entity of model.entities) {
        assert.ok(
          entity.location.uri.startsWith(root),
          `${entity.name} was harvested from outside ${language.folder}: ${entity.location.uri}`,
        );
        for (const member of entity.members) {
          assert.equal(member.location.uri, entity.location.uri, `${entity.name}.${member.name}`);
          assert.ok(
            member.location.range.start.line >= entity.location.range.start.line,
            `${entity.name}.${member.name} sits outside its own type`,
          );
        }
      }
    });

    if (language.memberProbe !== undefined) {
      const probe = language.memberProbe;
      it(`maps the members of ${probe.entity} to the right kinds`, () => {
        const model = prepared.model;
        assert.ok(model);
        const entity = model.entities.find((candidate) => candidate.name === probe.entity);
        assert.ok(entity, `${probe.entity} was not harvested`);
        const byName = new Map(entity.members.map((member) => [member.name, member.kind]));
        for (const [name, kind] of Object.entries(probe.members)) {
          assert.equal(byName.get(name), kind, `${probe.entity}.${name}`);
        }
      });
    }

    if (language.detailProbe !== undefined) {
      const probe = language.detailProbe;
      /*
       * The non-overwrite rule of decisions/15, enforced by *shape*.
       *
       * For a `documentSymbol` row these strings are the server's own dialect —
       * jdtls's `String fromAddress`, Pylance's `Self@MediaItem`,
       * rust-analyzer's `fn(&self) -> String`. The hover cleaner emits
       * `(args): Return` or `: Type` and nothing else, so it cannot produce any
       * of them: if the pass ever started overwriting, this fails immediately.
       *
       * The tempting stronger test — harvest twice, once with `signatures: off`,
       * and diff — is *not* here on purpose. jdtls answers a repeat harvest of
       * the same folder from its syntax-only server and drops field and
       * constructor details entirely (docs/04 correction 12); the diff measures
       * that staging, not this rule. The exact-string pin is deterministic.
       */
      it(`shows ${probe.entity}'s signatures, sourced from the ${probe.source} provider`, () => {
        const model = prepared.model;
        assert.ok(model);
        const entity = model.entities.find((candidate) => candidate.name === probe.entity);
        assert.ok(entity, `${probe.entity} was not harvested`);
        const byName = new Map(entity.members.map((member) => [member.name, member.detail]));
        for (const [name, detail] of Object.entries(probe.details)) {
          assert.equal(byName.get(name), detail, `${probe.entity}.${name}`);
        }
      });

    }

    if (language.implBlockProbe !== undefined) {
      const probe = language.implBlockProbe;
      it(`folds every member of ${probe.entity} onto it, wherever the server put them`, () => {
        const model = prepared.model;
        assert.ok(model);
        const entity = model.entities.find((candidate) => candidate.name === probe.entity);
        assert.ok(entity, `${probe.entity} was not harvested`);
        assert.deepEqual(
          entity.members.map((member) => `${member.kind} ${member.name}`),
          [...probe.members],
        );
      });
    }

    if (language.memberGap !== undefined) {
      const gap = language.memberGap;
      it(`still cannot see ${gap.entity}'s ${gap.absent.join('/')} — ${gap.why}`, () => {
        const model = prepared.model;
        assert.ok(model);
        const entity = model.entities.find((candidate) => candidate.name === gap.entity);
        assert.ok(entity, `${gap.entity} was not harvested`);
        const names = new Set(entity.members.map((member) => member.name));
        for (const absent of gap.absent) {
          // Failing here is good news: the gap closed. Update this row and
          // docs/10-language-matrix.md rather than deleting the test.
          assert.ok(
            !names.has(absent),
            `${gap.entity}.${absent} is now harvested — the documented gap has closed`,
          );
        }
      });
    }

    it('records what the hierarchy providers actually support', () => {
      const capabilities = prepared.capabilities;
      assert.ok(capabilities);
      // Nothing is asserted about the *answer* — this is a reality check whose
      // output feeds docs/10-language-matrix.md and any future decision to
      // implement the type-hierarchy harvest path. Asserting a value here would
      // pin this suite to one server release.
      assert.equal(typeof capabilities.typeHierarchy, 'boolean');
      assert.equal(typeof capabilities.callHierarchy, 'boolean');
    });
  });
}
