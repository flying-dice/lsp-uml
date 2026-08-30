---
status: Proposed
date: 2026-08-31
---
# Decision 15 — Hover text as display-only member signatures

## Context

The product owner asked for diagrams that show full member signatures, return
types included. They do not, on TypeScript: card 01's spike measured
`DocumentSymbol.detail` as **the empty string for every member tsserver
reports** (docs/04-research-lsp-capabilities.md, spike correction 1), so a
TypeScript class box today is a list of bare names — `checkout`, `catalog`,
`item` — with no parameters, no types and no return type. Java and Go do better
because jdtls and gopls fill `detail` themselves (docs/04 correction 14).

The signature is not missing from the language server, only from that one
response. `vscode.executeHoverProvider` at a member's identifier returns it in
full. But hover markdown is the most volatile surface in the whole provider set,
and docs/04 §3 already rules on it: *"Use only as display text, never for edge
extraction."* decision 07 phase 3 says the same thing twice — *"Hover text is
display-only, never parsed for edges."*

So the question this decision answers is not "may we read hovers" — that was
already allowed — but "may we read them **now**, for **labels**, and what stops
that from quietly becoming type extraction".

## Decision

**Enrich `UmlMember.detail` from the hover provider, as display text, for
members whose symbol provider left it empty.** Four rules bound it.

### 1. Display text, and structurally inert

The cleaned string goes into `UmlMember.detail` and nowhere else.
docs/07-ir-reference.md already defines that field as display-only, and this
decision does not widen it. Concretely, the string must never influence:

- a `UmlRelationship` — no association, dependency or hierarchy edge may be
  derived from a type name appearing in it;
- a `MemberKind`, `EntityKind` or `Visibility` — those come from
  `SymbolKind` and from nothing else;
- a `Completeness` level — in particular `associations` stays `'none'` until
  harvest phase 3 does the real resolution work with the definition provider.

`meta.notes` may record that the pass was **capped**, because that is a gap the
user should know about. It records nothing when the pass simply worked: that
field is the "Partial data — this diagram is not a complete picture" footer, and
a routine provenance line there would badge complete diagrams as incomplete.

The zero-parser rule is unchanged and absolute. What this pass does is *string
tidying for a label*. The day an edge depends on it, the rule is broken.

### 2. Never overwrite

A member that already has a non-empty `detail` is skipped before a request is
queued. jdtls's `: Optional<Loan>`, gopls's field types and rust-analyzer's
`fn(&self) -> String` are the server's own dialect and are better than anything
we could synthesise. Consequence: on those languages the pass issues **no hover
requests at all**, and their conformance rows are untouched.

### 3. Measured, not assumed

The cleanup rules are written against hover payloads captured from a live
tsserver, and `src/test/integration/hover.test.ts` re-measures them on every
integration run. A format change fails there — next to the fixtures copied from
it — instead of silently degrading every TypeScript diagram.

### 4. Bounded and switchable

- `lsp-uml.signatures` (`on` | `off`, default `on`). Read by the app layer and
  passed into `HarvestOptions`; `src/harvest/` stays settings-free, as its
  package contract requires.
- A cap of **500 hover requests per harvest** (`maxSignatureLookups`). Past it
  the remaining members keep their names and `meta.notes` says so.
- The existing concurrency, timeout and retry machinery is reused: the same
  bounded-concurrency map as the structural pass, and a short two-attempt retry,
  because by the time this pass runs the server has already proven it answers.

## The measured shapes (tsserver, VS Code 1.135.0, `corpus/typescript`)

A tsserver hover is two markdown parts: a ` ```typescript ` fence holding one
signature, then the JSDoc — an empty string when the member has no doc comment.
Everything the cleanup needs is on the fenced line.

| member kind | fenced code line |
| --- | --- |
| method | `(method) MediaItem.describe(): string` |
| method with parameters | `(method) LendingService.checkout(member: Member, itemId: string, today: Date): Loan \| undefined` |
| method on a generic type | `(method) Repository<T>.get(id: string): T \| undefined` |
| property | `(property) Loan.item: MediaItem` |
| private field | `(property) Member.loans: Loan[]` — tsserver says *property* for a field too |
| constructor | `constructor MediaItem(id: string, title: string, year: number): MediaItem` |
| enum member | `(enum member) LoanStatus.Active = "active"` |

Two things are always in the way: a parenthesised **kind label**, and the
**owner qualifier**. Both are redundant on a diagram — the row already sits
inside its owner's box, already carries a kind glyph, and already shows its own
name.

## The cleanup pipeline

Each step may decline; declining leaves the member with the bare name it has
today. Implemented in `src/harvest/hoverSignature.ts`.

1. **Take the first fenced code block.** No fence ⇒ decline. Prose is not a
   signature, and pasting a doc comment onto a member row is the "garbage" case.
2. **Collapse to one line.** Whitespace runs become single spaces, and the
   padding left by a wrapped signature (`checkout( member: Member )`) is closed
   up. A newline in `detail` would end a PlantUML statement early.
3. **Decline anything over 500 characters.** That is a type dump, not a
   signature.
4. **Strip the kind label** — `^\((?<lowercase words>)\)\s*`. Deliberately
   narrow: a real parameter list contains a `:` or an uppercase letter and
   therefore cannot match.
5. **Strip the qualifier.** Take everything from the member's own name onward,
   accepting the match only when the name is bracketed the way a declaration is
   — preceded by `.`, `:`, `>`, a space or the start of the line, and followed
   (after optional spaces) by `(`, `:`, `<`, `=`, `?` or `!`. The **last**
   qualifying occurrence wins, so `Loan.loan(): Loan` keeps the right half.
6. **Constructors take the parameter list instead**, because the hover names the
   *type* where the member is called `constructor`. Any leading `constructor` /
   `new` keyword is dropped and the signature is taken from the first `(`. A
   `:` before that paren means this is an annotation, not a constructor —
   decline.
7. **Fallback:** if step 5 found no declaration-shaped occurrence, hand back the
   whole code line — but only when it actually names the member. A code line is
   code by construction, so this is untidy rather than wrong; a hover about
   something else entirely is dropped.

### Before → after

| hover code line | member | `detail` |
| --- | --- | --- |
| `(method) MediaItem.describe(): string` | `describe` | `(): string` |
| `(method) LendingService.checkout(member: Member, itemId: string, today: Date): Loan \| undefined` | `checkout` | `(member: Member, itemId: string, today: Date): Loan \| undefined` |
| `(method) Repository<T>.get(id: string): T \| undefined` | `get` | `(id: string): T \| undefined` |
| `(property) Loan.item: MediaItem` | `item` | `: MediaItem` |
| `(property) Member.loans: Loan[]` | `loans` | `: Loan[]` |
| `constructor MediaItem(id: string, title: string, year: number): MediaItem` | `constructor` | `(id: string, title: string, year: number): MediaItem` |
| `(enum member) LoanStatus.Active = "active"` | `Active` | `= "active"` |
| `pub fn describe(&self) -> String` | `describe` | `(&self) -> String` |
| `public abstract String describe throws IOException` | `describe` | *(unchanged — the fallback keeps the whole line)* |
| *(no code fence — a bare doc comment)* | any | *(unset)* |
| `class MediaItem` | `describe` | *(unset — the hover is about something else)* |

The shape is chosen to read **after** the member's name, matching what jdtls
already writes into `detail`: `(args): Return` for callables, `: Type` for
values, `= value` for enum constants.

## Display rules the shape required

Two small, symmetrical additions, one per renderer, sharing one rule so a member
reads identically in both:

- a detail opening with `(` or `<` joins the name with **no separator**
  (`checkout(id: string): Loan`, `map<U>(f: (t: T) => U): U[]`);
- a detail opening with `=` joins with a single space and no colon
  (`Active = "active"`, never `Active : = "active"`);
- anything else keeps the existing `name : detail` form.

## Consequences

- **TypeScript diagrams gain signatures.** `corpus/typescript` goes from 47
  members with no type information to 47 with parameters and return types.
  README's "no member types on TypeScript" limitation is lifted — for *display*.
- **Cost.** One hover per bare member. Measured on `corpus/typescript/src`
  against a warm tsserver: 47 members, folder harvest 278 ms → 363 ms, about
  +1.7 ms per member at concurrency 4. It scales linearly, which is why the cap
  and the setting exist.
- **The gap between "shown" and "known" widens, and must stay visible.** A
  diagram now *says* `item : MediaItem` while the model still has no edge
  between `Loan` and `MediaItem`. That is not a regression — it was already true
  of Java and Go — but it makes phase 3 (typed associations, resolved with the
  definition provider) more obviously the missing piece, not less. Docs must not
  let a reader conclude that a signature is a resolved reference.
- **Servers other than tsserver are unaffected**, by construction: they fill
  `detail` and the pass skips them.
- **A new failure surface.** Hover formats change between releases. It is
  contained: a shape change costs signatures, never correctness, and the
  integration measurement reports it.

## See also

- [Decision 07 — Phased harvest strategy](07-phased-harvest-strategy.md) — phase
  3 already reserves hover text for display and nothing else.
- [Research: LSP Harvest Capabilities](../docs/04-research-lsp-capabilities.md)
  §2, §3, spike correction 1, and the card-29 addendum with the captured shapes.
- [IR reference](../docs/07-ir-reference.md) — `UmlMember.detail` as
  display-only.
- [Language matrix](../docs/10-language-matrix.md) — which server fills `detail`
  itself and which needs this pass.
