/**
 * What a live tsserver actually answers about **who uses a symbol** — the
 * measurement card 34's boundary pass is built on
 * (decisions/17-derived-use-case-view.md).
 *
 * A sibling of `./hover.test.ts`, and there for the same reason. The use-case
 * view claims "these are the callables this folder offers to the rest of the
 * codebase, and these are the modules that use them". Two providers could
 * plausibly answer that, they answer differently, and choosing between them by
 * reading their documentation would be guessing:
 *
 *  - `vscode.executeReferenceProvider` — one round trip per symbol, answers with
 *    every *mention*: call sites, imports, re-exports, type annotations, the
 *    declaration itself.
 *  - `vscode.prepareCallHierarchy` + `vscode.provideIncomingCalls` — two round
 *    trips per symbol, answers with the *callers*, each one a named callable
 *    with its own file and a list of call-site ranges.
 *
 * This suite asks both, about the same corpus symbols, and prints what came
 * back. It asserts only the properties decision 17 leans on, so a server change
 * that moves the ground is reported as "the shape moved" rather than as a
 * use-case diagram that quietly loses half its actors.
 *
 * It imports `providerCommands.ts` directly, which the boundary rules otherwise
 * forbid outside `src/harvest/**` — see the allow-list in eslint.config.mjs. A
 * probe of a live server has to reach the live server, and it does so through
 * the sanctioned single choke point rather than around it.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { PlainDocumentSymbol } from '../../harvest/mapSymbols';
import { PROVIDER_COMMANDS, executeProviderList } from '../../harvest/providerCommands';

const WARMUP = { attempts: 5, initialDelayMs: 300, maxDelayMs: 2_000, timeoutMs: 20_000 };
const ONE_SHOT = { attempts: 1, timeoutMs: 15_000 };

function workspaceUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
  return segments.length === 0 ? folder.uri : vscode.Uri.joinPath(folder.uri, ...segments);
}

/** The directory a URI's file sits in — the grouping decision 17 calls a module. */
function moduleOf(uri: string): string {
  const at = uri.lastIndexOf('/');
  return at < 0 ? uri : uri.slice(0, at);
}

interface Probe {
  readonly label: string;
  readonly file: readonly string[];
  /** Dotted path to the symbol, e.g. `Member.addLoan`. */
  readonly path: readonly string[];
}

/**
 * One member of every shape the corpus domain offers, plus the two type
 * declarations. Chosen because each is a different question:
 *
 * - `Member.addLoan` — a plain method called from `services/lendingService.ts`.
 * - `MediaItem.describe` — a method called through an *abstract base* reference.
 * - `MediaItem.loanPeriodDays` — abstract, so the call site dispatches virtually.
 * - `Notifier.notify` — an **interface** method; the call site names the
 *   interface and the implementation lives elsewhere again.
 * - `Loan.isOverdue` — declared, and called by nobody in the corpus. The
 *   negative control: a use-case view must not invent an actor for it.
 * - `Loan` / `Member` — type declarations, reached by `new Loan(...)`.
 */
const PROBES: readonly Probe[] = [
  { label: 'Member.addLoan', file: ['src', 'domain', 'member.ts'], path: ['Member', 'addLoan'] },
  { label: 'Member.activeLoans', file: ['src', 'domain', 'member.ts'], path: ['Member', 'activeLoans'] },
  { label: 'MediaItem.describe', file: ['src', 'domain', 'media.ts'], path: ['MediaItem', 'describe'] },
  {
    label: 'MediaItem.loanPeriodDays',
    file: ['src', 'domain', 'media.ts'],
    path: ['MediaItem', 'loanPeriodDays'],
  },
  { label: 'Notifier.notify', file: ['src', 'domain', 'notifier.ts'], path: ['Notifier', 'notify'] },
  { label: 'Loan.isOverdue', file: ['src', 'domain', 'loan.ts'], path: ['Loan', 'isOverdue'] },
  { label: 'Loan (type)', file: ['src', 'domain', 'loan.ts'], path: ['Loan'] },
  { label: 'Member (type)', file: ['src', 'domain', 'member.ts'], path: ['Member'] },
];

function findSymbol(
  symbols: readonly PlainDocumentSymbol[],
  path: readonly string[],
): PlainDocumentSymbol | undefined {
  const [head, ...rest] = path;
  const found = symbols.find((symbol) => symbol.name === head);
  if (found === undefined) {
    return undefined;
  }
  return rest.length === 0 ? found : findSymbol(found.children ?? [], rest);
}

interface Measured {
  readonly label: string;
  readonly references: readonly vscode.Location[];
  readonly incoming: readonly vscode.CallHierarchyIncomingCall[];
  readonly referenceMs: number;
  readonly incomingMs: number;
  readonly prepared: boolean;
}

describe('reference and incoming-call shapes (card 34 measurement)', function () {
  this.timeout(240_000);

  const measured: Measured[] = [];
  const scope = workspaceUri('src', 'domain').toString();

  before(async () => {
    for (const probe of PROBES) {
      const uri = workspaceUri(...probe.file);
      await vscode.workspace.openTextDocument(uri);
      const symbols = await executeProviderList<PlainDocumentSymbol>(
        PROVIDER_COMMANDS.documentSymbols,
        [uri],
        WARMUP,
      );
      const symbol = findSymbol(symbols.value, probe.path);
      assert.ok(symbol, `${probe.label} not found in ${uri.path}`);
      const at = new vscode.Position(
        symbol.selectionRange.start.line,
        symbol.selectionRange.start.character,
      );

      const referenceStart = Date.now();
      const references = await executeProviderList<vscode.Location>(
        PROVIDER_COMMANDS.references,
        [uri, at],
        ONE_SHOT,
      );
      const referenceMs = Date.now() - referenceStart;

      const incomingStart = Date.now();
      const prepared = await executeProviderList<vscode.CallHierarchyItem>(
        PROVIDER_COMMANDS.prepareCallHierarchy,
        [uri, at],
        ONE_SHOT,
      );
      const root = prepared.value[0];
      const incoming =
        root === undefined
          ? { value: [] as readonly vscode.CallHierarchyIncomingCall[] }
          : await executeProviderList<vscode.CallHierarchyIncomingCall>(
              PROVIDER_COMMANDS.incomingCalls,
              [root],
              ONE_SHOT,
            );
      const incomingMs = Date.now() - incomingStart;

      measured.push({
        label: probe.label,
        references: references.value,
        incoming: incoming.value,
        referenceMs,
        incomingMs,
        prepared: root !== undefined,
      });
    }
  });

  it('prints what each provider answered, inside and outside the scope', () => {
    const outside = (uri: vscode.Uri): boolean => !uri.toString().startsWith(`${scope}/`);
    for (const row of measured) {
      const referenceModules = [
        ...new Set(row.references.filter((r) => outside(r.uri)).map((r) => moduleOf(r.uri.toString()))),
      ];
      const incomingModules = [
        ...new Set(
          row.incoming.filter((c) => outside(c.from.uri)).map((c) => moduleOf(c.from.uri.toString())),
        ),
      ];
      console.log(
        `[boundary] ${row.label}\n` +
          `    references: ${row.references.length} total, ` +
          `${row.references.filter((r) => outside(r.uri)).length} outside, ${row.referenceMs}ms\n` +
          `      outside modules: ${referenceModules.map((m) => m.split('/').slice(-2).join('/')).join(', ') || '(none)'}\n` +
          `      outside hits:    ${row.references
            .filter((r) => outside(r.uri))
            .map((r) => `${r.uri.path.split('/').slice(-2).join('/')}:${r.range.start.line}`)
            .join(', ') || '(none)'}\n` +
          `    incoming:   prepared=${row.prepared}, ${row.incoming.length} callers, ` +
          `${row.incoming.filter((c) => outside(c.from.uri)).length} outside, ${row.incomingMs}ms\n` +
          `      outside modules: ${incomingModules.map((m) => m.split('/').slice(-2).join('/')).join(', ') || '(none)'}\n` +
          `      outside callers: ${row.incoming
            .filter((c) => outside(c.from.uri))
            .map((c) => `${c.from.name}@${c.from.uri.path.split('/').slice(-2).join('/')} x${c.fromRanges.length}`)
            .join(', ') || '(none)'}`,
      );
    }
  });

  it('answers incoming calls for every domain callable, including the interface method', () => {
    for (const label of ['Member.addLoan', 'MediaItem.describe', 'Notifier.notify']) {
      const row = measured.find((candidate) => candidate.label === label);
      assert.ok(row, `${label} was not measured`);
      assert.equal(row.prepared, true, `prepareCallHierarchy answered nothing for ${label}`);
      const outside = row.incoming.filter((call) => !call.from.uri.toString().startsWith(`${scope}/`));
      assert.ok(
        outside.length > 0,
        `${label} is called from services/ but incoming calls reported no outside caller`,
      );
      assert.ok(
        outside.every((call) => call.from.uri.path.includes('/services/')),
        `${label}'s outside callers should all be in services/`,
      );
    }
  });

  it('names the calling function, not just a file, which is what an actor needs', () => {
    const row = measured.find((candidate) => candidate.label === 'Member.addLoan');
    assert.ok(row);
    const callers = row.incoming.map((call) => call.from.name);
    assert.ok(
      callers.includes('checkout'),
      `expected LendingService.checkout among callers, got: ${callers.join(', ')}`,
    );
    // Each caller carries the ranges it calls from — the callSiteCount the
    // emitter puts on an actor→use-case edge.
    assert.ok(row.incoming.every((call) => call.fromRanges.length > 0));
  });

  it('reports no outside caller for a callable nothing uses', () => {
    const row = measured.find((candidate) => candidate.label === 'Loan.isOverdue');
    assert.ok(row);
    const outside = row.incoming.filter((call) => !call.from.uri.toString().startsWith(`${scope}/`));
    assert.equal(
      outside.length,
      0,
      `Loan.isOverdue is called by nobody in the corpus; got ${outside.map((c) => c.from.name).join(', ')}`,
    );
  });

  it('shows why references alone would over-report: imports and type positions count', () => {
    const row = measured.find((candidate) => candidate.label === 'Notifier.notify');
    assert.ok(row);
    const outsideReferences = row.references.filter(
      (reference) => !reference.uri.toString().startsWith(`${scope}/`),
    ).length;
    const outsideCalls = row.incoming.filter(
      (call) => !call.from.uri.toString().startsWith(`${scope}/`),
    ).length;
    console.log(
      `[boundary] Notifier.notify — references outside: ${outsideReferences}, incoming outside: ${outsideCalls}`,
    );
    // Not an equality assertion: the point is that the two providers answer
    // different questions, and decision 17 records which one the view is about.
    assert.ok(outsideReferences > 0 || outsideCalls > 0);
  });
});
