/**
 * Card 21 in miniature: the readiness policy, with no server anywhere near it.
 *
 * The scenario every case here is about is `redhat.java`'s default Hybrid launch
 * mode — a syntax-only server that answers `documentSymbol` in ~1.3 s and has no
 * implementation provider at all, while the real jdtls imports the project for
 * another two minutes. From the outside it is indistinguishable from a warm
 * server whose code has no hierarchy, *except* by this one rule: an empty answer
 * proves nothing, a non-empty answer proves the provider is up.
 */

import { describe, expect, it } from 'vitest';

import {
  HIERARCHY_REPROBE_DELAYS_MS,
  HIERARCHY_REPROBE_SAMPLE,
  hierarchyNote,
  reprobeUntilAnswered,
  shouldReprobeHierarchy,
} from './readiness';

describe('shouldReprobeHierarchy', () => {
  it('re-probes when types were asked and nothing at all answered', () => {
    // The jdtls Hybrid window.
    expect(shouldReprobeHierarchy({ queried: 11, answered: false, edges: 0 })).toBe(true);
  });

  it('does not re-probe once any query has answered', () => {
    // A single non-empty answer — even tsserver's useless self-hit — proves the
    // provider is registered and indexed. Everything after that is a fact about
    // the code, and waiting longer would learn nothing.
    expect(shouldReprobeHierarchy({ queried: 11, answered: true, edges: 0 })).toBe(false);
  });

  it('does not re-probe a scope with nothing to ask about', () => {
    // An enum-only file: `HIERARCHY_QUERYABLE` excludes enums, so no query was
    // issued and there is no coldness to suspect.
    expect(shouldReprobeHierarchy({ queried: 0, answered: false, edges: 0 })).toBe(false);
  });

  it('is bounded by construction — the budget is a finite list', () => {
    expect(HIERARCHY_REPROBE_DELAYS_MS.length).toBeGreaterThan(0);
    expect(HIERARCHY_REPROBE_DELAYS_MS.reduce((total, ms) => total + ms, 0)).toBeLessThan(10_000);
    expect(HIERARCHY_REPROBE_SAMPLE).toBeGreaterThan(0);
  });
});

describe('hierarchyNote', () => {
  it('says nothing when the pass found edges', () => {
    expect(hierarchyNote({ queried: 11, answered: true, edges: 3 })).toBeUndefined();
  });

  it('says nothing when there was nothing to ask', () => {
    expect(hierarchyNote({ queried: 0, answered: false, edges: 0 })).toBeUndefined();
  });

  it('blames the scope when the server demonstrably answered', () => {
    const note = hierarchyNote({ queried: 11, answered: true, edges: 0 });
    expect(note).toContain('outside the harvested scope');
    expect(note).not.toContain('still be indexing');
  });

  it('offers a refresh when the server answered nothing at all', () => {
    const note = hierarchyNote({ queried: 11, answered: false, edges: 0 });
    // The whole point of card 21: this must read as a statement about the
    // *server*, and must not assert that the server has no provider — after a
    // bounded wait we genuinely cannot tell the two apart.
    expect(note).toContain('still be indexing');
    expect(note).toContain('refreshing');
    // "No provider" is still listed — but as one of several alternatives after
    // "Otherwise", never as the diagnosis.
    expect(note).toMatch(/Otherwise[^.]*this server has no implementation provider/);
  });

  it('keeps the scope caveat in both texts, because it is true in both', () => {
    for (const answered of [true, false]) {
      expect(hierarchyNote({ queried: 4, answered, edges: 0 })).toContain(
        'outside the harvested scope',
      );
    }
  });

  it('never leaks an error name or a stack frame into a note', () => {
    // features/graceful-degradation.feature:44, asserted in
    // src/test/integration/degradation.test.ts for the harvest as a whole.
    for (const answered of [true, false]) {
      const note = hierarchyNote({ queried: 4, answered, edges: 0 }) ?? '';
      expect(note).not.toMatch(/\b\w*Error\b/);
      expect(note).not.toMatch(/\n\s+at\s/);
      expect(note.trim().length).toBeGreaterThan(20);
    }
  });
});

/**
 * The cold window, simulated.
 *
 * This is the test card 21 asked for and the matrix harness cannot give: on a
 * real jdtls the Hybrid window is minutes wide and the outcome depends on how
 * fast a Maven import runs. Here it is three fakes — a sleep that does not
 * sleep, a probe that starts answering on the round we choose, and a sweep that
 * returns the edges the warm server would have.
 */
describe('reprobeUntilAnswered — the jdtls Hybrid window', () => {
  const cold = { observation: { queried: 11, answered: false, edges: 0 }, label: 'cold' };
  const warm = { observation: { queried: 11, answered: true, edges: 3 }, label: 'warm' };

  /** Records what it was asked to wait for, and waits for none of it. */
  function fakeSleep(): { slept: number[]; sleep: (ms: number) => Promise<void> } {
    const slept: number[] = [];
    return {
      slept,
      sleep: async (ms) => {
        slept.push(ms);
      },
    };
  }

  it('re-sweeps as soon as the real server starts answering', async () => {
    const { slept, sleep } = fakeSleep();
    let probes = 0;
    let sweeps = 0;
    const result = await reprobeUntilAnswered(
      cold,
      async () => {
        probes += 1;
        return probes >= 2; // silent on the first round, talking on the second
      },
      async () => {
        sweeps += 1;
        return warm;
      },
      { delays: [10, 20, 30], sleep },
    );

    expect(result.label).toBe('warm');
    expect(probes).toBe(2);
    expect(sweeps).toBe(1);
    // Stops the moment it succeeds — the third delay is never spent.
    expect(slept).toEqual([10, 20]);
  });

  it('gives up after the budget and publishes the cold result unchanged', async () => {
    const { slept, sleep } = fakeSleep();
    let sweeps = 0;
    const result = await reprobeUntilAnswered(
      cold,
      async () => false,
      async () => {
        sweeps += 1;
        return warm;
      },
      { delays: [10, 20], sleep },
    );

    // "Never spin forever": the degraded diagram is still published, and the
    // note (see hierarchyNote above) is what tells the user to refresh.
    expect(result).toBe(cold);
    expect(sweeps).toBe(0);
    expect(slept).toEqual([10, 20]);
  });

  it('never waits at all when the first sweep already heard something', async () => {
    const { slept, sleep } = fakeSleep();
    let probes = 0;
    const result = await reprobeUntilAnswered(
      warm,
      async () => {
        probes += 1;
        return true;
      },
      async () => warm,
      { delays: [10, 20], sleep },
    );

    expect(result).toBe(warm);
    expect(probes).toBe(0);
    expect(slept).toEqual([]);
  });

  it('stops waiting when the harvest is cancelled', async () => {
    const { slept, sleep } = fakeSleep();
    let cancelled = false;
    const result = await reprobeUntilAnswered(
      cold,
      async () => {
        cancelled = true;
        return true;
      },
      async () => warm,
      { delays: [10, 20, 30], sleep, isCancelled: () => cancelled },
    );

    // Cancelled between the probe and the delay of the next round: one round
    // ran, and the result is whatever that round produced.
    expect(result.label).toBe('warm');
    expect(slept).toEqual([10]);
  });

  it('does nothing for a scope with no queryable types', async () => {
    const { slept, sleep } = fakeSleep();
    const empty = { observation: { queried: 0, answered: false, edges: 0 } };
    expect(await reprobeUntilAnswered(empty, async () => true, async () => warm, { sleep })).toBe(
      empty,
    );
    expect(slept).toEqual([]);
  });
});
