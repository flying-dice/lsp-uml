---
status: Proposed
date: 2026-08-30
---
# Decision 18 — The activity view is a call flow, and it draws no decisions

## Context

The product owner asked for activity diagram coverage: "workflows and decision
points" (boards/project-backlog/35-activity-diagrams.md).

Half of that is buildable and half of it is not, and the split is the whole
decision. An activity diagram in UML is a **control-flow** notation: actions,
decision diamonds, merges, forks, joins, loops. Control flow is exactly what the
Language Server Protocol does not expose. There is no request that returns a
method's branches; `textDocument/documentSymbol` returns declarations,
`callHierarchy/outgoingCalls` returns *which* callables a body invokes and
roughly where the call sites are, and neither says whether a call is inside an
`if`, inside a loop, guarded by an early return, or unreachable. Deriving that
would mean parsing the source, which is the one thing this extension does not do
(decisions/01-lsp-data-via-vscode-provider-commands.md).

So the honest question is not "how do we draw decision points" but "what *is*
truthfully drawable as an activity diagram from a `CallGraph`?" — the same IR
the sequence view already consumes (decisions/08-sequence-call-model.md).

## Decision

**A new PlantUML emitter, `src/render/plantuml/emitActivity.ts`, renders a
`CallGraph` as an `activity-beta` flow: the calls a callable makes, in source
order, as actions.** No new harvest code: the existing `CallGraphSource` port
already produces everything this needs, and a second walk over the same data
would be a second thing to keep honest.

The command is `lsp-uml.generateActivityDiagram` ("LSP UML: Activity Diagram"),
the same gesture as the sequence diagram — cursor inside a function or method,
palette or the editor's LSP-UML submenu — reusing that command's shared
resolve-and-harvest step (`src/app/sequenceHarvest.ts`) so both views answer a
failed walk in one voice.

### The mapping

| `CallGraph`                            | activity-beta                                    |
| -------------------------------------- | ------------------------------------------------ |
| the root callable                      | `start` … `stop`                                  |
| a `Call`, in `Call.order`              | `:<Owner>.<callee>();`                            |
| the calls made *by* an expanded callee | a nested `partition "<Owner>" { … }`              |
| `marker: 'recursion'`                  | the action, plus `note right: recursive call …`   |
| `marker: 'truncated'`                  | the action, plus `note right: depth limit N …`    |
| `meta.notes`                           | a `legend` … `endlegend` footer block             |
| no calls at all                        | `start` / `stop` with the reason in the legend    |

### No decision diamonds. Ever.

There is no `if`, no `switch`, no `repeat`, no `while` in this emitter's
vocabulary, and there is no option to turn any on. A diamond is a claim that the
flow branches *here*, on *this* condition — and every part of that claim would be
invented. The nearest thing to evidence a static call walk has is "two calls
share a caller", which is not a branch; it is two calls.

Every activity diagram therefore carries a standing caveat, in the same `legend`
as the rest of the disclosures and on every diagram whether or not the code
happens to branch:

> Conditional logic is not visible to the language server:
> this shows calls in source order, not branches.

The sequence view's static-call disclosure is carried over **verbatim** —
literally the same three lines, from one shared constant
(`src/render/plantuml/disclosures.ts`), so the two views cannot drift into
telling a reader different things about the same walk:

> Static call sites, not observed execution:
> message order follows the order calls appear in the source,
> and conditional or repeated execution is not shown.

"message order" is sequence-diagram vocabulary and reads slightly oddly under a
column of actions. That is the price of *verbatim*, and it is worth paying: a
disclosure that is reworded per diagram type is a disclosure that can be softened
per diagram type. The activity-specific line above sits directly beneath it and
says "actions" in its own words.

### Fan-out is drawn sequentially, not as fork/join

Rejected: rendering a caller's several outgoing calls as `fork` / `fork again` /
`end fork`.

A fork/join pair means *concurrency* — these branches run in parallel and the
join waits for all of them. The evidence we have says the opposite: `Call.order`
is a pre-order traversal with **source-ordered siblings**, so the one thing the
walk does know is that the call sites appear one after another in the text. Fork
would take the only ordering fact in the data and replace it with a claim of
parallelism the data does not contain. Sequential actions under-claim (source
order is not execution order either, which is what the standing caveat is for);
fork would over-claim. Under-claiming is the direction this project errs in.

There is no `parallel: true` switch to turn it on, for the reason decision-less
honesty options were deleted in boards/project-backlog/31: shipping the ability
to draw a lie is shipping the lie.

### Recursion is a note, not a loop-back

Rejected: an arrow back up the flow, or a `repeat` / `while` block.

Both are loop notation, and a loop is control flow. What the walk knows is that
the callee is already on the current path and was therefore not expanded again —
a fact about the *walk*, not about the program. So the action is drawn once and
annotated:

> recursive call — overdueFine() is not expanded again

### Truncation is a note on the action it stopped at

Same rule as the sequence view, same words: the action is still drawn, and a note
names the depth that stopped it. An action with no partition under it would
otherwise read as "this callee calls nothing", which is a different and false
claim.

### Partitions, not swimlanes

Both were prototyped against the real engine. Partitions win, for two reasons:

1. **Swimlanes cannot nest.** `|Catalog|` switches the lane for everything that
   follows; there is no way to say "these actions happened *inside* that call".
   The call tree's nesting — the single most useful thing a call-flow view has to
   offer over a flat list — would be erased.
2. **Swimlanes make the flow zigzag.** Seven participants over eight actions is a
   column change on nearly every step, and the reader traces horizontal jumps
   instead of reading down.

A `partition` wraps the calls made **by** an expanded callee and is labelled with
that callee's owner — the entity or module whose code is executing while those
actions happen. The action immediately above the box names the exact callable, so
`:Catalog.find();` followed by `partition "Catalog" { :Repository.get(); }` reads
as "call `Catalog.find`; inside `Catalog`, it calls `Repository.get`".

Action labels are qualified (`Owner.symbol()`) rather than bare, because a leaf
call gets no box of its own and would otherwise have nothing naming its owner.
The owner name repeated on the box above and the action below is the small cost
of never losing either fact.

### One depth setting, not two

`lsp-uml.sequence.maxDepth` and `lsp-uml.sequence.includeExternal` govern this
view too, unchanged and un-duplicated. A separate `lsp-uml.activity.maxDepth` is
**not** added: the setting describes the *walk*, not the picture, and the walk is
byte-for-byte the same one. Two settings for one behaviour is two things to keep
in sync and a support question ("which one applies?") for no gain. The settings'
`lsp-uml.sequence.` prefix is now slightly narrower than what it controls; that
is a naming debt worth carrying rather than a breaking rename of two shipped
settings.

## Authored annotations (future)

The product owner has raised a follow-up direction worth recording here before it
is built: **docstring tags as an authoring aid** — e.g. `@activity("Validate
loan")` on a function — which a future pass could use to label an action with an
author-declared workflow-step name instead of the callee's symbol.

This is compatible with the zero-parser rule, and deliberately so: a declared
annotation is **explicit author metadata, not inference**. Nothing is being
deduced about the program; a name written by a human is being read and shown. The
sanctioned channel already exists — the hover payload's doc-comment part, which
card 29 / decisions/15-hover-display-signatures.md established as display-only
text that is never parsed for types, relationships or completeness.

Two rules for whoever builds it:

1. **Provenance travels with the label.** An action's label is
   `{ text, source: 'symbol' | 'declared' }`; a diagram containing declared
   labels says so in its legend. A reader must never have to guess whether
   `:Validate loan;` is a callable's real name or a human's caption.
2. **Declared names decorate, they never replace the call graph.** A tag may
   rename an action. It may not add one, remove one, reorder the flow, or
   introduce a branch — none of which the language server said anything about.

The emitter's input carries the seam today (`declaredNames` on
`EmitActivityDiagramOptions`, and the `ActionLabel` provenance record it feeds),
so the future pass has somewhere to deliver to. Tag parsing itself is
deliberately not built here.

## Consequences

- **The card asked for decision points and this decision declines to draw them.**
  What the user gets instead is the workflow half, plus an explicit statement of
  the missing half on every diagram. That is a smaller feature than the request
  and it is the largest honest one.
- **A third diagram kind exists in the preview.** `DiagramKind`,
  `PreviewContent`, `PlantumlDiagram` and the export naming rule all grow an
  `'activity'` member; an activity diagram is named after its callable, like a
  sequence diagram, because several come out of one file.
- **The render-validity gate (decisions/12) grows a fourth emitter's fixtures.**
  `activity-beta` is a different parser inside PlantUML with its own adjacency
  rules, and none of them are discoverable from golden tests. Every combination
  this emitter can produce is rendered through the real engine.
- **No new harvest surface, no new port, no new setting.** The cost of the
  feature is one emitter, one command module, and manifest entries.
- **The canvas does not draw activity diagrams.** The PlantUML preview is the
  only target. A `CallGraph` already has a canvas layout as a sequence diagram
  (decisions/14); a second canvas layout for the same IR is a separate decision
  nobody has asked for.
