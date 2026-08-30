---
status: Accepted
date: 2026-08-30
---
# Decision 08 — A separate `CallGraph` for sequence diagrams, not an extended `UmlModel`

## Context

Card `boards/project-backlog/17-sequence-diagram-from-call-hierarchy.md` asks for a sequence
diagram of a chosen method's outgoing calls, per `features/generate-sequence-diagram.feature`.
The IR as it stands (`src/ir/model.ts`) knows about **types**: entities, their members, and
directed edges between entities. It has no notion of a *call* — no ordering, no call site, no
depth, no recursion. Everything a sequence diagram needs is missing:

| Sequence diagram needs | `UmlModel` has |
| --- | --- |
| participants (lifelines) that are *callable symbols*, not types | entities = types only |
| **ordered** messages | `relationships` is a deduplicated set, order is "first seen" |
| the same pair called twice = two messages | `makeRelationshipKey` collapses them to one edge |
| a per-message call site (line/column) | `UmlRelationship` has no location |
| recursion and depth-truncation markers | no concept |

Three shapes were considered.

1. **Bolt it onto `UmlModel`** — add `calls?: UmlCall[]` and let a callable be an entity.
   Rejected: it breaks the model's own invariants. `mergeModels` dedupes relationships by
   `kind|from|to`, which is exactly wrong for messages (`checkout → find` twice is two
   messages, not one), and "entity" would stop meaning "a box on a class diagram" — every
   consumer of `UmlModel.entities` (the class emitter, the completeness footer, the future
   canvas) would have to learn to skip callables. A class-diagram renderer must not have to
   know what a lifeline is.
2. **A pre-flattened list of PlantUML-ish message lines.** Rejected as a renderer leak: it
   would put ordering, activation and truncation policy in the harvest layer and make a second
   renderer (Mermaid, card 19; the canvas, card 10) re-derive it.
3. **A sibling structure in `src/ir/`** — chosen.

## Decision

Add **`CallGraph`** as a second, independent IR structure in `src/ir/callGraph.ts`, exported
from the `src/ir` barrel alongside `UmlModel`. `UmlModel` is not changed in any way.

```ts
interface CallParticipant {
  id: ParticipantId;          // `<uri>#<container>` — one lifeline per owner
  name: string;               // display name: the container, e.g. "Catalog"
  kind: 'entity' | 'module' | 'external';
  entityId?: EntityId;        // set when the owner is a harvested UmlEntity
  location?: SourceLocation;  // absent for externals
  isExternal: boolean;        // outside the workspace (lib.d.ts, node_modules)
}

interface CallNode {
  id: CallNodeId;             // identity of one *callable*, not one call
  participantId: ParticipantId;
  symbolName: string;         // "checkout", "find"
  location?: SourceLocation;
  isExternal: boolean;
}

interface Call {                 // one message, one edge of the walk
  from: CallNodeId;
  to: CallNodeId;
  depth: number;                 // 1 for calls made by the root
  order: number;                 // global, source-ordered, stable
  callSite?: SourceLocation;     // where in `from`'s body the call is written
  marker?: 'recursion' | 'truncated';
}

interface CallGraph {
  root: CallNodeId;
  participants: readonly CallParticipant[];  // first-use order
  nodes: readonly CallNode[];
  calls: readonly Call[];                    // ordered; duplicates preserved
  meta: { irVersion; generatedAt; maxDepth; includeExternal;
          truncated: boolean; notes?: string[] };
}
```

The load-bearing properties:

- **Participants are callable *owners*, resolved honestly.** The lifeline for `find` is
  `Catalog`, obtained by running `documentSymbol` on the callee's own file and asking which
  harvested entity's body contains the callee (`resolveEntityAt`, the containment resolver
  that `mapSymbols.ts:363` already documents as the right rule for this question). A callee
  with no containing type becomes a `module` participant named after the file; a callee
  outside the workspace becomes an `external` participant.
- **Calls are an ordered list, and duplicates are kept.** The list is the diagram's message
  order. Order is *source* order of the call sites (LSP promises no ordering, exactly as with
  members — docs/04 §7), which makes output deterministic.
- **Truncation and recursion are explicit data, not an absence.** A call whose callee was not
  expanded because the depth limit was hit carries `marker: 'truncated'`; a call that re-enters
  a node already on the current path carries `marker: 'recursion'` and is not walked. The
  renderer draws what the marker says; nothing has to infer "this looks incomplete".
- **`isExternal` is on the data, not in a filter.** Whether externals are shown is a
  harvest-time option (`lsp-uml.sequence.includeExternal`, default `false`), but when they are
  included they stay flagged so the emitter can badge them.

**Port shape.** A second port, `CallGraphSource`, next to `SymbolSource` in
`src/ir/ports.ts` (`src/harvest/ports.ts` when this was written; card 31 moved both ports to
the side that needs them and deleted the bridge) — not a new method on `SymbolSource`. `SymbolSource`'s contract is
"give me a `UmlModel`"; a method returning a `CallGraph` would make it two ports wearing one
name, and the class-diagram command would depend on a capability it never uses. One adapter
class (`VscodeCallGraphSource`) implements it. `SymbolSource`'s existing surface is untouched.

The same failure policy as `SymbolSource`: a server without call hierarchy yields an
*emptier graph with notes*, never a rejected promise.

## Consequences

- `UmlModel` and every existing consumer are untouched; the class-diagram path cannot regress.
- Two IR structures now exist. They are joined only by `CallParticipant.entityId`, so a future
  feature ("show the class diagram for the participants in this sequence") is a join, not a
  redesign — and neither structure has to carry the other's fields.
- A sequence emitter (`src/render/plantuml/emitSequence.ts`) takes a `CallGraph`, not a
  `UmlModel`. The `Renderer<TOptions>` port is typed for `UmlModel` and is therefore *not*
  implemented for sequences in v0.1.0 — the command calls the emitter directly, as the preview
  and export cards already do for classes. Generalising `Renderer` over its input type is a
  later decision (it affects card 19's Mermaid emitter too) and is deliberately not made here.
- Resolving each callee's owner costs one extra `documentSymbol` per distinct callee *file*
  (cached per run). That is the price of honest participant names; the alternative — using the
  `CallHierarchyItem.detail` string, which tsserver leaves empty — is the zero-parser rule's
  forbidden path.
- The spec's "expand a truncated call from within the diagram" scenario is *enabled* but not
  *implemented*: a truncated `Call` names the `CallNodeId` that was not expanded, which is
  everything a later incremental pass needs to resume the walk and merge.

## See also

- [Decision 07 — Phased harvest strategy](07-phased-harvest-strategy.md) — phase 2 is the data
  this decision models.
- [Decision 02 — Language-neutral UML IR](02-language-neutral-uml-ir.md) — the sibling
  structure inherits its rules: no `vscode`, no language specifics, honest gaps.
- [Research: LSP Harvest Capabilities](../docs/04-research-lsp-capabilities.md) §1, §5 and the
  spike corrections — the commands, the warm-up problem, and the containment-vs-identifier
  resolver distinction.
