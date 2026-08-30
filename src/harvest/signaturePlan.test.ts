/**
 * The signature pass's four jobs, three of which are testable without a server.
 *
 * Card 31 split them out of `enrichSignatures`, which planned, budgeted,
 * executed and applied in one 90-line method: the budget could only be exercised
 * by driving a live hover provider 500 times, and decision 15's non-overwrite
 * rule was asserted only indirectly, by pinning four languages' member strings in
 * `test:matrix`. Both are literals here now.
 */

import { describe, expect, it } from 'vitest';

import type { Range, UmlEntity } from '../ir';
import { COMPLETENESS_NONE } from '../ir';
import { applySignatures, planSignatureLookups, signatureCapNote } from './signaturePlan';

const URI = 'file:///work/src/media.ts';

function range(line: number): Range {
  return { start: { line, character: 4 }, end: { line, character: 20 } };
}

function entity(name: string, members: readonly { name: string; detail?: string }[]): UmlEntity {
  return {
    id: `${URI}#${name}`,
    name,
    qualifiedName: name,
    kind: 'class',
    members: members.map((member, index) => ({
      name: member.name,
      kind: 'method' as const,
      ...(member.detail === undefined ? {} : { detail: member.detail }),
      visibility: 'unknown' as const,
      location: { uri: URI, range: range(index + 1) },
    })),
    location: { uri: URI, range: range(0) },
    completeness: COMPLETENESS_NONE,
  };
}

const anchorsFor = (entities: readonly UmlEntity[]): ReadonlyMap<string, readonly Range[]> =>
  new Map(entities.map((each) => [each.id, each.members.map((_, index) => range(index + 1))]));

describe('planSignatureLookups', () => {
  it('asks only about members the symbol provider left bare', () => {
    // Decision 15 rule 1, and the reason jdtls/Pylance/gopls/rust-analyzer issue
    // no hovers at all: a member that already has a `detail` is never queued.
    const entities = [entity('MediaItem', [{ name: 'title' }, { name: 'year', detail: ': int' }])];
    const plan = planSignatureLookups(entities, anchorsFor(entities), 100);
    expect(plan.requests.map((request) => request.index)).toEqual([0]);
    expect(plan.skipped).toBe(0);
  });

  it('skips a member whose identifier range is unknown', () => {
    const entities = [entity('MediaItem', [{ name: 'title' }, { name: 'year' }])];
    const anchors = new Map([[entities[0]!.id, [range(1)]]]);
    expect(planSignatureLookups(entities, anchors, 100).requests).toHaveLength(1);
  });

  it('treats an empty-string detail as bare, because tsserver returns ""', () => {
    const entities = [entity('MediaItem', [{ name: 'title', detail: '' }])];
    expect(planSignatureLookups(entities, anchorsFor(entities), 100).requests).toHaveLength(1);
  });

  it('stops at the budget and counts what it dropped', () => {
    const entities = [
      entity('MediaItem', [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]),
    ];
    const plan = planSignatureLookups(entities, anchorsFor(entities), 2);
    expect(plan.requests).toHaveLength(2);
    expect(plan.skipped).toBe(2);
  });

  it('confesses the cap in a note, and says nothing when it fit', () => {
    const entities = [entity('MediaItem', [{ name: 'a' }, { name: 'b' }])];
    const capped = planSignatureLookups(entities, anchorsFor(entities), 1);
    expect(signatureCapNote(capped, 1)).toContain('capped at 1 members; 1 more');
    const fitted = planSignatureLookups(entities, anchorsFor(entities), 9);
    expect(signatureCapNote(fitted, 9)).toBeUndefined();
  });
});

describe('applySignatures', () => {
  const entities = [entity('MediaItem', [{ name: 'describe' }, { name: 'year', detail: ': int' }])];
  const plan = planSignatureLookups(entities, anchorsFor(entities), 100);

  it('cleans the hover markdown into a display signature', () => {
    const applied = applySignatures(entities, plan.requests, [
      '```typescript\n(method) MediaItem.describe(): string\n```',
    ]);
    expect(applied[0]!.members[0]!.detail).toBe('(): string');
  });

  it('leaves a member alone when the server said nothing', () => {
    expect(applySignatures(entities, plan.requests, [undefined])[0]!.members[0]!.detail).toBeUndefined();
    expect(applySignatures(entities, plan.requests, [''])[0]!.members[0]!.detail).toBeUndefined();
  });

  it('returns entities by reference when no answer landed', () => {
    expect(applySignatures(entities, plan.requests, [undefined])[0]).toBe(entities[0]);
  });

  it('never overwrites a detail the symbol provider supplied', () => {
    // Decision 15 rule 2, enforced twice over: the member is not in the plan at
    // all, and `withMemberDetails` would refuse it even if it were.
    const applied = applySignatures(
      entities,
      [...plan.requests, { entityId: entities[0]!.id, index: 1, uri: URI, at: range(2) }],
      ['```ts\n(method) describe(): string\n```', '```ts\n(property) year: WRONG\n```'],
    );
    expect(applied[0]!.members[1]!.detail).toBe(': int');
  });

  it('does not mutate the entities it was given', () => {
    applySignatures(entities, plan.requests, ['```ts\n(method) describe(): string\n```']);
    expect(entities[0]!.members[0]!.detail).toBeUndefined();
  });
});
