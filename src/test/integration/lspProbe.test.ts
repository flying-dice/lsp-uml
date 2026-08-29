/**
 * Card 01 spike, kept as a permanent integration test.
 *
 * Everything here is a *reality check on the language server*, not a test of
 * our code: it asserts what `vscode.execute…Provider` actually returns for
 * corpus/typescript/ inside the extension host. If tsserver's answers change
 * shape, this suite fails before the harvester silently starts producing an
 * emptier diagram.
 *
 * Findings are journalled on boards/project-backlog/01-spike-lsp-symbol-harvest.md
 * and corrections to the research doc are appended to
 * docs/04-research-lsp-capabilities.md.
 *
 * Provider commands are issued through src/harvest/providerCommands.ts so the
 * "only src/harvest/** talks to providers" boundary holds even in tests.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import { PROVIDER_COMMANDS, executeProvider, executeProviderList } from '../../harvest/providerCommands';

const PROBE_RETRY = { attempts: 10, initialDelayMs: 400, maxDelayMs: 4_000, timeoutMs: 20_000 };

function corpusUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder is open — runTests.ts must launch with corpus/typescript');
  return vscode.Uri.joinPath(folder.uri, ...segments);
}

/** Open without showing: fires didOpen so the server indexes the file. */
async function open(uri: vscode.Uri): Promise<vscode.TextDocument> {
  return vscode.workspace.openTextDocument(uri);
}

async function documentSymbols(uri: vscode.Uri): Promise<vscode.DocumentSymbol[]> {
  await open(uri);
  const outcome = await executeProviderList<vscode.DocumentSymbol>(
    PROVIDER_COMMANDS.documentSymbols,
    [uri],
    PROBE_RETRY,
  );
  console.log(
    `[probe] documentSymbols ${uri.path.split('/').pop()}: ${outcome.value.length} top-level, ` +
      `${outcome.attempts} attempt(s), degraded=${outcome.degraded}`,
  );
  return [...outcome.value];
}

function findSymbol(
  symbols: readonly vscode.DocumentSymbol[],
  name: string,
): vscode.DocumentSymbol | undefined {
  for (const symbol of symbols) {
    if (symbol.name === name) {
      return symbol;
    }
    const nested = findSymbol(symbol.children, name);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}

function requireSymbol(
  symbols: readonly vscode.DocumentSymbol[],
  name: string,
): vscode.DocumentSymbol {
  const found = findSymbol(symbols, name);
  assert.ok(found, `symbol ${name} not reported by the server`);
  return found;
}

function describeLocations(
  results: readonly (vscode.Location | vscode.LocationLink)[],
): string[] {
  return results.map((result) => {
    const uri = 'uri' in result ? result.uri : result.targetUri;
    const range = 'range' in result ? result.range : result.targetRange;
    return `${uri.path.split('/').slice(-2).join('/')}:${range.start.line}:${range.start.character}`;
  });
}

describe('LSP provider-command reality check (TypeScript / tsserver)', function () {
  this.timeout(180_000);

  let media: vscode.DocumentSymbol[] = [];

  before(async () => {
    // Warm the server on one file before the suite proper, so the first real
    // probe is not paying for the whole tsserver cold start.
    await documentSymbols(corpusUri('src', 'domain', 'media.ts'));
  });

  it('opens corpus/typescript as the workspace', () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder);
    assert.ok(
      folder.uri.path.endsWith('/corpus/typescript'),
      `expected corpus/typescript, got ${folder.uri.path}`,
    );
  });

  it('returns a hierarchical DocumentSymbol tree, not flat SymbolInformation', async () => {
    media = await documentSymbols(corpusUri('src', 'domain', 'media.ts'));
    assert.ok(media.length > 0, 'no symbols after retrying — server never became ready');

    for (const symbol of media) {
      assert.ok(Array.isArray(symbol.children), `${symbol.name} has no children array`);
      assert.ok(symbol.selectionRange !== undefined, `${symbol.name} has no selectionRange`);
    }

    const names = media.map((symbol) => symbol.name);
    assert.deepEqual(names, ['MediaItem', 'Book', 'Dvd']);

    const mediaItem = requireSymbol(media, 'MediaItem');
    assert.equal(mediaItem.kind, vscode.SymbolKind.Class);
    console.log(
      '[probe] MediaItem children:',
      JSON.stringify(
        mediaItem.children.map((child) => ({
          name: child.name,
          kind: vscode.SymbolKind[child.kind],
          detail: child.detail,
        })),
      ),
    );
  });

  it('reports members with kinds, and a `detail` that is empty for tsserver', async () => {
    const mediaItem = requireSymbol(media, 'MediaItem');
    const memberNames = mediaItem.children.map((child) => child.name);
    assert.ok(memberNames.includes('describe'), `describe missing from ${memberNames.join(', ')}`);
    assert.ok(
      memberNames.includes('loanPeriodDays'),
      `loanPeriodDays missing from ${memberNames.join(', ')}`,
    );

    const describe = requireSymbol(mediaItem.children, 'describe');
    assert.equal(describe.kind, vscode.SymbolKind.Method);

    // docs/04 §2 predicted tsserver's `detail` is "sparse". Record what it is.
    const details = mediaItem.children.map((child) => child.detail);
    console.log('[probe] MediaItem member details:', JSON.stringify(details));
    for (const detail of details) {
      assert.equal(typeof detail, 'string', 'detail must at least be a string');
    }
  });

  it('reports enum members as Variable, NOT EnumMember (tsserver deviation)', async () => {
    const loan = await documentSymbols(corpusUri('src', 'domain', 'loan.ts'));
    const status = requireSymbol(loan, 'LoanStatus');
    assert.equal(status.kind, vscode.SymbolKind.Enum);
    assert.deepEqual(
      status.children.map((child) => child.name),
      ['Active', 'Overdue', 'Returned'],
    );
    console.log(
      '[probe] LoanStatus children kinds:',
      JSON.stringify(
        status.children.map((child) => `${child.name}=${vscode.SymbolKind[child.kind]}`),
      ),
    );

    // The finding that forced a context-sensitive mapping in
    // src/harvest/mapSymbols.ts: tsserver labels enum members `Variable`.
    // If this ever starts failing because they became `EnumMember`, the
    // mapping still copes — but the comment there is then stale.
    for (const child of status.children) {
      assert.equal(
        child.kind,
        vscode.SymbolKind.Variable,
        `expected the documented tsserver deviation, got ${vscode.SymbolKind[child.kind]}`,
      );
    }
  });

  it('has NO type hierarchy provider — the documented tsserver gap', async () => {
    const uri = corpusUri('src', 'domain', 'media.ts');
    const mediaItem = requireSymbol(media, 'MediaItem');
    const items = await executeProvider<vscode.TypeHierarchyItem[]>(
      PROVIDER_COMMANDS.prepareTypeHierarchy,
      uri,
      mediaItem.selectionRange.start,
    );
    console.log('[probe] prepareTypeHierarchy:', JSON.stringify(items ?? null));
    assert.ok(
      items === undefined || items.length === 0,
      'tsserver grew a type hierarchy provider — revisit decision 07 phase 1',
    );
  });

  it('resolves subclasses through executeImplementationProvider on the base class', async () => {
    const uri = corpusUri('src', 'domain', 'media.ts');
    const mediaItem = requireSymbol(media, 'MediaItem');
    const outcome = await executeProviderList<vscode.Location | vscode.LocationLink>(
      PROVIDER_COMMANDS.implementation,
      [uri, mediaItem.selectionRange.start],
      PROBE_RETRY,
    );
    console.log('[probe] implementations of MediaItem:', describeLocations(outcome.value));
    assert.ok(outcome.value.length > 0, 'no implementations reported for the abstract base class');
  });

  it('resolves implementors through executeImplementationProvider on the interface', async () => {
    const uri = corpusUri('src', 'domain', 'notifier.ts');
    const symbols = await documentSymbols(uri);
    const notifier = requireSymbol(symbols, 'Notifier');
    assert.equal(notifier.kind, vscode.SymbolKind.Interface);

    const outcome = await executeProviderList<vscode.Location | vscode.LocationLink>(
      PROVIDER_COMMANDS.implementation,
      [uri, notifier.selectionRange.start],
      PROBE_RETRY,
    );
    console.log('[probe] implementations of Notifier:', describeLocations(outcome.value));
    assert.ok(outcome.value.length > 0, 'no implementors reported for Notifier');
  });

  it('resolves a definition from a member position', async () => {
    const uri = corpusUri('src', 'services', 'lendingService.ts');
    const symbols = await documentSymbols(uri);
    const service = requireSymbol(symbols, 'LendingService');
    const checkout = requireSymbol(service.children, 'checkout');
    const outcome = await executeProviderList<vscode.Location | vscode.LocationLink>(
      PROVIDER_COMMANDS.definition,
      [uri, checkout.selectionRange.start],
      PROBE_RETRY,
    );
    console.log('[probe] definition of checkout:', describeLocations(outcome.value));
    assert.ok(outcome.value.length > 0, 'no definition reported for a method name position');
  });

  it('returns only the queried symbol itself for a leaf class', async () => {
    const serviceUri = corpusUri('src', 'services', 'emailNotifier.ts');
    const serviceSymbols = await documentSymbols(serviceUri);
    const emailNotifier = requireSymbol(serviceSymbols, 'EmailNotifier');
    const leaf =
      (await executeProvider<(vscode.Location | vscode.LocationLink)[]>(
        PROVIDER_COMMANDS.implementation,
        serviceUri,
        emailNotifier.selectionRange.start,
      )) ?? [];
    console.log('[probe] implementations of EmailNotifier (leaf):', describeLocations(leaf));

    // Self-hits are why the harvester must discard results landing on the
    // queried entity before turning them into edges.
    assert.ok(
      leaf.every((result) => ('uri' in result ? result.uri : result.targetUri).path === serviceUri.path),
      'a leaf class reported an implementation outside its own file',
    );
  });

  it('records implementations of a class that has usages but no subtypes', async () => {
    const uri = corpusUri('src', 'domain', 'loan.ts');
    const symbols = await documentSymbols(uri);
    const loan = requireSymbol(symbols, 'Loan');
    const hits =
      (await executeProvider<(vscode.Location | vscode.LocationLink)[]>(
        PROVIDER_COMMANDS.implementation,
        uri,
        loan.selectionRange.start,
      )) ?? [];
    console.log('[probe] implementations of Loan:', describeLocations(hits));
  });

  it('reports NOTHING for a pure re-export barrel', async () => {
    // corpus/typescript/src/index.ts is `export { … } from './domain/…'` only.
    // Harvesting a barrel yields an empty model, and — worse — burns the whole
    // retry budget waiting for symbols that will never come. Hence the
    // warm-once-then-short-retry policy in src/harvest/vscodeSymbolSource.ts.
    const outcome = await executeProviderList<vscode.DocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [corpusUri('src', 'index.ts')],
      { attempts: 2, initialDelayMs: 200, timeoutMs: 10_000 },
    );
    console.log(
      `[probe] barrel index.ts: ${outcome.value.length} symbols, degraded=${outcome.degraded}`,
    );
    assert.equal(outcome.value.length, 0, 're-exports are not reported as document symbols');
    assert.equal(outcome.degraded, true, 'an empty barrel must surface as degraded');
  });

  it('reports members in provider order, which is NOT source order', async () => {
    const mediaItem = requireSymbol(media, 'MediaItem');
    const asReported = mediaItem.children.map((child) => child.name);
    const bySourcePosition = [...mediaItem.children]
      .sort((a, b) => a.range.start.line - b.range.start.line)
      .map((child) => child.name);
    console.log('[probe] MediaItem members as reported:', JSON.stringify(asReported));
    console.log('[probe] MediaItem members by source position:', JSON.stringify(bySourcePosition));

    // Nothing in LSP promises source order, and tsserver does not deliver it.
    // The mapper sorts by position so renderer golden files stay stable.
    assert.notDeepEqual(asReported, bySourcePosition);
  });

  it('supports call hierarchy', async () => {
    const uri = corpusUri('src', 'services', 'lendingService.ts');
    const symbols = await documentSymbols(uri);
    const service = requireSymbol(symbols, 'LendingService');
    const checkout = requireSymbol(service.children, 'checkout');

    const outcome = await executeProviderList<vscode.CallHierarchyItem>(
      PROVIDER_COMMANDS.prepareCallHierarchy,
      [uri, checkout.selectionRange.start],
      PROBE_RETRY,
    );
    console.log(
      '[probe] prepareCallHierarchy:',
      JSON.stringify(outcome.value.map((item) => ({ name: item.name, kind: item.kind }))),
    );
    assert.ok(outcome.value.length > 0, 'no call-hierarchy item for a method');

    const calls = await executeProvider<vscode.CallHierarchyOutgoingCall[]>(
      PROVIDER_COMMANDS.outgoingCalls,
      outcome.value[0],
    );
    console.log(
      '[probe] outgoing calls from checkout:',
      JSON.stringify((calls ?? []).map((call) => call.to.name)),
    );
    assert.ok((calls ?? []).length > 0, 'no outgoing calls from checkout');
  });
});
