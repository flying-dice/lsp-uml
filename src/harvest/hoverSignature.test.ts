/**
 * `hoverSignature.ts` against **captured** hover payloads.
 *
 * Every string in {@link CAPTURED} was printed by a live tsserver inside
 * `@vscode/test-electron` (VS Code 1.135.0, built-in TypeScript language
 * features, `corpus/typescript`). The capture is reproducible:
 * `src/test/integration/hover.test.ts` re-measures the same members on every
 * `npm run test:integration` and fails if the shapes move, so these fixtures
 * cannot quietly rot into fiction — which is the failure mode
 * docs/04-research-lsp-capabilities.md §3 warns about for hover text.
 *
 * The non-tsserver cases at the bottom are labelled as such: they are the
 * *shapes the rules must survive*, not measurements, and none of them is
 * allowed to produce a confident-looking wrong answer.
 */

import { describe, expect, it } from 'vitest';

import type { PlainHover } from './hoverSignature';
import { MAX_SIGNATURE_LENGTH, cleanHoverSignature, firstCodeBlock, hoverMarkdown } from './hoverSignature';

// ---------------------------------------------------------------------------
// Captured payloads
// ---------------------------------------------------------------------------

/**
 * A tsserver hover is two markdown parts: the fenced signature, then the JSDoc
 * (empty string when the member has no doc comment). Reproduced verbatim,
 * leading newline and all.
 */
function captured(signature: string, doc = ''): readonly PlainHover[] {
  return [{ contents: [`\n\`\`\`typescript\n${signature}\n\`\`\`\n`, doc] }];
}

/** The signature line tsserver put inside the fence, per corpus member. */
const CAPTURED = {
  method: '(method) MediaItem.describe(): string',
  methodWithParams:
    '(method) LendingService.checkout(member: Member, itemId: string, today: Date): Loan | undefined',
  methodOnGeneric: '(method) Repository<T>.add(id: string, item: T): void',
  methodReturningGeneric: '(method) Repository<T>.get(id: string): T | undefined',
  documentedMethod: '(method) MediaItem.loanPeriodDays(): number',
  property: '(property) MediaItem.id: string',
  propertyOfType: '(property) Loan.item: MediaItem',
  privateField: '(property) Member.loans: Loan[]',
  genericProperty: '(property) Catalog.items: Repository<MediaItem>',
  constructor:
    'constructor MediaItem(id: string, title: string, year: number): MediaItem',
  constructorWithOptional:
    'constructor Loan(item: MediaItem, memberId: string, dueDate: Date, status?: LoanStatus): Loan',
  enumMember: '(enum member) LoanStatus.Active = "active"',
  // Hovering the *type* rather than a member — what a mis-aimed position gets.
  classDeclaration: 'class MediaItem',
} as const;

const JSDOC = 'How many days this item may be borrowed for.';

// ---------------------------------------------------------------------------

describe('hoverMarkdown', () => {
  it('joins every content part of every hover', () => {
    const markdown = hoverMarkdown(captured(CAPTURED.documentedMethod, JSDOC));
    expect(markdown).toContain(CAPTURED.documentedMethod);
    expect(markdown).toContain(JSDOC);
  });

  it('accepts the MarkedString form as well as MarkdownString', () => {
    expect(hoverMarkdown([{ contents: ['plain', { value: 'rich' }] }])).toBe('plain\nrich');
  });

  it('is empty for a server that answered with nothing', () => {
    expect(hoverMarkdown([])).toBe('');
  });
});

describe('firstCodeBlock', () => {
  it('takes the fence contents, not the fence', () => {
    expect(firstCodeBlock('```typescript\nclass Foo\n```')).toBe('class Foo\n');
  });

  it('takes the FIRST block when a server sends several', () => {
    expect(firstCodeBlock('```ts\nfirst\n```\ntext\n```ts\nsecond\n```')).toBe('first\n');
  });

  it('declines prose with no fence at all', () => {
    expect(firstCodeBlock('Delivers messages to members.')).toBeUndefined();
  });

  it('declines an empty fence', () => {
    expect(firstCodeBlock('```typescript\n\n```')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The measured tsserver shapes — one case per member kind
// ---------------------------------------------------------------------------

/** Run the whole pipeline the way the harvest adapter does. */
function clean(
  signature: string,
  name: string,
  kind: Parameters<typeof cleanHoverSignature>[0]['kind'],
  doc = '',
): string | undefined {
  return cleanHoverSignature({ hover: hoverMarkdown(captured(signature, doc)), name, kind });
}

describe('cleanHoverSignature on captured tsserver hovers', () => {
  it('turns a method hover into a bare signature', () => {
    expect(clean(CAPTURED.method, 'describe', 'method')).toBe('(): string');
  });

  it('keeps every parameter and the union return type', () => {
    expect(clean(CAPTURED.methodWithParams, 'checkout', 'method')).toBe(
      '(member: Member, itemId: string, today: Date): Loan | undefined',
    );
  });

  it('strips the type parameters that belong to the OWNER, not the member', () => {
    // `Repository<T>.` is the qualifier; `<T>` is not part of `add`'s signature.
    expect(clean(CAPTURED.methodOnGeneric, 'add', 'method')).toBe('(id: string, item: T): void');
    expect(clean(CAPTURED.methodReturningGeneric, 'get', 'method')).toBe(
      '(id: string): T | undefined',
    );
  });

  it('ignores the JSDoc that follows the fence', () => {
    expect(clean(CAPTURED.documentedMethod, 'loanPeriodDays', 'method', JSDOC)).toBe('(): number');
  });

  it('turns a property hover into a type annotation', () => {
    expect(clean(CAPTURED.property, 'id', 'property')).toBe(': string');
    expect(clean(CAPTURED.propertyOfType, 'item', 'property')).toBe(': MediaItem');
    expect(clean(CAPTURED.genericProperty, 'items', 'property')).toBe(': Repository<MediaItem>');
  });

  it('treats a private field the same — tsserver calls it a property too', () => {
    expect(clean(CAPTURED.privateField, 'loans', 'field')).toBe(': Loan[]');
  });

  it('anchors a constructor on its parameter list, since the hover names the type', () => {
    expect(clean(CAPTURED.constructor, 'constructor', 'constructor')).toBe(
      '(id: string, title: string, year: number): MediaItem',
    );
    expect(clean(CAPTURED.constructorWithOptional, 'constructor', 'constructor')).toBe(
      '(item: MediaItem, memberId: string, dueDate: Date, status?: LoanStatus): Loan',
    );
  });

  it('turns an enum member hover into its initialiser', () => {
    expect(clean(CAPTURED.enumMember, 'Active', 'enumMember')).toBe('= "active"');
  });

  it('never keeps the owner qualifier or the server’s kind label', () => {
    const owners = /MediaItem\.|Loan\.|Member\.|Catalog\.|LendingService\.|Repository<T>\.|LoanStatus\./;
    const labels = /^\((?:method|property|enum member)\)/;
    const cases: readonly [string, string, Parameters<typeof clean>[2]][] = [
      [CAPTURED.method, 'describe', 'method'],
      [CAPTURED.methodOnGeneric, 'add', 'method'],
      [CAPTURED.property, 'id', 'property'],
      [CAPTURED.privateField, 'loans', 'field'],
      [CAPTURED.enumMember, 'Active', 'enumMember'],
      [CAPTURED.constructor, 'constructor', 'constructor'],
    ];
    for (const [signature, name, kind] of cases) {
      const cleaned = clean(signature, name, kind) ?? '';
      expect(cleaned, signature).not.toMatch(owners);
      expect(cleaned, signature).not.toMatch(labels);
    }
  });
});

// ---------------------------------------------------------------------------
// Declining — the half that keeps the pass honest
// ---------------------------------------------------------------------------

describe('cleanHoverSignature declines rather than guessing', () => {
  it('declines a hover with no code block at all', () => {
    expect(
      cleanHoverSignature({
        hover: 'Delivers messages to members. Implemented in services/emailNotifier.',
        name: 'notify',
        kind: 'method',
      }),
    ).toBeUndefined();
  });

  it('declines an empty hover', () => {
    expect(cleanHoverSignature({ hover: '', name: 'notify', kind: 'method' })).toBeUndefined();
  });

  it('declines a hover that is about something else entirely', () => {
    // A mis-aimed position: the server answered about the enclosing class.
    expect(clean(CAPTURED.classDeclaration, 'describe', 'method')).toBeUndefined();
  });

  it('declines a constructor hover that is plainly an annotation', () => {
    // `(property) Foo.onDone: (x: number) => void` reaching the constructor
    // branch would otherwise yield a convincing `(x: number) => void`.
    expect(clean('(property) Foo.onDone: (x: number) => void', 'constructor', 'constructor')).toBeUndefined();
  });

  it('declines a signature longer than the cap instead of pasting a type dump', () => {
    const huge = `(property) Foo.bar: ${'A | '.repeat(MAX_SIGNATURE_LENGTH)}B`;
    expect(clean(huge, 'bar', 'property')).toBeUndefined();
  });

  it('does not mistake the member name inside a parameter list for the declaration', () => {
    // `id` appears twice; only the qualified one is the declaration.
    expect(clean('(method) Catalog.id(id: string): string', 'id', 'method')).toBe(
      '(id: string): string',
    );
  });

  it('keeps the right half when a method shares its owner’s name', () => {
    expect(clean('(method) Loan.loan(): Loan', 'loan', 'method')).toBe('(): Loan');
  });
});

// ---------------------------------------------------------------------------
// Shapes other servers produce. Not measurements — robustness cases.
// ---------------------------------------------------------------------------

describe('cleanHoverSignature on non-tsserver shapes', () => {
  const fence = (language: string, code: string): string => `\`\`\`${language}\n${code}\n\`\`\``;

  it('strips a keyword run when the qualifier is not dotted (rust-analyzer shape)', () => {
    expect(
      cleanHoverSignature({
        hover: fence('rust', 'pub fn describe(&self) -> String'),
        name: 'describe',
        kind: 'method',
      }),
    ).toBe('(&self) -> String');
  });

  it('keeps a whole code line it cannot tidy, as long as it names the member', () => {
    expect(
      cleanHoverSignature({
        hover: fence('go', 'func (b Book) Describe() string'),
        name: 'Describe',
        kind: 'method',
      }),
    ).toBe('() string');
    // A line naming the member but shaped like nothing we know survives whole.
    expect(
      cleanHoverSignature({
        hover: fence('java', 'public abstract String describe throws IOException'),
        name: 'describe',
        kind: 'method',
      }),
    ).toBe('public abstract String describe throws IOException');
  });

  it('folds a signature wrapped over several lines onto one', () => {
    expect(
      cleanHoverSignature({
        hover: fence(
          'typescript',
          '(method) LendingService.checkout(\n  member: Member,\n  itemId: string\n): Loan',
        ),
        name: 'checkout',
        kind: 'method',
      }),
    ).toBe('(member: Member, itemId: string): Loan');
  });

  it('keeps a getter’s annotation and drops the label', () => {
    expect(
      cleanHoverSignature({
        hover: fence('typescript', '(getter) Book.pageCount: number'),
        name: 'pageCount',
        kind: 'property',
      }),
    ).toBe(': number');
  });
});
