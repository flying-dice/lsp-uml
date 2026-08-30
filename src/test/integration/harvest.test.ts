/**
 * End-to-end harvest of corpus/typescript/src through a real tsserver.
 *
 * Card 04's proof. Every assertion here is about the `UmlModel` that
 * `VscodeSymbolSource` actually produces from a live language server — no
 * fabricated symbols, no stubbed providers. Where phase-1 harvesting genuinely
 * cannot see something (see the "honest gaps" suite at the bottom), the test
 * asserts the gap rather than pretending it away.
 */

import * as assert from 'node:assert/strict';

import * as vscode from 'vscode';

import type { UmlEntity, UmlModel } from '../../ir';
import { makeEntityId } from '../../ir';
import { VscodeSymbolSource } from '../../harvest';

function workspaceUri(...segments: string[]): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(folder, 'no workspace folder open — runTests.ts must launch with corpus/typescript');
  return segments.length === 0 ? folder.uri : vscode.Uri.joinPath(folder.uri, ...segments);
}

function entity(model: UmlModel, uri: vscode.Uri, qualifiedName: string): UmlEntity {
  const id = makeEntityId(uri.toString(), qualifiedName);
  const found = model.entities.find((candidate) => candidate.id === id);
  assert.ok(
    found,
    `${qualifiedName} not harvested. Present: ${model.entities.map((e) => e.qualifiedName).join(', ')}`,
  );
  return found;
}

function hasEdge(model: UmlModel, from: string, to: string, kind: string): boolean {
  return model.relationships.some(
    (relationship) =>
      relationship.kind === kind &&
      relationship.from.endsWith(`#${from}`) &&
      relationship.to.endsWith(`#${to}`),
  );
}

describe('harvesting corpus/typescript through a live language server', function () {
  this.timeout(180_000);

  let model: UmlModel;

  before(async () => {
    const source = new VscodeSymbolSource();
    model = await source.harvestScope({ kind: 'folder', uri: workspaceUri('src').toString() });
    console.log(
      `[harvest] ${model.entities.length} entities, ${model.relationships.length} relationships`,
    );
    console.log(
      '[harvest] entities:',
      JSON.stringify(model.entities.map((e) => `${e.kind} ${e.qualifiedName}`)),
    );
    console.log(
      '[harvest] relationships:',
      JSON.stringify(
        model.relationships.map(
          (r) => `${r.from.split('#')[1]} --${r.kind}--> ${r.to.split('#')[1]}`,
        ),
      ),
    );
    console.log('[harvest] notes:', JSON.stringify(model.meta.notes ?? []));
  });

  it('harvests every type in the corpus', () => {
    const names = model.entities.map((e) => e.qualifiedName).sort();
    assert.deepEqual(names, [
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
    ]);
  });

  it('classifies classes, the interface and the enum correctly', () => {
    const media = workspaceUri('src', 'domain', 'media.ts');
    assert.equal(entity(model, media, 'MediaItem').kind, 'class');
    assert.equal(entity(model, media, 'Book').kind, 'class');
    assert.equal(
      entity(model, workspaceUri('src', 'domain', 'notifier.ts'), 'Notifier').kind,
      'interface',
    );
    assert.equal(
      entity(model, workspaceUri('src', 'domain', 'loan.ts'), 'LoanStatus').kind,
      'enum',
    );
  });

  it('draws inheritance edges for the MediaItem hierarchy', () => {
    assert.ok(hasEdge(model, 'Book', 'MediaItem', 'inheritance'), 'Book ──▷ MediaItem missing');
    assert.ok(hasEdge(model, 'Dvd', 'MediaItem', 'inheritance'), 'Dvd ──▷ MediaItem missing');
    // The provider includes the queried class among its own implementations.
    assert.ok(!hasEdge(model, 'MediaItem', 'MediaItem', 'inheritance'), 'self-edge leaked through');
  });

  it('draws the Notifier implementation edge as implementation, not inheritance', () => {
    assert.ok(
      hasEdge(model, 'EmailNotifier', 'Notifier', 'implementation'),
      'EmailNotifier ..|> Notifier missing',
    );
    assert.ok(!hasEdge(model, 'EmailNotifier', 'Notifier', 'inheritance'));
  });

  it('draws no edges that the corpus does not contain', () => {
    assert.equal(model.relationships.length, 3, 'exactly Book/Dvd ▷ MediaItem and EmailNotifier ..|> Notifier');
  });

  it('carries members with mapped kinds', () => {
    const mediaItem = entity(model, workspaceUri('src', 'domain', 'media.ts'), 'MediaItem');
    const byName = new Map(mediaItem.members.map((member) => [member.name, member.kind]));
    assert.equal(byName.get('constructor'), 'constructor');
    assert.equal(byName.get('describe'), 'method');
    assert.equal(byName.get('loanPeriodDays'), 'method');
    assert.equal(byName.get('title'), 'property');
    assert.ok(mediaItem.members.length >= 6, `only ${mediaItem.members.length} members`);
  });

  it('maps enum members even though tsserver calls them Variable', () => {
    const status = entity(model, workspaceUri('src', 'domain', 'loan.ts'), 'LoanStatus');
    assert.deepEqual(
      status.members.map((member) => `${member.name}:${member.kind}`),
      ['Active:enumMember', 'Overdue:enumMember', 'Returned:enumMember'],
    );
  });

  it('orders members by source position, not by provider order', () => {
    const mediaItem = entity(model, workspaceUri('src', 'domain', 'media.ts'), 'MediaItem');
    const lines = mediaItem.members.map((member) => member.location.range.start.line);
    assert.deepEqual([...lines].sort((a, b) => a - b), lines, `members out of order: ${lines}`);
  });

  it('gives every member a location that points back at the source', () => {
    for (const harvested of model.entities) {
      for (const member of harvested.members) {
        assert.ok(member.location.uri.startsWith('file://'), `bad uri ${member.location.uri}`);
        assert.ok(
          member.location.range.start.line >= harvested.location.range.start.line,
          `${harvested.name}.${member.name} sits outside its own type`,
        );
      }
    }
  });

  it('sets completeness flags honestly: members full, inheritance partial, associations none', () => {
    for (const harvested of model.entities) {
      assert.equal(harvested.completeness.members, 'full', harvested.qualifiedName);
      // 'partial', not 'full': the fallback path only sees a hierarchy edge
      // when the SUPERtype is inside the harvested scope.
      assert.equal(harvested.completeness.inheritance, 'partial', harvested.qualifiedName);
      // Phase 3 has not run — no typed associations exist yet.
      assert.equal(harvested.completeness.associations, 'none', harvested.qualifiedName);
    }
  });

  it('fills every bare member with a hover-derived signature', () => {
    const service = entity(
      model,
      workspaceUri('src', 'services', 'lendingService.ts'),
      'LendingService',
    );
    const byName = new Map(service.members.map((member) => [member.name, member.detail]));

    // The product-owner request, verbatim: parameters *and* the return type.
    assert.equal(
      byName.get('checkout'),
      '(member: Member, itemId: string, today: Date): Loan | undefined',
    );
    assert.equal(byName.get('overdueFine'), '(daysOverdue: number): number');
    assert.equal(byName.get('catalog'), ': Catalog');
    assert.equal(byName.get('constructor'), '(catalog: Catalog, notifier: Notifier): LendingService');

    // The type parameters belong to the owner, not to the member.
    const repository = entity(
      model,
      workspaceUri('src', 'services', 'repository.ts'),
      'Repository',
    );
    const get = repository.members.find((member) => member.name === 'get');
    assert.equal(get?.detail, '(id: string): T | undefined');
  });

  it('gives enum constants their initialisers', () => {
    const status = entity(model, workspaceUri('src', 'domain', 'loan.ts'), 'LoanStatus');
    assert.deepEqual(
      status.members.map((member) => `${member.name}${member.detail ?? ''}`),
      ['Active= "active"', 'Overdue= "overdue"', 'Returned= "returned"'],
    );
  });

  it('leaves no member of the corpus without a signature', () => {
    const bare = model.entities.flatMap((harvested) =>
      harvested.members
        .filter((member) => member.detail === undefined)
        .map((member) => `${harvested.name}.${member.name}`),
    );
    assert.deepEqual(bare, [], `members still carrying names only: ${bare.join(', ')}`);
  });

  it('never lets a signature raise a completeness axis or add an edge', () => {
    // The zero-parser rule as a property of the whole folder harvest, not of one
    // member: the signature pass may only ever change `detail`.
    for (const harvested of model.entities) {
      assert.equal(harvested.completeness.associations, 'none', harvested.qualifiedName);
    }
    assert.equal(model.relationships.filter((r) => r.kind === 'association').length, 0);
    assert.equal(model.relationships.length, 3);
  });

  it('says nothing about signatures in meta.notes when nothing was capped', () => {
    // `meta.notes` is the "partial data" footer. A routine provenance line there
    // would badge every complete diagram as incomplete.
    for (const note of model.meta.notes ?? []) {
      assert.ok(!note.includes('Signature lookup capped'), `unexpected cap note: ${note}`);
    }
  });

  it('stamps scope and phase in the model meta', () => {
    assert.equal(model.meta.phases?.length, 1);
    assert.equal(model.meta.phases?.[0], 'structure');
    assert.equal(model.meta.scope?.kind, 'folder');
    assert.ok(model.meta.scope?.uri?.endsWith('/corpus/typescript/src'));
    assert.equal(model.meta.irVersion, '1');
  });
});

describe('honest gaps in a phase-1 harvest', function () {
  this.timeout(180_000);

  it('shows a member type as text, but still draws no association edge for it', async () => {
    const source = new VscodeSymbolSource();
    const uri = workspaceUri('src', 'domain', 'loan.ts');
    const harvested = await source.harvestDocument(uri.toString());
    const loan = entity(harvested, uri, 'Loan');

    // Card 29 changed the first half of this: `item: MediaItem` now *reads* as
    // `: MediaItem`, taken from the hover provider as display text.
    const item = loan.members.find((member) => member.name === 'item');
    assert.ok(item, 'the item member was not harvested at all');
    assert.equal(item.detail, ': MediaItem');

    // The second half is unchanged and is the point of the zero-parser rule:
    // that string is *not* a resolved reference. Nothing connects `Loan` to
    // `MediaItem` in the model, because nothing parsed the text to find out
    // that `MediaItem` is a type at all. Associations remain phase 3.
    assert.equal(
      harvested.relationships.filter((r) => r.kind === 'association').length,
      0,
      'a signature string was turned into an edge — the zero-parser rule is broken',
    );
    assert.equal(loan.completeness.associations, 'none', 'signatures must not raise an axis');
  });

  it('cannot see an edge whose supertype is outside the harvested document', async () => {
    // emailNotifier.ts holds the *implementor*. The edge is found by asking the
    // supertype for its implementors, and Notifier lives in another file — so a
    // single-document harvest of this file legitimately yields no edge. The
    // folder harvest above finds it.
    const source = new VscodeSymbolSource();
    const uri = workspaceUri('src', 'services', 'emailNotifier.ts');
    const harvested = await source.harvestDocument(uri.toString());

    assert.equal(harvested.entities.length, 1);
    assert.equal(harvested.entities[0]?.name, 'EmailNotifier');
    assert.equal(harvested.relationships.length, 0);
    assert.ok(
      harvested.meta.notes?.some((note) => note.includes('outside the harvested scope')),
      `the gap must be stated in meta.notes, got: ${JSON.stringify(harvested.meta.notes)}`,
    );
  });

  it('reports no visibility, despite the corpus using private and public', () => {
    // `private readonly loans` in member.ts is indistinguishable from a public
    // field: DocumentSymbol carries no modifiers and no provider reports them.
    const source = new VscodeSymbolSource();
    return source.harvestDocument(workspaceUri('src', 'domain', 'member.ts').toString()).then((harvested) => {
      const member = harvested.entities.find((candidate) => candidate.name === 'Member');
      assert.ok(member);
      for (const field of member.members) {
        assert.equal(field.visibility, 'unknown', `${field.name} claimed a visibility`);
      }
    });
  });

  it('yields an empty model for a pure re-export barrel, and says it cannot be sure why', async () => {
    const source = new VscodeSymbolSource();
    const harvested = await source.harvestDocument(workspaceUri('src', 'index.ts').toString());
    assert.deepEqual(harvested.entities, []);
    assert.deepEqual(harvested.relationships, []);
    // An empty file and a server that never woke up are indistinguishable
    // through the provider API, so the model refuses to claim either.
    assert.ok(
      harvested.meta.notes?.some((note) => note.includes('never became ready')),
      `expected a cold-server caveat, got ${JSON.stringify(harvested.meta.notes)}`,
    );
  });
});

describe('harvest options', function () {
  this.timeout(180_000);

  it('truncates at maxFiles and records the truncation', async () => {
    const source = new VscodeSymbolSource();
    const harvested = await source.harvestScope(
      { kind: 'folder', uri: workspaceUri('src').toString() },
      { maxFiles: 2 },
    );
    const files = new Set(harvested.entities.map((entity) => entity.location.uri));
    assert.ok(files.size <= 2, `visited ${files.size} files despite maxFiles: 2`);
    assert.ok(
      harvested.meta.notes?.some((note) => note.includes('truncated')),
      `expected a truncation note, got ${JSON.stringify(harvested.meta.notes)}`,
    );
  });

  it('reports progress as files and entities are processed', async () => {
    const source = new VscodeSymbolSource();
    const events: number[] = [];
    await source.harvestScope(
      { kind: 'folder', uri: workspaceUri('src', 'domain').toString() },
      { onProgress: (progress) => events.push(progress.completed) },
    );
    assert.ok(events.length > 0, 'no progress was reported');
    assert.deepEqual([...events].sort((a, b) => a - b), events, 'progress went backwards');
  });

  it('stops before the hierarchy pass when cancelled', async () => {
    const source = new VscodeSymbolSource();
    const harvested = await source.harvestScope(
      { kind: 'folder', uri: workspaceUri('src').toString() },
      { cancellation: { isCancellationRequested: true } },
    );
    assert.deepEqual(harvested.relationships, []);
    assert.ok(
      harvested.meta.notes?.some((note) => note.includes('cancelled')),
      `expected a cancellation note, got ${JSON.stringify(harvested.meta.notes)}`,
    );
  });

  /**
   * Counts every `executeHoverProvider` the harvest issues for TypeScript.
   *
   * A registered provider that answers `undefined` contributes nothing to the
   * merged hover — VS Code asks every provider and drops the empty ones — so
   * this observes the traffic without changing what tsserver returns. It is the
   * only seam available: `executeCommand` cannot be intercepted, and asserting
   * "no details appeared" would pass just as well for a pass that issued 50
   * requests and threw the answers away.
   */
  function countHovers(): { readonly calls: () => number; dispose: () => void } {
    let calls = 0;
    const registration = vscode.languages.registerHoverProvider(
      { language: 'typescript', scheme: 'file' },
      {
        provideHover() {
          calls += 1;
          return undefined;
        },
      },
    );
    return { calls: () => calls, dispose: () => registration.dispose() };
  }

  it('issues no hover requests at all when signatures are off', async () => {
    const spy = countHovers();
    try {
      const source = new VscodeSymbolSource();
      const harvested = await source.harvestScope(
        { kind: 'folder', uri: workspaceUri('src', 'domain').toString() },
        { signatures: 'off' },
      );

      assert.ok(harvested.entities.length > 0, 'nothing was harvested to check');
      assert.equal(spy.calls(), 0, `${spy.calls()} hover request(s) despite signatures: 'off'`);
      for (const harvestedEntity of harvested.entities) {
        for (const member of harvestedEntity.members) {
          assert.equal(
            member.detail,
            undefined,
            `${harvestedEntity.name}.${member.name} got a detail with signatures off`,
          );
        }
      }
    } finally {
      spy.dispose();
    }
  });

  it('issues one hover per bare member when signatures are on', async () => {
    const spy = countHovers();
    try {
      const source = new VscodeSymbolSource();
      const harvested = await source.harvestScope({
        kind: 'folder',
        uri: workspaceUri('src', 'domain').toString(),
      });

      const members = harvested.entities.reduce((total, each) => total + each.members.length, 0);
      assert.ok(members > 0, 'nothing was harvested to check');
      assert.equal(
        spy.calls(),
        members,
        `${spy.calls()} hover request(s) for ${members} member(s) — the pass should ask once each`,
      );
    } finally {
      spy.dispose();
    }
  });

  it('caps the signature pass and says so, rather than going quiet', async () => {
    const source = new VscodeSymbolSource();
    const harvested = await source.harvestScope(
      { kind: 'folder', uri: workspaceUri('src').toString() },
      { maxSignatureLookups: 3 },
    );

    const withDetail = harvested.entities.flatMap((each) =>
      each.members.filter((member) => member.detail !== undefined),
    );
    assert.ok(withDetail.length <= 3, `${withDetail.length} members enriched despite a cap of 3`);
    assert.ok(
      harvested.meta.notes?.some((note) => note.startsWith('Signature lookup capped at 3 members')),
      `expected an honest cap note, got ${JSON.stringify(harvested.meta.notes)}`,
    );
  });

  it('returns an empty model, not a rejection, for a file that does not exist', async () => {
    const source = new VscodeSymbolSource();
    const harvested = await source.harvestDocument(
      workspaceUri('src', 'does-not-exist.ts').toString(),
    );
    assert.deepEqual(harvested.entities, []);
    assert.ok((harvested.meta.notes?.length ?? 0) > 0, 'a skipped file must be explained');
  });
});
