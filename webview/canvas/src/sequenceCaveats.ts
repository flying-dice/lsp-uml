/**
 * The caveat sentences the sequence view's top bar carries.
 *
 * ## Why this is not in ./sequenceLayout.ts
 *
 * It was, and it did not belong there: nothing in it is *layout*. It takes no
 * coordinate, produces no coordinate, and is read by exactly one component
 * (`components/SequenceTopBar.svelte`). What it actually is, is the view's
 * honesty about what a static call walk cannot show — the same job
 * `STATIC_CALL_DISCLOSURE` does for the 3D view and the emitter's `note across`
 * does for PlantUML — and that is a thing worth being able to find by name.
 *
 * Deliberately the same idiom as the class view's (`TopBar.svelte`): the count
 * on a badge, the first sentence in the strip, all of them in the tooltip. The
 * vocabulary differs because the diagram does — "types partially harvested"
 * means nothing about a call walk.
 */

import type { SequenceSummary } from './sequenceModel';

export function sequenceCaveats(summary: SequenceSummary): readonly string[] {
  return [
    summary.truncatedCalls > 0
      ? `${summary.truncatedCalls} call${summary.truncatedCalls === 1 ? ' was' : 's were'} not followed — the depth limit of ${summary.maxDepth} stopped the walk. Click ＋ on a message to expand it.`
      : undefined,
    summary.recursiveCalls > 0
      ? `${summary.recursiveCalls} recursive call${summary.recursiveCalls === 1 ? ' is' : 's are'} drawn once and not expanded.`
      : undefined,
    summary.externalParticipants > 0
      ? `${summary.externalParticipants} participant${summary.externalParticipants === 1 ? ' is' : 's are'} outside the workspace and drawn as «external».`
      : undefined,
    // Always true of a static walk, and the spec asks for it in so many words
    // (features/generate-sequence-diagram.feature) — the same standing caveat
    // the PlantUML emitter prints as a `note across`.
    'Message order follows the order calls appear in the source; conditional or repeated execution is not shown.',
    ...summary.notes,
  ].filter((note): note is string => note !== undefined);
}
