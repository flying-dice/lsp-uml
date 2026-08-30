/**
 * Hover markdown → a display-only member signature.
 *
 * Pure: **no `vscode` import**, no I/O, no async — the same reason
 * `mapSymbols.ts` is pure. Every rule below is exercised in
 * `hoverSignature.test.ts` against hover strings *captured from a live
 * tsserver* (`src/test/integration/hover.test.ts` prints them; the fixtures are
 * copies of that output, not inventions).
 *
 * ## The zero-parser rule still holds, absolutely
 *
 * decisions/15-hover-display-signatures.md: the string this module produces is
 * **display text**. It is written to `UmlMember.detail`, which
 * docs/07-ir-reference.md already defines as display-only, and it must never
 * influence a relationship, a member kind, an entity kind, or a completeness
 * level. Nothing in `src/` reads `detail` other than the two renderers, and both
 * only print it. What is happening here is string *tidying* for a label — not
 * type extraction. The moment an edge depends on it, the rule is broken.
 *
 * ## Measured shapes (tsserver, VS Code 1.135.0, corpus/typescript)
 *
 * A tsserver hover is two markdown parts: a ```typescript fence holding one
 * signature, then the JSDoc (often empty). Inside the fence:
 *
 * | member       | code line                                                            |
 * | ------------ | -------------------------------------------------------------------- |
 * | method       | `(method) MediaItem.describe(): string`                               |
 * | method (gen) | `(method) Repository<T>.add(id: string, item: T): void`               |
 * | property     | `(property) Loan.item: MediaItem`                                     |
 * | field        | `(property) Member.loans: Loan[]` — tsserver says *property* for both |
 * | constructor  | `constructor Loan(item: MediaItem, memberId: string, ...): Loan`      |
 * | enum member  | `(enum member) LoanStatus.Active = "active"`                          |
 *
 * The two jobs are therefore: drop the `(kind)` label the server prefixes, and
 * drop the `Owner.` qualifier — a member row already sits inside its owner's
 * box and already shows its own name, so `MediaItem.describe` printed on
 * `MediaItem`'s `describe` row is three redundancies deep.
 *
 * ## Conservatism
 *
 * Every step can decline. A hover with no code fence, a code line that never
 * mentions the member, a signature longer than {@link MAX_SIGNATURE_LENGTH} —
 * each yields `undefined`, and the member keeps the bare name it has today. The
 * only lossy fallback is "return the whole code line", which is safe because a
 * fenced code block *is* code by construction. Garbage is never emitted; the
 * worst case is the status quo.
 */

import type { MemberKind } from '../ir';

/**
 * Anything longer is not a signature — it is a server dumping a type body, an
 * expanded conditional type, or a doc comment that escaped its fence. Declining
 * is better than putting 900 characters on one member row.
 */
export const MAX_SIGNATURE_LENGTH = 500;

/**
 * The `(method)`, `(property)`, `(enum member)`, `(getter)`, `(alias)` … label
 * servers prefix onto a hover signature.
 *
 * Deliberately narrow: lowercase words and spaces only. A real parameter list
 * (`(id: string)`) contains a `:` or an uppercase letter and therefore cannot
 * match, which is what stops this from eating the signature it is meant to
 * introduce.
 */
const KIND_LABEL = /^\((?<label>[a-z][a-z ]{0,29})\)\s*/;

/** Keywords a server may put in front of a constructor signature. */
const CONSTRUCTOR_KEYWORD = /^(?:constructor|new)\s+/;

/**
 * A character that may sit immediately before the member's name: the end of a
 * qualifier (`MediaItem.describe`, `Repository<T>.add`, C++'s `Foo::bar`) or a
 * keyword run (`pub fn describe`). Nothing else, so a name appearing *inside* a
 * parameter list cannot be mistaken for the member itself.
 */
const BEFORE_NAME = new Set(['.', ':', '>', ' ']);

/**
 * A character that may follow it: the start of a parameter list, a type
 * annotation, a type-parameter list, an initialiser, or an optional/definite
 * marker. If none of these follows, the match is a coincidence.
 */
const AFTER_NAME = new Set(['(', ':', '<', '=', '?', '!']);

/**
 * `vscode.Hover` reduced to plain data — a `vscode.Hover` is structurally
 * assignable to it, so the adapter passes provider output straight through and
 * this module keeps its `vscode`-free promise (same trick as
 * {@link PlainDocumentSymbol} in `mapSymbols.ts`).
 */
export interface PlainHover {
  readonly contents: readonly (string | { readonly value: string })[];
}

/**
 * Flatten a hover response to one markdown string.
 *
 * tsserver answers with two parts — the fenced signature, then the JSDoc — and
 * other servers split differently, so the parts are simply joined and the fence
 * is located wherever it lands.
 */
export function hoverMarkdown(hovers: readonly PlainHover[]): string {
  const parts: string[] = [];
  for (const hover of hovers) {
    for (const content of hover.contents) {
      parts.push(typeof content === 'string' ? content : content.value);
    }
  }
  return parts.join('\n');
}

export interface HoverSignatureInput {
  /**
   * The hover's markdown, already flattened to one string. Multiple hover parts
   * should be joined with a newline; the fence is found wherever it lands.
   */
  readonly hover: string;
  /** The member's own name, from `DocumentSymbol.name`. */
  readonly name: string;
  readonly kind: MemberKind;
}

/**
 * Turn one hover payload into member `detail`, or `undefined` when the hover
 * does not confidently describe this member.
 *
 * The result is meant to read *after* the member name, matching what jdtls
 * already puts in `DocumentSymbol.detail` (`: Optional<Loan>`) and what the
 * renderers already expect: `(args): Return` for callables, `: Type` for
 * values, `= value` for enum constants.
 */
export function cleanHoverSignature(input: HoverSignatureInput): string | undefined {
  const code = firstCodeBlock(input.hover);
  if (code === undefined) {
    return undefined;
  }

  const line = collapse(code);
  if (line === '' || line.length > MAX_SIGNATURE_LENGTH) {
    return undefined;
  }

  const body = line.replace(KIND_LABEL, '');
  if (body === '') {
    return undefined;
  }

  if (input.kind === 'constructor') {
    return constructorSignature(body);
  }

  const stripped = stripQualifier(body, input.name);
  if (stripped !== undefined) {
    return stripped;
  }

  /*
   * Last resort: hand back the whole code line.
   *
   * Only when it actually names the member — a hover that talks about something
   * else entirely (a mis-aimed position, a server answering about the enclosing
   * type) must not be presented as this member's signature. A code line that
   * *does* name it is still honest display text, just less tidy: rust-analyzer's
   * `pub fn describe(&self) -> String` lands here.
   */
  return body.includes(input.name) ? body : undefined;
}

/**
 * A constructor hover names the *type*, not the member: tsserver answers
 * `constructor Loan(item: MediaItem, …): Loan` for a member whose
 * `DocumentSymbol.name` is the word `constructor`. So the qualifier rule cannot
 * apply, and the parameter list is the anchor instead.
 *
 * The `:` guard rejects a hover that is plainly an annotation rather than a
 * constructor (`(property) Foo.bar: (x: number) => void`) — a mis-aimed
 * position would otherwise produce a convincing-looking lie.
 */
function constructorSignature(body: string): string | undefined {
  const withoutKeyword = body.replace(CONSTRUCTOR_KEYWORD, '');
  const at = withoutKeyword.indexOf('(');
  if (at === -1 || withoutKeyword.slice(0, at).includes(':')) {
    return undefined;
  }
  const rest = withoutKeyword.slice(at).trim();
  return rest === '' ? undefined : rest;
}

/**
 * Drop everything up to and including the member's own name, keeping the
 * signature from the parameter list, the type annotation or the initialiser on.
 *
 * The **last** qualifying occurrence wins, so a method whose owner shares its
 * name (`class Loan { loan(): Loan }`) keeps the right half. Returns
 * `undefined` when no occurrence is bracketed the way a declaration is — the
 * caller then falls back rather than cutting the string at a coincidence.
 */
function stripQualifier(body: string, name: string): string | undefined {
  if (name === '') {
    return undefined;
  }
  let at = body.lastIndexOf(name);
  while (at !== -1) {
    const before = at === 0 ? undefined : body[at - 1];
    // Skip the spaces a server may leave before an initialiser: tsserver writes
    // `LoanStatus.Active = "active"`, so the character that decides whether this
    // is a declaration is the next *non-space* one.
    let afterAt = at + name.length;
    while (body[afterAt] === ' ') {
      afterAt += 1;
    }
    const after = body[afterAt];
    const bracketed =
      (before === undefined || BEFORE_NAME.has(before)) &&
      after !== undefined &&
      AFTER_NAME.has(after);
    if (bracketed) {
      const rest = body.slice(afterAt).trim();
      if (rest !== '') {
        return rest;
      }
    }
    // `lastIndexOf(name, -1)` clamps its start index to 0 and would find the
    // same match forever, so index 0 is where the walk ends, not where it wraps.
    if (at === 0) {
      break;
    }
    at = body.lastIndexOf(name, at - 1);
  }
  return undefined;
}

/**
 * The contents of the first fenced code block, or `undefined` if the markdown
 * has none.
 *
 * No fence means no signature we are willing to trust: a prose-only hover (a
 * bare doc comment, a "loading…" placeholder) would otherwise be pasted onto a
 * member row as though it were a type.
 */
export function firstCodeBlock(markdown: string): string | undefined {
  const match = /```[^\n]*\n(?<code>[\s\S]*?)```/.exec(markdown);
  const code = match?.groups?.['code'];
  return code === undefined || code.trim() === '' ? undefined : code;
}

/**
 * One line, single-spaced. Servers wrap long signatures across several lines
 * inside the fence, and a newline in `detail` would end a PlantUML statement
 * early (src/render/plantuml/text.ts sanitizes again, but the IR should not
 * carry the hazard in the first place).
 *
 * The bracket pass tidies the artefact of that wrapping: a signature broken
 * after its opening paren collapses to `checkout( member: Member )`, and the
 * stray padding is noise no server meant to emit.
 */
function collapse(code: string): string {
  return code
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}
