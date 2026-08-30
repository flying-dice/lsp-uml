/**
 * Story fixtures for the sequence view: `CallGraph`s shaped like a real walk.
 *
 * Same rule as `./fixtures.ts` — everything here is the library-lending domain
 * `corpus/` mirrors in six languages (docs/06-test-corpus.md), so a story is a
 * picture of something `npm run test:matrix` really harvests rather than an
 * invented shape that happens to exercise the markup.
 *
 * The walk these mimic is the one the TypeScript corpus produces for
 * `LendingService.checkout`: it asks the catalogue to find the item, the
 * catalogue reads its store, the loan is created and saved, and the member is
 * notified. `CHECKOUT_GRAPH` is that at full depth; the others are the same
 * collaboration seen through each of the honesty markers `decisions/08` defines
 * — truncated at the depth limit, recursive, external, and empty.
 *
 * Ids are built with the real `makeParticipantId`/`makeCallNodeId` so they have
 * the exact `<uri>#<container>.<symbol>@<line>:<char>` shape the host parses and
 * merges on — a fixture with a hand-typed id would let an id-format regression
 * through.
 */

import {
  createCallGraph,
  makeCallNodeId,
  makeExternalParticipantId,
  makeParticipantId,
} from '../../../../src/ir';
import type {
  Call,
  CallGraph,
  CallNode,
  CallParticipant,
  SourceLocation,
} from '../../../../src/ir';

const ROOT = 'file:///work/corpus/typescript/src';

export const SERVICE_URI = `${ROOT}/services/lendingService.ts`;
export const CATALOG_URI = `${ROOT}/services/catalog.ts`;
export const LOAN_URI = `${ROOT}/domain/loan.ts`;
export const NOTIFIER_URI = `${ROOT}/domain/notifier.ts`;

export function at(uri: string, line: number, length = 8): SourceLocation {
  return {
    uri,
    range: { start: { line, character: 2 }, end: { line, character: 2 + length } },
  };
}

// ---------------------------------------------------------------------------
// Lifelines
// ---------------------------------------------------------------------------

export const SERVICE = makeParticipantId(SERVICE_URI, 'LendingService');
export const CATALOG = makeParticipantId(CATALOG_URI, 'Catalog');
export const STORE = makeParticipantId(CATALOG_URI, 'ItemStore');
export const LOAN = makeParticipantId(LOAN_URI, 'Loan');
export const NOTIFIER = makeParticipantId(NOTIFIER_URI, 'Notifier');
export const DATE = makeExternalParticipantId('Date');

function entityParticipant(id: string, name: string, uri: string, line: number): CallParticipant {
  return { id, name, kind: 'entity', location: at(uri, line, name.length), isExternal: false };
}

export const PARTICIPANTS: readonly CallParticipant[] = [
  entityParticipant(SERVICE, 'LendingService', SERVICE_URI, 4),
  entityParticipant(CATALOG, 'Catalog', CATALOG_URI, 3),
  entityParticipant(STORE, 'ItemStore', CATALOG_URI, 30),
  entityParticipant(LOAN, 'Loan', LOAN_URI, 6),
  entityParticipant(NOTIFIER, 'Notifier', NOTIFIER_URI, 2),
];

export const EXTERNAL_DATE: CallParticipant = {
  id: DATE,
  name: 'Date',
  kind: 'external',
  isExternal: true,
};

// ---------------------------------------------------------------------------
// Callables
// ---------------------------------------------------------------------------

function callable(
  participantId: string,
  name: string,
  uri: string,
  line: number,
  isExternal = false,
): CallNode {
  const location = at(uri, line, name.length);
  return {
    id: makeCallNodeId(participantId, name, location),
    participantId,
    symbolName: name,
    location,
    isExternal,
  };
}

export const CHECKOUT = callable(SERVICE, 'checkout', SERVICE_URI, 12);
export const FIND = callable(CATALOG, 'find', CATALOG_URI, 9);
export const GET = callable(STORE, 'get', CATALOG_URI, 34);
export const CREATE_LOAN = callable(LOAN, 'create', LOAN_URI, 18);
export const DUE_DATE = callable(LOAN, 'dueDate', LOAN_URI, 27);
export const NOTIFY = callable(NOTIFIER, 'notify', NOTIFIER_URI, 8);
export const SET_DATE = callable(DATE, 'setDate', 'file:///lib/lib.es5.d.ts', 900, true);
/**
 * Two long names on `Loan` — the shape that broke card 33: half of
 * `«recursive» reconcileOutstandingLoans()` is far wider than the loop it used
 * to be centred on, so the label ran back under its own activation bar.
 */
export const RECONCILE = callable(LOAN, 'reconcileOutstandingLoans', LOAN_URI, 31);
export const RECALCULATE = callable(LOAN, 'recalculateAccruedFines', LOAN_URI, 44);

export const NODES: readonly CallNode[] = [
  CHECKOUT,
  FIND,
  GET,
  CREATE_LOAN,
  DUE_DATE,
  NOTIFY,
];

// ---------------------------------------------------------------------------
// Graphs
// ---------------------------------------------------------------------------

function message(
  from: CallNode,
  to: CallNode,
  depth: number,
  order: number,
  site: SourceLocation,
  marker?: Call['marker'],
): Call {
  return {
    from: from.id,
    to: to.id,
    depth,
    order,
    callSite: site,
    ...(marker === undefined ? {} : { marker }),
  };
}

function graph(
  calls: readonly Call[],
  options: {
    readonly participants?: readonly CallParticipant[];
    readonly nodes?: readonly CallNode[];
    readonly maxDepth?: number;
    readonly notes?: readonly string[];
    readonly includeExternal?: boolean;
  } = {},
): CallGraph {
  return createCallGraph({
    root: CHECKOUT.id,
    participants: options.participants ?? PARTICIPANTS,
    nodes: options.nodes ?? NODES,
    calls,
    meta: {
      generatedAt: '2026-08-30T09:00:00.000Z',
      maxDepth: options.maxDepth ?? 3,
      includeExternal: options.includeExternal ?? false,
      ...(options.notes === undefined ? {} : { notes: options.notes }),
    },
  });
}

/**
 * The full collaboration, three levels deep:
 * `checkout → find → get`, `checkout → Loan.create → dueDate`,
 * `checkout → notify`.
 */
export const CHECKOUT_GRAPH: CallGraph = graph([
  message(CHECKOUT, FIND, 1, 0, at(SERVICE_URI, 14)),
  message(FIND, GET, 2, 1, at(CATALOG_URI, 11)),
  message(CHECKOUT, CREATE_LOAN, 1, 2, at(SERVICE_URI, 17)),
  message(CREATE_LOAN, DUE_DATE, 2, 3, at(LOAN_URI, 21)),
  message(CHECKOUT, NOTIFY, 1, 4, at(SERVICE_URI, 19)),
]);

/**
 * The same walk stopped at depth 1: three messages, two of them marked
 * truncated, and the `＋` affordance on each of those.
 */
export const TRUNCATED_GRAPH: CallGraph = graph(
  [
    message(CHECKOUT, FIND, 1, 0, at(SERVICE_URI, 14), 'truncated'),
    message(CHECKOUT, CREATE_LOAN, 1, 1, at(SERVICE_URI, 17), 'truncated'),
    message(CHECKOUT, NOTIFY, 1, 2, at(SERVICE_URI, 19)),
  ],
  { maxDepth: 1 },
);

/**
 * `TRUNCATED_GRAPH` after the user expanded `Catalog.find` — what
 * `mergeCallGraphs` produces, and therefore what the canvas redraws: the new
 * message is nested under its own caller, `Loan.create` is still truncated, and
 * the lifeline columns have not moved.
 */
export const EXPANDED_GRAPH: CallGraph = graph(
  [
    message(CHECKOUT, FIND, 1, 0, at(SERVICE_URI, 14)),
    message(FIND, GET, 2, 1, at(CATALOG_URI, 11)),
    message(CHECKOUT, CREATE_LOAN, 1, 2, at(SERVICE_URI, 17), 'truncated'),
    message(CHECKOUT, NOTIFY, 1, 3, at(SERVICE_URI, 19)),
  ],
  { maxDepth: 2 },
);

/**
 * `Loan.dueDate` calls itself. The self-message is drawn once, annotated
 * «recursive», and never expanded — features/generate-sequence-diagram.feature.
 */
export const RECURSIVE_GRAPH: CallGraph = graph([
  message(CHECKOUT, CREATE_LOAN, 1, 0, at(SERVICE_URI, 17)),
  message(CREATE_LOAN, DUE_DATE, 2, 1, at(LOAN_URI, 21)),
  message(DUE_DATE, DUE_DATE, 3, 2, at(LOAN_URI, 29), 'recursion'),
]);

/**
 * The same recursion with a *long* name, and a truncated self-call above it —
 * the case that clipped its own label under its activation bar
 * (boards/project-backlog/33). Both self-messages carry a badge as well as a
 * name, because the badge is the part the width estimate used to miss.
 */
export const LONG_SELF_CALL_GRAPH: CallGraph = graph(
  [
    message(CHECKOUT, CREATE_LOAN, 1, 0, at(SERVICE_URI, 17)),
    message(CREATE_LOAN, RECONCILE, 2, 1, at(LOAN_URI, 21)),
    message(RECONCILE, RECONCILE, 3, 2, at(LOAN_URI, 33), 'recursion'),
    message(RECONCILE, RECALCULATE, 3, 3, at(LOAN_URI, 36), 'truncated'),
  ],
  { nodes: [...NODES, RECONCILE, RECALCULATE], maxDepth: 3 },
);

/**
 * With `lsp-uml.sequence.includeExternal` on: `Date.setDate` is kept, badged
 * `«external»`, and offers no expansion — there is no source of ours to walk.
 */
export const EXTERNAL_GRAPH: CallGraph = graph(
  [
    message(CHECKOUT, CREATE_LOAN, 1, 0, at(SERVICE_URI, 17)),
    message(CREATE_LOAN, DUE_DATE, 2, 1, at(LOAN_URI, 21)),
    message(DUE_DATE, SET_DATE, 3, 2, at(LOAN_URI, 30), 'truncated'),
  ],
  {
    participants: [...PARTICIPANTS, EXTERNAL_DATE],
    nodes: [...NODES, SET_DATE],
    includeExternal: true,
  },
);

/** A leaf callable: a real answer, and one the view has to say out loud. */
export const EMPTY_GRAPH: CallGraph = graph([], {
  participants: [PARTICIPANTS[0] as CallParticipant],
  nodes: [CHECKOUT],
});

/** A degraded walk that stopped early and said why. */
export const CANCELLED_GRAPH: CallGraph = graph(
  [message(CHECKOUT, FIND, 1, 0, at(SERVICE_URI, 14), 'truncated')],
  {
    maxDepth: 1,
    notes: ['The call walk was cancelled; this diagram is incomplete.'],
  },
);
