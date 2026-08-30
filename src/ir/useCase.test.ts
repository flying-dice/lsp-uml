import { describe, expect, it } from 'vitest';

import type { UseCase, UseCaseActor, UseCaseLink, UseCaseModel } from './useCase';
import {
  EMPTY_USE_CASE_CAPS,
  EXTERNAL_MODULE,
  contributingUrisOfUseCases,
  createUseCaseModel,
  danglingLinks,
  makeActorId,
  makeUseCaseId,
  orderedUseCaseModel,
} from './useCase';

const DOMAIN = 'file:///w/src/domain/member.ts';
const MEDIA = 'file:///w/src/domain/media.ts';
const AT = '2026-08-30T00:00:00.000Z';

function useCase(name: string, uri: string, callers: number): UseCase {
  return {
    id: makeUseCaseId(uri, name),
    name,
    location: { uri, range: { start: { line: 1, character: 2 }, end: { line: 3, character: 4 } } },
    externalCallerCount: callers,
  };
}

function actor(name: string): UseCaseActor {
  return { id: makeActorId(name), name };
}

function link(actorName: string, useCaseId: string, callSiteCount = 1): UseCaseLink {
  return { actorId: makeActorId(actorName), useCaseId, callSiteCount };
}

describe('identity', () => {
  it('spells a use-case id the way an entity id is spelled', () => {
    expect(makeUseCaseId(DOMAIN, 'Member.addLoan')).toBe(`${DOMAIN}#Member.addLoan`);
  });

  it('prefixes an actor id so a module path cannot collide with a use case', () => {
    expect(makeActorId('src/services')).toBe('module:src/services');
    expect(makeActorId(EXTERNAL_MODULE)).toBe('module:external');
  });
});

describe('createUseCaseModel', () => {
  it('fills in the IR version, an empty cap record and empty collections', () => {
    const model = createUseCaseModel({ boundary: { name: 'src/domain' }, meta: { generatedAt: AT } });
    expect(model.meta.irVersion).toBe('1');
    expect(model.meta.generatedAt).toBe(AT);
    expect(model.meta.caps).toEqual(EMPTY_USE_CASE_CAPS);
    expect(model.useCases).toEqual([]);
    expect(model.actors).toEqual([]);
    expect(model.links).toEqual([]);
  });

  it('defaults generatedAt to now when the caller does not pin it', () => {
    const before = Date.now();
    const model = createUseCaseModel({ boundary: { name: 'src' } });
    expect(Date.parse(model.meta.generatedAt)).toBeGreaterThanOrEqual(before - 1_000);
  });

  it('keeps the boundary uri when one was given, and omits it when not', () => {
    expect(
      createUseCaseModel({ boundary: { name: 'src/domain', uri: 'file:///w/src/domain' } }).boundary
        .uri,
    ).toBe('file:///w/src/domain');
    expect(createUseCaseModel({ boundary: { name: 'src/domain' } }).boundary.uri).toBeUndefined();
  });

  it('does not drop a link whose endpoints are missing — that is danglingLinks’ job to report', () => {
    const model = createUseCaseModel({
      boundary: { name: 'src/domain' },
      links: [link('src/services', 'nobody')],
    });
    expect(model.links).toHaveLength(1);
  });

  it('carries caps through verbatim', () => {
    const caps = {
      maxCallerLookups: 200,
      callablesFound: 31,
      callablesQueried: 31,
      callablesWithoutExternalCallers: 26,
    };
    expect(createUseCaseModel({ boundary: { name: 'x' }, meta: { caps } }).meta.caps).toEqual(caps);
  });
});

describe('provenance and declared names', () => {
  it('accepts a declared use case beside a derived one without either losing its identity', () => {
    const derived = useCase('Member.addLoan', DOMAIN, 1);
    const declared: UseCase = {
      ...useCase('LendingService.checkout', DOMAIN, 2),
      provenance: 'declared',
      declaredName: 'Check out a book',
    };
    const model = createUseCaseModel({
      boundary: { name: 'src/domain' },
      useCases: [derived, declared],
    });
    expect(model.useCases[0]?.provenance).toBeUndefined();
    expect(model.useCases[1]?.provenance).toBe('declared');
    // The derived name survives beside the authored one, so a reader can always
    // get back to the symbol (decision 17).
    expect(model.useCases[1]?.name).toBe('LendingService.checkout');
    expect(model.useCases[1]?.declaredName).toBe('Check out a book');
  });

  it('lets an actor carry the same pair', () => {
    const declared: UseCaseActor = {
      ...actor('src/services'),
      provenance: 'declared',
      declaredName: 'Member',
    };
    expect(declared.name).toBe('src/services');
    expect(declared.declaredName).toBe('Member');
  });
});

describe('orderedUseCaseModel', () => {
  const model: UseCaseModel = createUseCaseModel({
    boundary: { name: 'src/domain' },
    useCases: [
      useCase('Member.addLoan', DOMAIN, 1),
      useCase('MediaItem.describe', MEDIA, 3),
      useCase('MediaItem.loanPeriodDays', MEDIA, 1),
    ],
    actors: [actor('src/services'), actor('src/cli'), actor(EXTERNAL_MODULE)],
    links: [
      link('src/services', makeUseCaseId(DOMAIN, 'Member.addLoan')),
      link('src/cli', makeUseCaseId(MEDIA, 'MediaItem.describe'), 2),
      link('src/services', makeUseCaseId(MEDIA, 'MediaItem.describe')),
    ],
    meta: { generatedAt: AT },
  });

  const ordered = orderedUseCaseModel(model);

  it('sorts use cases by caller count first, then by name', () => {
    // `MediaItem.loanPeriodDays` before `Member.addLoan` on the tie: code-unit
    // order, where `Media` < `Membe` at the third character.
    expect(ordered.useCases.map((entry) => entry.name)).toEqual([
      'MediaItem.describe',
      'MediaItem.loanPeriodDays',
      'Member.addLoan',
    ]);
  });

  it('sorts actors by name, code-unit order', () => {
    expect(ordered.actors.map((entry) => entry.name)).toEqual([
      'external',
      'src/cli',
      'src/services',
    ]);
  });

  it('sorts links by their endpoints’ places in those two orders', () => {
    expect(ordered.links.map((entry) => `${entry.actorId} -> ${entry.useCaseId}`)).toEqual([
      `module:src/cli -> ${makeUseCaseId(MEDIA, 'MediaItem.describe')}`,
      `module:src/services -> ${makeUseCaseId(MEDIA, 'MediaItem.describe')}`,
      `module:src/services -> ${makeUseCaseId(DOMAIN, 'Member.addLoan')}`,
    ]);
  });

  it('is stable — ordering an ordered model changes nothing', () => {
    expect(orderedUseCaseModel(ordered)).toEqual(ordered);
  });

  it('leaves the boundary, meta and every count untouched', () => {
    expect(ordered.boundary).toEqual(model.boundary);
    expect(ordered.meta).toEqual(model.meta);
    expect(ordered.links.map((entry) => entry.callSiteCount).sort()).toEqual([1, 1, 2]);
  });

  it('puts a dangling link last rather than dropping it', () => {
    const withGhost = orderedUseCaseModel(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [useCase('Member.addLoan', DOMAIN, 1)],
        actors: [actor('src/services')],
        links: [
          link('src/ghost', 'ghost'),
          link('src/services', makeUseCaseId(DOMAIN, 'Member.addLoan')),
        ],
      }),
    );
    expect(withGhost.links).toHaveLength(2);
    expect(withGhost.links[1]?.actorId).toBe('module:src/ghost');
  });
});

describe('danglingLinks', () => {
  it('is empty for a model whose links resolve', () => {
    expect(
      danglingLinks(
        createUseCaseModel({
          boundary: { name: 'src/domain' },
          useCases: [useCase('Member.addLoan', DOMAIN, 1)],
          actors: [actor('src/services')],
          links: [link('src/services', makeUseCaseId(DOMAIN, 'Member.addLoan'))],
        }),
      ),
    ).toEqual([]);
  });

  it('reports a link with an unknown actor, an unknown use case, or both', () => {
    const found = danglingLinks(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [useCase('Member.addLoan', DOMAIN, 1)],
        actors: [actor('src/services')],
        links: [
          link('src/ghost', makeUseCaseId(DOMAIN, 'Member.addLoan')),
          link('src/services', 'ghost'),
          link('src/ghost', 'ghost'),
        ],
      }),
    );
    expect(found).toHaveLength(3);
  });
});

describe('contributingUrisOfUseCases', () => {
  it('lists each use case’s file once', () => {
    const uris = contributingUrisOfUseCases(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [
          useCase('Member.addLoan', DOMAIN, 1),
          useCase('MediaItem.describe', MEDIA, 1),
          useCase('MediaItem.loanPeriodDays', MEDIA, 1),
        ],
      }),
    );
    expect([...uris].sort()).toEqual([MEDIA, DOMAIN].sort());
  });

  it('does not list actor directories, which no saved file can ever match', () => {
    const uris = contributingUrisOfUseCases(
      createUseCaseModel({
        boundary: { name: 'src/domain' },
        useCases: [useCase('Member.addLoan', DOMAIN, 1)],
        actors: [
          {
            ...actor('src/services'),
            location: {
              uri: 'file:///w/src/services',
              range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
            },
          },
        ],
      }),
    );
    expect(uris).toEqual([DOMAIN]);
  });

  it('is empty for a model with no use cases', () => {
    expect(contributingUrisOfUseCases(createUseCaseModel({ boundary: { name: 'src' } }))).toEqual([]);
  });
});
