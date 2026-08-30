/**
 * The signature pass's *thinking*, with no `vscode` and no I/O
 * (decisions/15-hover-display-signatures.md).
 *
 * The pass has four jobs — decide which members need a hover, stop at the
 * budget, issue the requests, fold the answers back into the entities — and
 * three of them are pure. They live here so they can be tested with literals
 * instead of a language server; `passes/signatures.ts` keeps only the part that
 * actually talks to a provider.
 *
 * Two of decision 15's three rules are enforced in this file and nowhere else:
 * a member that already has a `detail` never gets a request queued
 * ({@link planSignatureLookups}), and the cap is confessed rather than silently
 * applied ({@link SignaturePlan.skipped}). The third — "never structural" — is a
 * property of where the text lands, which is `UmlMember.detail` and nothing else.
 */

import type { Range, UmlEntity } from '../ir';
import { cleanHoverSignature } from './hoverSignature';
import { withMemberDetails } from './mapSymbols';

/** One hover to ask for: which member, and where to aim. */
export interface SignatureRequest {
  readonly entityId: string;
  /** Index into `entity.members`, which `memberAnchors` is aligned with. */
  readonly index: number;
  readonly uri: string;
  /** The member's *identifier* range — a hover at the declaration's first
   * character lands on `public` and the server describes nothing. */
  readonly at: Range;
}

export interface SignaturePlan {
  readonly requests: readonly SignatureRequest[];
  /** Members that wanted a signature but fell past the budget. */
  readonly skipped: number;
}

/**
 * Which members need a hover, in entity order, capped at `limit`.
 *
 * Members with a `detail` the symbol provider supplied are skipped before a
 * request is even counted — that is why jdtls, Pylance, gopls and rust-analyzer
 * issue no hovers at all and their matrix rows are untouched by this pass.
 */
export function planSignatureLookups(
  entities: readonly UmlEntity[],
  memberAnchors: ReadonlyMap<string, readonly Range[]>,
  limit: number,
): SignaturePlan {
  const requests: SignatureRequest[] = [];
  let skipped = 0;

  for (const entity of entities) {
    const identifiers = memberAnchors.get(entity.id) ?? [];
    for (const [index, member] of entity.members.entries()) {
      const at = identifiers[index];
      if (at === undefined || (member.detail !== undefined && member.detail !== '')) {
        continue;
      }
      if (requests.length >= limit) {
        skipped += 1;
        continue;
      }
      requests.push({ entityId: entity.id, index, uri: entity.location.uri, at });
    }
  }

  return { requests, skipped };
}

/** The `meta.notes` line a truncated plan owes, or `undefined` when it fit. */
export function signatureCapNote(plan: SignaturePlan, limit: number): string | undefined {
  return plan.skipped === 0
    ? undefined
    : `Signature lookup capped at ${limit} members; ${plan.skipped} more carry names only. ` +
        'Narrow the scope, or turn `lsp-uml.signatures` off to skip the pass entirely.';
}

/**
 * Fold hover markdown back into the entities, index-aligned with `requests`.
 *
 * `markdown[i]` is the answer to `requests[i]`; `undefined` (or empty) means the
 * server had nothing to say, which is not worth a note — decision 15 says to
 * record what was *missed by policy* (the cap), never what a server declined to
 * answer, because `meta.notes` is the "this diagram is not a complete picture"
 * footer and a hover the server skipped is not a gap in the picture.
 */
export function applySignatures(
  entities: readonly UmlEntity[],
  requests: readonly SignatureRequest[],
  markdown: readonly (string | undefined)[],
): readonly UmlEntity[] {
  // entityId → member index → hover markdown, so the rewrite below is a pure
  // lookup with no second pass over the request list.
  const byEntity = new Map<string, Map<number, string>>();
  for (const [position, request] of requests.entries()) {
    const text = markdown[position];
    if (text === undefined || text === '') {
      continue;
    }
    const forEntity = byEntity.get(request.entityId) ?? new Map<number, string>();
    forEntity.set(request.index, text);
    byEntity.set(request.entityId, forEntity);
  }

  return entities.map((entity) => {
    const hovers = byEntity.get(entity.id);
    if (hovers === undefined) {
      return entity;
    }
    return withMemberDetails(entity, (member, index) => {
      const text = hovers.get(index);
      return text === undefined
        ? undefined
        : cleanHoverSignature({ hover: text, name: member.name, kind: member.kind });
    });
  });
}
