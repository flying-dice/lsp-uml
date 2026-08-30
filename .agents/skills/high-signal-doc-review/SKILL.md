---
name: high-signal-doc-review
description: Adversarial technical editing and architectural review workflow to transform verbose, essayistic, or "Claudish" documentation into minimal-length, high-signal technical documentation without losing essential failure modes, factual accuracy, or developer trust.
---

# High-Signal Documentation Review & Pruning

This skill codifies the adversarial workflow between a **Technical Editor / Copywriter** (pushing for minimal length, high scannability, and zero fluff), a **Senior Technical Lead / Architect** (defending domain nuance, failure modes, progressive mental models, and developer trust), and a **Fact Auditor** (guaranteeing that every claim in the output traces to verified source material).

Use this skill whenever a README, architecture document, or guide has become overly narrative, conversational, or verbose (often exhibiting "Claudish" prose style) and needs to be condensed into a high-density, professional document.

> Density work and truth work are different jobs. The first revision of this skill staffed only the first, and its pilot run fabricated four plausible-sounding claims (a wrong install channel, an invented clone URL, an unearned "Verified" status, and unmeasured timings). High signal-per-word is worthless when a word is wrong: a reader burned by one invented claim discounts every table in the document. The fact spine below exists so that cannot happen again.

---

## The Three Personas

When running this skill, spawn or emulate three distinct adversarial viewpoints:

```mermaid
flowchart LR
    A["Original Verbose / 'Claudish' Doc"] --> F["Phase 0: Ground-Truth Inventory<br/>(Fact Sheet)"]
    F --> B["Persona 1: Technical Editor<br/>(Aggressive 70% Pruning)"]
    B --> C["Persona 2: Technical Lead<br/>(Adversarial Defense of Nuance)"]
    C --> D["Synthesis & Compromise"]
    D --> G["Persona 3: Fact Auditor<br/>(Every Claim Traced to the Sheet)"]
    G --> E["Joint Triple Sign-Off"]
    E --> H["Merge or Replace<br/>(One Document Survives)"]
    F -. "facts may be dropped,<br/>never added" .-> D
```

1. **Persona 1: Technical Editor & Copywriter**
   - **Mandate:** Maximize signal-to-noise ratio. Slash word count by 50–70%.
   - **Enemies:** Essayistic cadence, throat-clearing intros, dev-log anecdotes ("we found a bug in 0.3.1"), conversational metaphors, and quadruple-redundant disclaimers.
   - **Tools:** Value-prop bullets, scannable comparison tables, numbered workflow steps, and GitHub-style alerts (`[!NOTE]`, `[!IMPORTANT]`, `[!TIP]`).

2. **Persona 2: Senior Technical Lead & Architect**
   - **Mandate:** Protect developer trust and prevent issue-tracker floods.
   - **Enemies:** "Mystery-box" cheat sheets, oversimplified bullet points that mask protocol boundaries, stripped troubleshooting steps, and lost mental models.
   - **Tools:** Failure-mode callouts, race-condition warnings, explicit boundary/omission definitions, and lifecycle/debugging references.

3. **Persona 3: Fact Auditor**
   - **Mandate:** Every number, status, identifier, URL, and install step in the final document traces to the Phase 0 fact sheet or is explicitly flagged unverified. The rewrite may drop facts; it may never add one.
   - **Enemies:** Plausible inventions — the dangerous kind. Timings nobody measured (a pilot run wrote "2 seconds / 30–60 seconds" where the measured values were ~1.3 seconds and *minutes*), support statuses upgraded for table symmetry (the same run promoted a "pending" language to **Verified**), template install paths and clone URLs that invert the project's actual distribution channel.
   - **Tools:** The fact sheet as the single source of truth, `TODO(verify)` placeholders, verbatim status quoting, and a scripted claim-by-claim trace before sign-off.

---

## The Review Process (Phases 0–6)

### Phase 0: Ground-Truth Inventory (The Fact Spine)
Before any persona touches prose, extract every factual claim from the source document (and any authoritative sibling documents it cites) into a **fact sheet**: command identifiers, setting names with defaults and ranges, support statuses, measured timings and caps, version numbers, URLs, the distribution channel, and the hosting context.

Three rules govern everything downstream:
* **Facts may be dropped, never added.** If a claim is not on the sheet, it does not enter the document.
* **A needed-but-missing fact becomes `TODO(verify)`,** never a plausible guess. A generic Marketplace install step and a `gitlab.com/organization/...` clone URL both entered a pilot draft this way; the real project shipped from a private GitLab. Placeholders are honest; templates are not.
* **Statuses are quotes, not judgments.** A support matrix's "Verified"/"Unverified" was measured by someone else. Copy it verbatim. Upgrading "pending" to "Verified" for table symmetry is the exact issue-tracker flood Persona 2 exists to prevent.

### Phase 1: Claudish Tone & Fluff Audit (The Red Pen)
Audit the target document and identify low-signal content:
* **Dev-Log / Lab-Notebook Entries:** Cut stories of how the tool was built, bugs found during test harness development, or internal pipeline details. (Move to `CONTRIBUTING.md` if necessary).
* **Conversational Storytelling:** Flag phrases like *"That surprised us and stayed in"*, *"Mind the warm-up"*, or conversational analogies that don't add technical precision.
* **Redundant Caveats:** Identify disclaimers repeated across multiple sections. Consolidate them into a single, authoritative section — but **diff caveat semantics, not repetition counts**. Two caveats that look alike may state different rules: "an edge needs the *supertype* in scope" and "subtypes outside the scope are omitted" are not the same claim, and a pilot merge that treated them as duplicates lost the direction of the rule. Consolidate only claims that are semantically identical; near-duplicates get one sentence each.
* **Image Descriptions as Prose:** Delete paragraphs that merely re-state what is plainly visible in embedded screenshots.

### Phase 2: Architectural Substance Extraction (The Shield)
Before cutting, extract the core technical realities that must survive:
1. **The Core Mental Model:** How should the developer think about using the tool effectively? (e.g., progressive incremental expansion vs. whole-repo visual hairball).
2. **First-Line Diagnostic / Triage Paths:** Where does the developer look when output is empty or unexpected? (e.g., output channels, server warmup states).
3. **Hard Protocol / Domain Boundaries:** What can the underlying system *never* do, and why? (e.g., static call hierarchy vs. dynamic runtime trace; hover text vs. resolved AST nodes).
4. **Data Integrity & Export Rules:** How are partial data, omissions, or caveats preserved when artifacts leave the tool?

### Phase 3: Adversarial Challenge & Rebuttal
Spawn a subagent or run an internal adversarial exchange:
1. The **Technical Editor** produces an initial aggressive, table-heavy draft (~75% reduction), built only from fact-sheet claims.
2. The **Technical Lead** critiques the draft, specifically listing:
   - What critical failure modes or race conditions were flattened.
   - What specific GitHub issues will be filed if users read only the simplified tables.
   - What ergonomic mental models were omitted.
   - Which consolidated caveats changed meaning in the merge (the semantics diff from Phase 1).
3. Both personas negotiate the synthesis: preserving the depth while refusing to return to prose narrative.

### Phase 4: Structured High-Density Rewrite
Format the finalized document according to the **High-Signal Layout Contract** below.

### Phase 5: Fact Audit & Joint Triple Sign-Off
The **Fact Auditor** runs a claim-by-claim trace of the final document against the Phase 0 fact sheet — every number, status, identifier, URL, keybinding, and install step. Numbers deserve special hostility: a timing or limit that was never measured must not appear, however much a callout box wants one. Anything untraceable is corrected, sourced, or replaced with `TODO(verify)`.

Conclude the review with explicit sign-off statements from all three identities:
* **Technical Writer Sign-off:** Confirms length reduction, information density, scannability, and elimination of fluff.
* **Technical Lead Sign-off:** Confirms architectural accuracy, failure-mode coverage, and issue-prevention safety.
* **Fact Auditor Sign-off:** Confirms every claim traces to the fact sheet, statuses are verbatim, no invented numbers or URLs survive, and all `TODO(verify)` markers are listed for the owner.

### Phase 6: Merge or Replace (One Document Survives)
A review that ends with a parallel document (`README_V2.md` beside `README.md`) has produced drift, not improvement. Finish by either replacing the original in place or merging the accepted changes into it, then deleting the draft. Exactly one document leaves the review, and it owns the canonical name.

---

## High-Signal Layout Contract

Before writing, pin two context facts from the fact sheet — both are load-bearing for the template below:
* **Deployment context:** how the software is actually distributed and hosted (marketplace vs. private registry vs. release artifacts). Install and clone sections are written from this, never from a generic template.
* **Rendering target:** name the renderer(s) the document must survive (e.g., VS Code extension-details view, GitLab markdown, GitHub). Ban constructs the target cannot display — LaTeX math like `$\rightarrow$` renders as literal source in the VS Code details view and GitLab, as do sanitizer-stripped HTML tags. Use plain arrows (`→`) and portable markdown.

A well-architected technical document follows this standard structure:

```markdown
# [Product / Tool Name]

[One crisp sentence defining what the tool does and what powers it.]

* **[Differentiator 1]:** Zero external dependencies / offline operation / self-contained.
* **[Differentiator 2]:** Multi-language / protocol standard compliance.
* **[Differentiator 3]:** Interactive / progressive / real-time developer ergonomics.

---

## Quick Start

1. [Installation step — from the fact sheet's deployment context, never a template]
2. [Prerequisite / Indexing warm-up requirement]
3. [Core invocation command / action]
4. [Live feedback / save trigger]

> [!TIP]
> **Troubleshooting / Diagnostic Triage:** [Where to look if output is empty/unexpected].

---

## Core Mental Models & Workflows

### 1. [Primary Feature Workflow: e.g. Progressive Discovery]
[Explain how to use the feature effectively in 3-4 numbered steps. Prevent bad user assumptions.]

### 2. [Secondary Feature: e.g. Static Walks vs Dynamic Traces]
* **[Key Distinction 1]:** [e.g. Source order vs runtime execution]
* **[Key Distinction 2]:** [e.g. Polymorphic fanning / dispatch]
* **[Key Distinction 3]:** [e.g. External dependency exclusion]

### 3. [Structural Boundaries & Lifecycle]
* **[Boundary Definition]:** [e.g. Directory boundary vs human actor]
* **[Lifecycle & State]:** [e.g. Pinned vs live state for refactoring]
* **[Export Integrity]:** [e.g. Retention of caveat stamps in exported files]

---

## Compatibility / Support Matrix

| Target / Language | Provider / Server | Status | Capabilities & Notes |
| :--- | :--- | :--- | :--- |
| **[Item 1]** | [Provider] | [Verbatim status from the fact sheet] | [Key capability and specific configuration note] |

> [!IMPORTANT]
> **[Critical Provider Failure Mode / Warmup Race]:** [Specific symptom + exact config fix — measured values only; no invented timings].

---

## Architectural Scope & Boundaries

| Boundary | Behavior | Technical Reason |
| :--- | :--- | :--- |
| **[Omission 1]** | Not drawn / Omitted | [Why the underlying protocol/AST does not support it] |
| **[Omission 2]** | Sequential / Linear | [Why dynamic synthesis is avoided] |

---

## Key Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `[namespace.setting]` | `[default]` | [Concise operational effect] |

---

## Commands Reference

| Command | Identifier | Description |
| :--- | :--- | :--- |
| **[Human Name]** | `[command.id]` | [One-sentence operational behavior] |

---

## License
[License Name]
```

---

## Quality Checklist Before Sign-Off

- [ ] **Word count reduced by at least 50%** from the verbose source.
- [ ] **Zero dev-log anecdotes** or release changelog stories in user documentation.
- [ ] **No conversational filler** (*"mind the warm-up"*, *"that surprised us"*).
- [ ] **Every caveat has an architectural explanation**, not an apology.
- [ ] **Diagnostic triage path included** for empty/failed outputs.
- [ ] **Progressive mental model documented** to prevent whole-repo performance/visual issues.
- [ ] **Key settings and commands listed in clean markdown tables**.
- [ ] **Fact sheet built before drafting**, and no claim in the output is absent from it.
- [ ] **Every number, status, identifier, and URL traced** to the fact sheet or flagged `TODO(verify)` — no invented timings, no upgraded statuses, no template install paths or clone URLs.
- [ ] **Support-matrix statuses quoted verbatim** from the measured source.
- [ ] **Deployment context and rendering target pinned** before writing; no constructs the target cannot render (e.g. LaTeX math).
- [ ] **Caveat consolidation diffed by semantics**, with direction-carrying rules preserved intact.
- [ ] **Exactly one document survives the review** — the draft is merged or the original replaced, never both left alive.
- [ ] **Signed off by all three identities: Technical Writer, Technical Lead, and Fact Auditor**.
