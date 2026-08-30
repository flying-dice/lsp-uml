/**
 * When is a language server *ready*? — the policy, with no `vscode` in it.
 *
 * There is no readiness API (vscode#169566), so readiness is inferred from what
 * providers answer. The naive inference — "document symbols arrived, therefore
 * the server is up" — is what card 21 is about, and it is wrong on any server
 * that is really two servers.
 *
 * ## The jdtls Hybrid false negative
 *
 * `redhat.java` defaults to `java.server.launchMode: "Hybrid"`: a **syntax-only**
 * server answers `documentSymbol` in about 1.3 s while the real jdtls imports
 * the Maven project in the background, which takes minutes. The syntax server
 * has no implementation provider at all. So the first Java diagram of a session
 * used to come out with all eleven types, no edges, and a note that read like a
 * statement about the user's *code* — "no inheritance or implementation edges
 * were found" — when the truth was "ask again in two minutes".
 *
 * ## The rule
 *
 * An empty answer proves nothing (a leaf class genuinely has no subtypes), but
 * **a non-empty answer proves a lot**: it means a provider for that capability
 * is registered *and* has enough of an index to answer. So readiness for the
 * hierarchy pass is "some hierarchy query, anywhere in this harvest, came back
 * non-empty" — {@link HierarchyObservation.answered}.
 *
 * When that never happens, the harvest waits a little and asks again
 * ({@link HIERARCHY_REPROBE_DELAYS_MS}) — bounded, always, because a harvest
 * that spins until a server is ready is a harvest that never returns. If the
 * budget runs out the diagram is published exactly as before; only the note
 * changes, and it changes in the one way that matters: it says the server may
 * still be indexing and that a refresh may improve the answer, instead of
 * asserting something about the code.
 */

/** What one hierarchy pass observed about the *server* — not about the code. */
export interface HierarchyObservation {
  /** Entities the pass was able to ask about. Zero means nothing was asked. */
  readonly queried: number;
  /**
   * True once **any** hierarchy query returned a non-empty answer.
   *
   * This is the whole readiness signal. Deliberately not "no query timed out":
   * a syntax-only server answers instantly, with `[]`, and looks perfectly
   * healthy from the outside.
   */
  readonly answered: boolean;
  /** Edges the pass produced. */
  readonly edges: number;
}

/**
 * Backoff before each extra probe round, in order. Two rounds and ~3.2 s total:
 * enough to catch a server that is a moment behind (rust-analyzer, Pylance, a
 * tsserver on a large project), nowhere near enough to catch a cold jdtls — and
 * that is the honest trade. Waiting minutes for the rare case would make every
 * hierarchy-free diagram in the common case unbearable, so the long tail is
 * answered with a *note*, not with patience.
 */
export const HIERARCHY_REPROBE_DELAYS_MS: readonly number[] = [750, 2_500];

/**
 * How many entities one re-probe round asks about. A round is a cheap "is
 * anything answering yet?" check, not a second harvest: only when it hears
 * something does the full pass run again.
 */
export const HIERARCHY_REPROBE_SAMPLE = 3;

/**
 * Whether the harvest should wait and ask again.
 *
 * Only when something *was* asked and nothing at all answered. A scope with no
 * queryable entities has nothing to be cold about, and a pass that heard one
 * non-empty answer has its proof already.
 */
export function shouldReprobeHierarchy(observation: HierarchyObservation): boolean {
  return observation.queried > 0 && !observation.answered;
}

/** Anything a hierarchy sweep produced, as far as {@link reprobeUntilAnswered} cares. */
export interface Observed {
  readonly observation: HierarchyObservation;
}

export interface ReprobeOptions {
  /** Backoff before each round. Defaults to {@link HIERARCHY_REPROBE_DELAYS_MS}. */
  readonly delays?: readonly number[];
  /** Injectable so a test does not actually wait three seconds. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly isCancelled?: () => boolean;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Wait out a cold server, within a budget, and re-sweep if it wakes up.
 *
 * The loop lives here rather than in the pass because it is *policy*, and
 * because a policy that only runs against a live jdtls is a policy nobody can
 * test. `probe` is the cheap "is anything answering yet?" question — a handful
 * of types, not the whole scope — and only a `true` from it buys a second full
 * `sweep`. Both are injected, so the cold window is reproducible from literals
 * (`readiness.test.ts`).
 *
 * Three ways out, and none of them is "keep going": the observation stops
 * looking cold, the delay list runs out, or the harvest is cancelled. Whatever
 * the loop returns is published — a bounded wait never turns a sparse diagram
 * into no diagram.
 */
export async function reprobeUntilAnswered<T extends Observed>(
  first: T,
  probe: () => Promise<boolean>,
  sweep: () => Promise<T>,
  options: ReprobeOptions = {},
): Promise<T> {
  const delays = options.delays ?? HIERARCHY_REPROBE_DELAYS_MS;
  const sleep = options.sleep ?? defaultSleep;
  let result = first;

  for (const delay of delays) {
    if (!shouldReprobeHierarchy(result.observation) || options.isCancelled?.() === true) {
      break;
    }
    await sleep(delay);
    if (options.isCancelled?.() === true) {
      break;
    }
    if (!(await probe())) {
      continue;
    }
    result = await sweep();
    break;
  }

  return result;
}

/**
 * The note a hierarchy-free harvest owes the user, or `undefined` when the pass
 * found edges and owes nothing.
 *
 * Two texts, and the difference between them is the point of card 21:
 *
 *  - the server **answered** something, somewhere — then "no edges" is a fact
 *    about the code and the scope, and the note says so;
 *  - the server answered **nothing** — then "no edges" is a fact about the
 *    server, which may still be indexing, and the note says *that* and invites a
 *    refresh. It still lists the other possibilities, because after a bounded
 *    wait we genuinely cannot tell "indexing" from "no provider".
 */
export function hierarchyNote(observation: HierarchyObservation): string | undefined {
  if (observation.edges > 0 || observation.queried === 0) {
    return undefined;
  }
  if (observation.answered) {
    return (
      'No inheritance or implementation edges were found. Either the code has no hierarchy, ' +
      'or every supertype lies outside the harvested scope — this server has no type-hierarchy ' +
      'provider, so edges are discovered by asking supertypes for their implementors.'
    );
  }
  return (
    'No inheritance or implementation edges were found, and the language server answered no ' +
    'hierarchy query at all — it may still be indexing this project, in which case refreshing ' +
    'the diagram may improve it. Otherwise the code has no hierarchy, every supertype lies ' +
    'outside the harvested scope, or this server has no implementation provider.'
  );
}
