---
status: Proposed
date: 2026-08-30
---
# Decision 17 — A derived use-case view, and what it is honestly a view of

## Context

The product owner wants use-case coverage: actors, and the functions a system
offers them. A textbook use-case diagram is a *requirements* artefact — human
roles, business goals, drawn by an analyst before the code exists. Nothing in a
language server knows any of that, and this codebase does not guess
(CLAUDE.md's zero-parser rule, and every "honest limits" paragraph since
decision 07).

There is, however, a real question a language server can answer, and it has the
same shape: **which callables does this part of the codebase offer to the rest
of it, and who takes them up?** Draw the scope as a system boundary, the
callables that are exercised from outside it as use cases, and the outside
callers as actors, and you get a picture that is genuinely useful — an API
surface map — in genuinely use-case notation.

The decision is therefore not "can we do use-case diagrams" but "what exactly
will we claim this picture means, and where do we say it out loud".

## Decision

### The semantics

For a target **scope** (a folder, picked from the explorer):

- The **system boundary** *is* the scope. Its label is the scope's path.
- A **use case** is a callable declared inside the scope that receives at least
  one call from a file outside the scope.
- An **actor** is an outside caller, grouped by the directory its file lives in,
  named as a path relative to the workspace root (`src/services`). Callers
  outside the workspace collapse into one `external` actor.
- A **link** joins an actor to a use case and carries the number of call sites
  behind it, so `x3` on an edge means three distinct calls, not three guesses.

The IR is `src/ir/useCase.ts`'s `UseCaseModel`. It is a third sibling of
`UmlModel` and `CallGraph`, for exactly the reason decision 08 gave for the
second one: the invariants differ. A use-case model is a bipartite graph with
counted edges and a boundary; folding it into `UmlModel` would mean
`mergeModels` collapsing links whose counts are the point.

### The provider: incoming call hierarchy, measured against references

Both candidates were measured against a live tsserver on `corpus/typescript`
(`src/test/integration/references.test.ts`, which stays as a permanent reality
check). Asking each about the same eight domain symbols:

| symbol | references (total / outside) | incoming calls (total / outside) |
| --- | --- | --- |
| `Member.addLoan` | 2 / 1 | 1 / 1 |
| `Member.activeLoans` | 1 / 0 | 0 / 0 |
| `MediaItem.describe` | 4 / 1 | 2 / 1 |
| `MediaItem.loanPeriodDays` | 4 / 1 | 1 / 1 |
| `Notifier.notify` | 3 / **2** | 1 / **1** |
| `Loan.isOverdue` | 1 / 0 | 0 / 0 |
| `Loan` (type) | 9 / **4** | 1 / 1 |
| `Member` (type) | 8 / **5** | 0 / 0 |

Warm latency was 0-8 ms per query for either provider, so cost did not decide
it. The **content** did:

- `Notifier.notify`'s two outside references are the real call in
  `services/lendingService.ts:20` **and the `implements` method declaration in
  `services/emailNotifier.ts:6`**. The second is not a use of the interface, it
  is a second declaration of it. Incoming calls report the one call.
- `Member`'s five outside references are an import, a re-export in
  `src/index.ts`, and three type positions. Nothing in the corpus constructs a
  `Member`. Incoming calls correctly report **zero**, and a use-case diagram
  that claimed `src/services` "uses Member" on the strength of a type
  annotation would be lying in a picture.
- Incoming calls name the **calling function** (`checkout`) and carry
  `fromRanges`, which is where an edge's call-site count comes from. A
  `Location[]` gives a file and a line and nothing to count honestly.

So: `vscode.prepareCallHierarchy` + `vscode.provideIncomingCalls`, at the cost
of two round trips per symbol instead of one. References are not used at all —
a half-measure that mixed the two would produce edges nobody could explain.

`MediaItem.describe`'s 2 incoming / 1 outside is the case that justifies
classifying every caller rather than counting them: `Book.describe` calls
`super.describe()` from *inside* the scope, and an inside call is not a use of
the boundary.

### Measured a second time, on the finished pass

Running the built command against `corpus/typescript/src/domain`
(`src/test/integration/useCaseCommand.test.ts`) turned up one behaviour the
symbol-by-symbol probe had not shown, and it changes what the view means:

> **tsserver's incoming-call provider follows virtual dispatch.**

`LendingService.checkout` writes `item.describe()` and `item.loanPeriodDays()`
against the abstract `MediaItem`. The provider answers for the base declaration
*and* for every override, so the boundary yields eight use cases rather than
five:

```
Book.describe            MediaItem.describe        Member.addLoan
Book.loanPeriodDays      MediaItem.loanPeriodDays  Notifier.notify
Dvd.loanPeriodDays       Loan.constructor
```

This is kept, not filtered. Each override genuinely is a callable this folder
offers that the call can land on, and collapsing them into the base declaration
would be *deciding* that the polymorphism does not matter — which is a claim
about the code we are not entitled to make. It is recorded here, and in docs/10,
because it is a per-server property: a server that resolves only the static
target would produce the shorter list, and the shorter list is not more correct.

`Loan.constructor` appearing is the other confirmation worth naming: `new
Loan(...)` across a boundary is an incoming call, and `CALLABLE_MEMBER_KINDS`
already includes `constructor`, so constructing a domain object shows up as a
use of the domain — which is exactly right.

The negative controls held: `Loan.isOverdue` and `Member.activeLoans` are
declared, called by nobody in the corpus, and absent from the view. And the
opposite boundary is honestly empty — `corpus/typescript/src/services` yields
*no* use cases, because the corpus's arrow points one way and `src/index.ts`
merely re-exports the service classes. A references-based view would have
claimed `src` uses `LendingService` on the strength of that re-export.

### The port: a third port, not a third method

`src/ir/ports.ts` gains `UseCaseSource`, beside `SymbolSource` and
`CallGraphSource`. This follows decision 08's precedent literally: a
`UseCaseModel` is not a `UmlModel`, so `SymbolSource`'s "give me a `UmlModel`"
contract cannot absorb it without becoming two ports wearing one name; and the
class-diagram use case would then depend on a capability it never exercises.
`CallGraphSource` is closer in machinery — both walk call hierarchy — but its
contract is "walk *out* of this callable", which is the opposite direction and a
different unit of work.

`harvestUseCases` returns a three-way `UseCaseOutcome` for the same reason
`CallGraphOutcome` is three-way: the UI owes the user three different sentences.
`'ok'` (a model, possibly with no use cases in it), `'no-symbols'` (the scope
yielded nothing to ask about), `'unsupported'` (symbols were found and the
server answered no call hierarchy for any of them — features/graceful-degradation).

### Bounds

- **200 symbol lookups** per run by default (`maxCallerLookups`), each up to two
  provider round trips. Past the cap the pass stops and the caveat says how many
  of how many symbols were scanned. A scope's symbols are visited in a stable
  order, so a capped run is reproducible rather than arbitrary.
- Bounded concurrency (4) and cooperative cancellation between symbols, reusing
  `retry.ts` exactly as the call walk does. `executeCommand` takes no token, so
  a run in flight is abandoned, not aborted (docs/04 §5).
- File enumeration and the cold-start ladder are the existing
  `passes/enumerate.ts` and `passes/structure.ts` — a use-case harvest gets the
  same warm-up patience and the same truncation notes as a class harvest.

## Consequences

### What must be said out loud, every time

The emitter puts these in the standing legend, not in a doc nobody opens:

1. **These are code-level actors.** An actor is a *calling module*, not a person
   or an external system. `src/services` is not a user.
2. **Silence is not absence.** A callable with no outside caller is not shown as
   a use case, and that is not evidence it is unused: a framework entry point, a
   CLI handler, an event callback, or anything invoked by reflection or by a
   runtime is called from somewhere no static call hierarchy can see. The
   caveat names how many such callables were found so the omission is a number,
   not a silence.
3. **The scan is bounded, and says where it stopped.** How many symbols were
   scanned out of how many, and which files were skipped, ride in the legend.
4. **Only members of harvested types are candidates.** `mapDocument` maps types
   and their members; a free function at file scope is not a member of anything
   and never becomes a use case. A scope written as loose functions therefore
   produces an honestly empty view, with a note saying so, rather than a wrong
   one.
5. **Visibility is not filtered, because it cannot be.** `DocumentSymbol`
   carries no modifiers, so "public" is never known. The pass asks every
   callable member and lets the evidence decide: a genuinely private method
   cannot be called from outside the scope, so it produces no link and never
   appears. That is a *better* filter than a guessed modifier, and it is why
   the UI copy says "receives calls from outside" rather than "public API".

### Naming in the UI

The command is **LSP UML: Use Case Diagram**, and every place that describes it
says *derived* use-case view — never "the use cases of your system". The
diagram title is the scope path; the legend carries the four disclosures above.

### Authored annotations (future)

Derivation is the floor, not the ceiling. Where it falls short — a use case
whose real name is "Check out a book" rather than `LendingService.checkout`, or
an actor that really is a person — the author can say so in a doc comment:

```ts
/** @usecase Check out a book */
/** @actor Member */
```

Reading those tags would stay inside the zero-parser rule, and this is the
distinction that makes it so: a tag is **declared author metadata**, not
inferred structure. We would be reading a value the author wrote down, exactly
as `DocumentSymbol.detail` and hover text are read today — not parsing source to
recover types or relationships the server declined to tell us. The channel is
already measured and sanctioned: decision 15 and card 29 established the hover
payload as the way display text reaches the IR, and a hover's doc-comment
section is where a language server hands back the very tags above.

`UseCaseModel` is shaped for this now so that adding it later is additive, not
breaking. Both `UseCase` and `UseCaseActor` carry:

- `provenance?: 'derived' | 'declared'` — absent means `'derived'`, so today's
  models are already correct and a declared element is distinguishable at a
  glance;
- `declaredName?: string` — the author's own wording, kept *beside* the derived
  name rather than replacing it, so a reader can always get back to the symbol.

No tag reading is implemented here, and none should be inferred from these
fields being present. A follow-up card owns it.

### What this does not become

Not a requirements tool. It will never invent a human actor, and it will never
promote a calling module into one. If a team wants real actors on it, the
annotation path above is how they get there — by *saying so*, which is a
different act from us guessing.
