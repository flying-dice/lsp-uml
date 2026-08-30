---
column: backlog
labels: [backend]
priority: med
updatedAt: 2026-08-30T16:40:00.000Z
---
# Docstring annotations: @usecase / @actor / @activity tags

Product owner: where derived views fall short, developers can declare diagram semantics in docstrings — e.g. JSDoc/Javadoc `@usecase("Checkout a book")`, `@actor("Member")`, `@activity("Validate loan")`. Reading declared tags is explicit author metadata, not inference, so it is compatible with the zero-parser rule; the hover payload's doc-comment part (measured in card 29, decisions/15) is the sanctioned channel. Cards 34/35 shaped their IR/emitters with provenance seams ('derived' | 'declared') so this lands without breaking changes.

## Checklist

- [ ] Decision: annotation grammar (tag names, quoting, multi-tag), per-language docstring conventions, and precedence over derived data
- [ ] Extraction from the hover doc part (conservative: unrecognized shapes ignored), bounded like the signature pass
- [ ] Use-case view honors @usecase/@actor declarations; activity view honors @activity labels
- [ ] Corpus fixtures gain annotated examples per language; matrix rows assert extraction where the server surfaces doc comments
- [ ] Docs + feature-spec updates; gallery shot if it earns one
