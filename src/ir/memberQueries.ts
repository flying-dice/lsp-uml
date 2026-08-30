/**
 * Questions about a `UmlModel`'s members that more than one caller asks.
 *
 * The first of them is "which members can call something?". `src/app/`'s 3D
 * system view needs it to pick the roots of its call-flow pass
 * (src/app/threeViewCommand.ts), and it was answering it by re-deriving the
 * knowledge inline — `member.kind !== 'method' && member.kind !== 'constructor'`
 * — which puts a fact about the IR's `MemberKind` union in a use case. Card 31
 * (SRP/COUPLING 0.4) moved it here: adding a callable member kind to the IR is
 * now one edit in one place, and a caller that forgets to update simply cannot
 * exist.
 *
 * `vscode`-free like the rest of `src/ir/`, and pure: nothing here allocates a
 * copy of a member or re-orders anything. Model order is preserved, which is
 * what makes a capped walk over the result deterministic.
 */

import type { MemberKind, UmlEntity, UmlMember, UmlModel } from './model';

/**
 * The member kinds that can issue a call, and therefore the only ones worth
 * aiming a call-hierarchy provider at.
 *
 * Fields, properties and enum members are excluded deliberately:
 * `prepareCallHierarchy` on a field either answers nothing or answers about its
 * initialiser, and either way it is a provider round trip spent on something
 * that cannot call anything.
 */
export const CALLABLE_MEMBER_KINDS: ReadonlySet<MemberKind> = new Set<MemberKind>([
  'method',
  'constructor',
]);

/** A member, with the entity it was declared on — the pair a caller needs to label it. */
export interface CallableMember {
  readonly entity: UmlEntity;
  readonly member: UmlMember;
}

/** Is this member kind one that can call something? */
export function isCallableMemberKind(kind: MemberKind): boolean {
  return CALLABLE_MEMBER_KINDS.has(kind);
}

/**
 * Every callable member in the model, in model order — entities as harvested,
 * their members in declaration order.
 *
 * The order is part of the contract: callers cap this list, and a cap is only
 * meaningful (and only reproducible) if the order is.
 */
export function callableMembers(model: UmlModel): readonly CallableMember[] {
  const callables: CallableMember[] = [];
  for (const entity of model.entities) {
    for (const member of entity.members) {
      if (isCallableMemberKind(member.kind)) {
        callables.push({ entity, member });
      }
    }
  }
  return callables;
}
