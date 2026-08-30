/**
 * What a **real tsserver hover actually looks like**, and whether the cleanup
 * rules still fit it.
 *
 * Card 29's premise is that the hover provider carries the signatures
 * `DocumentSymbol` does not (docs/04-research-lsp-capabilities.md, spike
 * correction 1: tsserver's `detail` is always `""`). That premise is a
 * *measurement*, and hover markdown is the most format-volatile thing in the
 * whole provider surface — docs/04 §3 calls parsing it fragile precisely because
 * every server formats it differently and reformats it between releases.
 *
 * So this suite measures rather than assumes, on every
 * `npm run test:integration`:
 *
 *  1. it prints the raw hover markdown for one member of each kind, so a shape
 *     change is visible in the log even when the assertions still pass;
 *  2. it pins the shape it found — the fenced block, the `(method)` /
 *     `(property)` / `(enum member)` labels, the `Owner.` qualifier — which are
 *     exactly the things `src/harvest/hoverSignature.ts` strips;
 *  3. it runs the real cleanup over the real payload and asserts the string the
 *     diagram will show.
 *
 * When tsserver changes its hover format this fails *here*, next to the
 * fixtures in `src/harvest/hoverSignature.test.ts` that were copied from it —
 * rather than silently degrading every TypeScript diagram.
 *
 * The zero-parser rule is untouched by any of this: the output is display text
 * for `UmlMember.detail` and nothing structural reads it
 * (decisions/15-hover-display-signatures.md).
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

// Deep imports on purpose (card 31): `src/harvest/index.ts` is the adapter
// barrel, and the hover cleaner is an internal this suite is a unit test of.
import { cleanHoverSignature, hoverMarkdown } from '../../harvest/hoverSignature';
import type { PlainHover } from '../../harvest/hoverSignature';
import type { MemberKind } from '../../ir';
import { PROVIDER_COMMANDS, executeProvider, executeProviderList } from '../../harvest/providerCommands';

function workspaceUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
  return vscode.Uri.joinPath(folder.uri, ...segments);
}

/** The member's declaration, found by name in the document's own symbol tree. */
async function memberSymbol(
  uri: vscode.Uri,
  typeName: string,
  memberName: string,
): Promise<vscode.DocumentSymbol> {
  await vscode.workspace.openTextDocument(uri);
  const symbols = await executeProviderList<vscode.DocumentSymbol>(
    PROVIDER_COMMANDS.documentSymbols,
    [uri],
    { attempts: 6, initialDelayMs: 300, maxDelayMs: 2_000, timeoutMs: 20_000 },
  );
  const type = symbols.value.find((symbol) => symbol.name === typeName);
  assert.ok(type, `${typeName} not reported in ${uri.path}`);
  const member = type.children.find((child) => child.name === memberName);
  assert.ok(member, `${typeName}.${memberName} not reported; got ${type.children.map((c) => c.name)}`);
  return member;
}

/** The hover markdown at a member's identifier — the position the harvest uses. */
async function hoverAt(uri: vscode.Uri, symbol: vscode.DocumentSymbol): Promise<string> {
  const hovers =
    (await executeProvider<PlainHover[]>(
      PROVIDER_COMMANDS.hover,
      uri,
      symbol.selectionRange.start,
    )) ?? [];
  return hoverMarkdown(hovers);
}

interface Probe {
  readonly label: string;
  readonly file: readonly string[];
  readonly type: string;
  readonly member: string;
  readonly kind: MemberKind;
  /** The fenced code line tsserver was observed to produce, verbatim. */
  readonly expectedCodeLine: string;
  /** What `cleanHoverSignature` must make of it. */
  readonly expectedDetail: string;
}

/**
 * One probe per `MemberKind` the mapper can produce, so no kind is enriched on
 * faith. `field` and `property` share a probe target *shape* deliberately:
 * tsserver labels a private field `(property)` too, which is a finding, not an
 * oversight (docs/04 §Card 29).
 */
const PROBES: readonly Probe[] = [
  {
    label: 'method',
    file: ['src', 'services', 'lendingService.ts'],
    type: 'LendingService',
    member: 'checkout',
    kind: 'method',
    expectedCodeLine:
      '(method) LendingService.checkout(member: Member, itemId: string, today: Date): Loan | undefined',
    expectedDetail: '(member: Member, itemId: string, today: Date): Loan | undefined',
  },
  {
    label: 'property',
    file: ['src', 'domain', 'loan.ts'],
    type: 'Loan',
    member: 'item',
    kind: 'property',
    expectedCodeLine: '(property) Loan.item: MediaItem',
    expectedDetail: ': MediaItem',
  },
  {
    label: 'private field',
    file: ['src', 'domain', 'member.ts'],
    type: 'Member',
    member: 'loans',
    kind: 'field',
    expectedCodeLine: '(property) Member.loans: Loan[]',
    expectedDetail: ': Loan[]',
  },
  {
    label: 'constructor',
    file: ['src', 'domain', 'media.ts'],
    type: 'MediaItem',
    member: 'constructor',
    kind: 'constructor',
    expectedCodeLine:
      'constructor MediaItem(id: string, title: string, year: number): MediaItem',
    expectedDetail: '(id: string, title: string, year: number): MediaItem',
  },
  {
    label: 'enum member',
    file: ['src', 'domain', 'loan.ts'],
    type: 'LoanStatus',
    member: 'Active',
    kind: 'enumMember',
    expectedCodeLine: '(enum member) LoanStatus.Active = "active"',
    expectedDetail: '= "active"',
  },
  {
    label: 'method on a generic type',
    file: ['src', 'services', 'repository.ts'],
    type: 'Repository',
    member: 'get',
    kind: 'method',
    expectedCodeLine: '(method) Repository<T>.get(id: string): T | undefined',
    expectedDetail: '(id: string): T | undefined',
  },
];

describe('tsserver hover shapes, measured', function () {
  this.timeout(180_000);

  for (const probe of PROBES) {
    it(`carries a full signature for a ${probe.label}, in a fenced code block`, async () => {
      const uri = workspaceUri(...probe.file);
      const symbol = await memberSymbol(uri, probe.type, probe.member);
      const markdown = await hoverAt(uri, symbol);

      // Printed on every run: an assertion that still passes tells you nothing
      // about the parts of the payload it does not cover.
      console.log(`[hover] ${probe.type}.${probe.member} raw: ${JSON.stringify(markdown)}`);

      assert.ok(
        markdown.includes('```'),
        `no fenced code block in the hover for ${probe.type}.${probe.member}`,
      );
      assert.ok(
        markdown.includes(probe.expectedCodeLine),
        `hover shape changed for ${probe.type}.${probe.member}.\n` +
          `expected the code line: ${probe.expectedCodeLine}\n` +
          `got: ${JSON.stringify(markdown)}\n` +
          'Update src/harvest/hoverSignature.ts, its fixtures, and docs/04 together.',
      );
    });

    it(`cleans a ${probe.label} hover down to ${probe.expectedDetail}`, async () => {
      const uri = workspaceUri(...probe.file);
      const symbol = await memberSymbol(uri, probe.type, probe.member);
      const markdown = await hoverAt(uri, symbol);

      assert.equal(
        cleanHoverSignature({ hover: markdown, name: probe.member, kind: probe.kind }),
        probe.expectedDetail,
      );
    });
  }

  it('still reports an empty DocumentSymbol.detail — the hover is the only source', async () => {
    // The premise of the whole card. If tsserver ever starts filling `detail`,
    // the hover pass must stop firing for TypeScript (it never overwrites), and
    // docs/04 spike correction 1 needs rewriting.
    const uri = workspaceUri('src', 'services', 'lendingService.ts');
    const symbol = await memberSymbol(uri, 'LendingService', 'checkout');
    assert.equal(symbol.detail, '', `tsserver now fills detail: ${JSON.stringify(symbol.detail)}`);
  });

  it('declines to describe a member the hover says nothing useful about', async () => {
    // A position inside a method *body* is not a declaration. The cleanup must
    // not present whatever the server says there as this member's signature.
    const uri = workspaceUri('src', 'services', 'lendingService.ts');
    const markdown = hoverMarkdown(
      (await executeProvider<PlainHover[]>(
        PROVIDER_COMMANDS.hover,
        uri,
        new vscode.Position(0, 0),
      )) ?? [],
    );
    assert.equal(
      cleanHoverSignature({ hover: markdown, name: 'checkout', kind: 'method' }),
      undefined,
      `a hover at the import line was accepted as checkout's signature: ${JSON.stringify(markdown)}`,
    );
  });
});
