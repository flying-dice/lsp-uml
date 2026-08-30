---
status: Accepted
date: 2026-08-30
---
# Decision 19 — Public prose goes through the copy desk

## Context

Claude-drafted public documentation repeatedly exhibited "Claudish" prose (word-echo flourishes, self-admiring meta-commentary) requiring humanizer passes, while an isolated antigravity draft (README_V2) showed strong structure but fabricated facts. Neither role should do the other's job.

## Decision

Product owner mandate: all public-facing documentation is produced by a copy processor — google antigravity via the agy CLI by default — never drafted by a Claude agent. Agents submit briefs declaring intent, target audience, and tone (clear, concise, high signal, scannable), with a ground-truth fact sheet; they validate returned copy claim-by-claim and request amendments through the same channel. Process codified in .claude/skills/copy-desk/SKILL.md.

## Consequences

Prose quality and factual integrity are separated into two accountable roles. Public copy takes an extra round trip; validation is non-optional and stays with the agent. If agy is unavailable, work stops and the owner is told — self-drafting is not a fallback.
