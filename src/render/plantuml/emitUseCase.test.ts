import { describe, expect, it } from 'vitest';

import type { UseCase, UseCaseActor, UseCaseLink, UseCaseModel } from '../../ir';
import { createUseCaseModel, makeActorId, makeUseCaseId } from '../../ir';

import { emitUseCaseDiagram } from './emitUseCase';

const ROOT = 'file:///w/corpus/typescript';
const MEMBER = `${ROOT}/src/domain/member.ts`;
const MEDIA = `${ROOT}/src/domain/media.ts`;
const AT = '2026-08-30T00:00:00.000Z';

function useCase(name: string, uri: string, callers: number, extra: Partial<UseCase> = {}): UseCase {
  return {
    id: makeUseCaseId(uri, name),
    name,
    location: { uri, range: { start: { line: 1, character: 0 }, end: { line: 3, character: 1 } } },
    externalCallerCount: callers,
    ...extra,
  };
}

function actor(name: string, extra: Partial<UseCaseActor> = {}): UseCaseActor {
  return { id: makeActorId(name), name, ...extra };
}

function link(actorName: string, useCaseId: string, callSiteCount = 1): UseCaseLink {
  return { actorId: makeActorId(actorName), useCaseId, callSiteCount };
}

const CAPS = {
  maxCallerLookups: 200,
  callablesFound: 9,
  callablesQueried: 9,
  callablesWithoutExternalCallers: 4,
};

/** The corpus shape: one boundary, one actor, the calls that really exist. */
const CORPUS: UseCaseModel = createUseCaseModel({
  boundary: { name: 'src/domain', uri: `${ROOT}/src/domain` },
  useCases: [
    useCase('MediaItem.describe', MEDIA, 1),
    useCase('MediaItem.loanPeriodDays', MEDIA, 1),
    useCase('Member.addLoan', MEMBER, 1),
  ],
  actors: [actor('src/services')],
  links: [
    link('src/services', makeUseCaseId(MEDIA, 'MediaItem.describe')),
    link('src/services', makeUseCaseId(MEDIA, 'MediaItem.loanPeriodDays'), 2),
    link('src/services', makeUseCaseId(MEMBER, 'Member.addLoan')),
  ],
  meta: { generatedAt: AT, caps: CAPS, notes: ['4 scanned callable(s) had no caller outside.'] },
});

describe('emitUseCaseDiagram', () => {
  const source = emitUseCaseDiagram(CORPUS, { title: 'src/domain — derived use-case view' });

  it('is a whole document, wrapper and trailing newline included', () => {
    expect(source.startsWith('@startuml\n')).toBe(true);
    expect(source.endsWith('@enduml\n')).toBe(true);
  });

  it('renders the corpus boundary exactly', () => {
    expect(source).toBe(
      [
        '@startuml',
        'title src/domain — derived use-case view',
        '',
        'skinparam shadowing false',
        'skinparam defaultFontName Sans-Serif',
        'skinparam packageStyle rectangle',
        'left to right direction',
        '',
        'actor "src/services" as actor_src_services',
        '',
        'rectangle "src/domain" {',
        '  usecase "MediaItem.describe" as uc_MediaItem_describe',
        '  usecase "MediaItem.loanPeriodDays" as uc_MediaItem_loanPeriodDays',
        '  usecase "Member.addLoan" as uc_Member_addLoan',
        '}',
        '',
        'actor_src_services --> uc_MediaItem_describe',
        'actor_src_services --> uc_MediaItem_loanPeriodDays : x2',
        'actor_src_services --> uc_Member_addLoan',
        '',
        'legend',
        'A derived use-case view, not a requirements model:',
        'an actor here is a calling module, never a person or an external system,',
        'and a use case is a callable that receives calls from outside this folder.',
        'Only calls a static call hierarchy can see are counted.',
        '',
        'Partial data — this view is not a complete picture:',
        '* 4 scanned callable(s) had no caller outside.',
        'endlegend',
        '@enduml',
        '',
      ].join('\n'),
    );
  });

  it('labels an arrow only when there is more than one call site', () => {
    const arrows = source.split('\n').filter((line) => line.includes('-->'));
    expect(arrows.filter((line) => line.includes(' : x'))).toEqual([
      'actor_src_services --> uc_MediaItem_loanPeriodDays : x2',
    ]);
  });

  it('carries the standing caveat whether or not the harvest had anything to report', () => {
    const clean = emitUseCaseDiagram(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [useCase('Member.addLoan', MEMBER, 1)],
        actors: [actor('src/services')],
        links: [link('src/services', makeUseCaseId(MEMBER, 'Member.addLoan'))],
        meta: { generatedAt: AT },
      }),
    );
    expect(clean).toContain('an actor here is a calling module, never a person');
    expect(clean).toContain('Only calls a static call hierarchy can see are counted.');
    expect(clean).not.toContain('Partial data');
  });

  it('omits the title line entirely when no title is given', () => {
    expect(emitUseCaseDiagram(CORPUS).split('\n')[1]).toBe('');
  });
});

describe('ordering', () => {
  it('re-derives the model order, so a scrambled model still renders stably', () => {
    const scrambled = createUseCaseModel({
      boundary: { name: 'src/domain' },
      useCases: [
        useCase('Member.addLoan', MEMBER, 1),
        useCase('MediaItem.describe', MEDIA, 3),
      ],
      actors: [actor('src/services'), actor('src/cli')],
      links: [
        link('src/services', makeUseCaseId(MEMBER, 'Member.addLoan')),
        link('src/cli', makeUseCaseId(MEDIA, 'MediaItem.describe')),
      ],
      meta: { generatedAt: AT },
    });
    const lines = emitUseCaseDiagram(scrambled).split('\n');
    expect(lines.filter((line) => line.startsWith('actor '))).toEqual([
      'actor "src/cli" as actor_src_cli',
      'actor "src/services" as actor_src_services',
    ]);
    // The busiest part of the surface reads first.
    expect(lines.filter((line) => line.includes('usecase '))).toEqual([
      '  usecase "MediaItem.describe" as uc_MediaItem_describe',
      '  usecase "Member.addLoan" as uc_Member_addLoan',
    ]);
  });
});

describe('the empty boundary', () => {
  const empty = emitUseCaseDiagram(
    createUseCaseModel({
      boundary: { name: 'src/services' },
      meta: {
        generatedAt: AT,
        caps: { ...CAPS, callablesWithoutExternalCallers: 9 },
        notes: ['9 scanned callable(s) had no caller outside the boundary.'],
      },
    }),
    { title: 'src/services' },
  );

  it('still draws the boundary, boxless, rather than an empty rectangle body', () => {
    expect(empty).toContain('rectangle "src/services"');
    expect(empty).not.toContain('rectangle "src/services" {');
  });

  it('says in the legend that nothing was found calling in', () => {
    expect(empty).toContain('Nothing outside src/services was found calling into it.');
  });

  it('emits no actor and no arrow', () => {
    expect(empty).not.toContain('actor "');
    expect(empty).not.toContain('-->');
  });
});

describe('hostile input', () => {
  it('strips quotes, braces and newlines from every label', () => {
    const source = emitUseCaseDiagram(
      createUseCaseModel({
        boundary: { name: 'src/{weird}\n"scope"' },
        useCases: [useCase('Weird."quoted".{braced}', MEMBER, 1)],
        actors: [actor('src/a "b" {c}')],
        links: [link('src/a "b" {c}', makeUseCaseId(MEMBER, 'Weird."quoted".{braced}'))],
        meta: { generatedAt: AT, notes: ['A note with "quotes", {braces} and a -- dash.'] },
      }),
    );
    expect(source).not.toMatch(/[{}]"/);
    expect(source).toContain(`actor "src/a 'b' c" as`);
    // Braces are removed, their contents kept: a `}` would close the rectangle
    // body early, but `braced` is a real part of the symbol's name.
    expect(source).toContain(`usecase "Weird.'quoted'.braced" as`);
    // The newline collapsed to a space rather than ending the statement.
    expect(source).toContain(`rectangle "src/weird 'scope'"`);
    // A `--` in a note is text, not an arrow: it lives inside the legend body.
    expect(source).toContain("* A note with 'quotes', braces and a -- dash.");
  });

  it('gives colliding names distinct aliases', () => {
    const source = emitUseCaseDiagram(
      createUseCaseModel({
        boundary: { name: 'src' },
        useCases: [
          useCase('A.b', MEMBER, 1),
          useCase('A.b', MEDIA, 1),
        ],
        actors: [actor('x/y'), actor('x.y')],
        meta: { generatedAt: AT },
      }),
    );
    const aliases = [...source.matchAll(/ as (\S+)$/gmu)].map((match) => match[1]);
    expect(new Set(aliases).size).toBe(aliases.length);
  });

  it('comments out a link whose endpoint the model does not contain', () => {
    const source = emitUseCaseDiagram(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [useCase('Member.addLoan', MEMBER, 1)],
        actors: [actor('src/services')],
        links: [
          link('src/services', makeUseCaseId(MEMBER, 'Member.addLoan')),
          link('src/ghost', 'ghost'),
        ],
        meta: { generatedAt: AT },
      }),
    );
    expect(source).toContain("' link omitted: module:src/ghost -> ghost");
    expect(source).toContain('actor_src_services --> uc_Member_addLoan');
  });
});

describe('room for authored annotations', () => {
  it('shows a declared name beside the derived one, never instead of it', () => {
    const source = emitUseCaseDiagram(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [
          useCase('Member.addLoan', MEMBER, 1, {
            provenance: 'declared',
            declaredName: 'Check out a book',
          }),
        ],
        actors: [actor('src/services', { provenance: 'declared', declaredName: 'Librarian' })],
        links: [link('src/services', makeUseCaseId(MEMBER, 'Member.addLoan'))],
        meta: { generatedAt: AT },
      }),
    );
    expect(source).toContain('usecase "Check out a book (Member.addLoan)"');
    expect(source).toContain('actor "Librarian (src/services)"');
  });
});
