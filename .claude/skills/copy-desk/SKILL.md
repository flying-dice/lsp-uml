---
name: copy-desk
description: Mandatory process for all public-facing prose (README, user guide, store listing, release notes, captions, marketing text). Claude agents never draft public copy — they submit briefs to the copy processor (google antigravity via the `agy` CLI), validate the returned copy for factual accuracy, and request amendments through the same channel. Use whenever public-facing text is created or changed.
---

# Copy Desk

Public-facing prose is produced by the copy processor, never drafted by a Claude
agent. The agent's job is the brief, the facts, the validation, and the
assembly. The processor's job is every sentence.

**Default processor:** google antigravity via `agy -p "<submission>"`
(non-interactive print mode; no repo access, no permission flags; everything the
processor needs travels in the submission).

## Scope

In scope (must go through the desk): README.md, docs/13-user-guide.md and any
user-facing doc page, the store listing and its image captions, release notes,
CHANGELOG entries for released versions, notification/marketing text, and any
text a user of the extension will read.

Out of scope (agents may write directly): board cards and journals, decision
records, internal engineering docs (docs/02, docs/04, docs/12 and similar),
code comments, commit messages, and this skill.

## The submission

Every submission — whole document or a single section — declares, explicitly:

1. **Intent** — what this text must accomplish for the reader.
2. **Target audience** — who reads it and what they already know.
3. **Tone** — always: clear, concise, high signal, good scannability. Add any
   piece-specific notes (e.g. "store listing, first 30 seconds decide").
4. **Length budget** — mandatory, never omitted: a total prose word budget for
   the piece and a per-paragraph cap (default: no paragraph over 3 sentences).
   Be kind to the reader's time: prefer tables, bullets, and alerts over
   paragraphs wherever content is enumerable; never restate in prose what an
   image or table shows; each caveat appears exactly once. Returned copy over
   budget is a defect to amend, the same as a factual error.
5. **Fact sheet** — every claim the text may make: command ids, settings with
   defaults and ranges, statuses quoted verbatim from their measured source,
   numbers only if measured, URLs only if real, the deployment context, and
   emphasis markup on literals that must keep it. The processor may DROP facts;
   it may never ADD one. A needed-but-missing fact becomes `TODO(verify)`.
6. **Rendering target** — where the text renders (VS Code details view, GitLab
   markdown) and what that target cannot display (no LaTeX math, no raw HTML).
7. **Format constraints** — section role, length budget, table/list/alert
   expectations, image references that must survive.

## The loop

1. Build the fact sheet from ground truth (code, measured docs, package.json) —
   never from memory, never from prior prose alone.
2. Submit. Whole-document or per-section, whichever gives the processor enough
   context to keep the piece coherent.
3. **Validate**: trace every number, status, identifier, URL and claim in the
   returned copy against the fact sheet. Check the tone contract (no word-echo,
   no self-admiring meta-commentary, no invented rhythm) — the constraints bind
   the OUTPUT regardless of who wrote it.
4. Defects go back through the desk as an **amendment request**: quote the
   defective passage, state the specific error and the governing fact-sheet
   line, resubmit. Do not hand-patch wording.
5. Permitted local edits only: markdown assembly (ordering sections, wiring
   image paths/links/anchors) and applying emphasis markup that the fact sheet
   declared. Anything that changes wording is an amendment.
6. Record in the working journal: sections submitted, amendment count and
   causes, anything the processor did notably well or badly.

## Failure handling

If `agy` is unavailable or repeatedly produces unusable copy, STOP and report
to the product owner. Self-drafting the public text is not a fallback; it is
the failure mode this process exists to prevent.

## Sign-off

Before public copy ships: fact trace complete (no untraced claim), statuses
verbatim, no invented numbers or URLs, rendering target respected, images and
captions truthful, and exactly one live version of the document.
