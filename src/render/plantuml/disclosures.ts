/**
 * The standing disclosures every call-graph diagram carries, as constants two
 * emitters share rather than as two copies that can drift.
 *
 * Extracted when the activity emitter arrived (boards/project-backlog/35,
 * decisions/18-call-flow-activity-view.md). The sequence view and the activity
 * view are two pictures of the *same walk*, so they owe the reader the same
 * caveat about what that walk can and cannot see. Decision 18 says the
 * static-call disclosure "carries over verbatim"; a shared constant is what makes
 * "verbatim" a property of the code rather than a promise in a doc comment.
 *
 * Neither of these is behind an option, and neither ever will be. The wave-2
 * clean-code sprint (boards/project-backlog/31, KISS 0.45) removed the sequence
 * emitter's `staticNote: false` for exactly this reason: a static call hierarchy
 * never sees a condition, so the caveat is never untrue, and the ability to omit
 * it was the ability to publish a diagram that reads as observed execution.
 *
 * Pure, like everything under `src/render/`.
 */

/**
 * What a static call walk cannot promise, in the words the sequence view has
 * shipped since boards/project-backlog/17.
 *
 * "message order" is sequence vocabulary and reads a little oddly under a column
 * of activity actions. That is deliberate — see decision 18. A disclosure
 * reworded per diagram type is a disclosure that can be *softened* per diagram
 * type, and each view adds its own wording beneath this block rather than
 * editing it.
 */
export const STATIC_CALL_CAVEAT: readonly string[] = [
  'Static call sites, not observed execution:',
  'message order follows the order calls appear in the source,',
  'and conditional or repeated execution is not shown.',
];

/**
 * The activity view's own line, and the reason decision 18 draws no decision
 * diamonds: LSP exposes declarations and call edges, never control flow, so a
 * branch is not something this extension is in a position to have an opinion
 * about.
 *
 * On every activity diagram, not only ones whose code happens to branch — the
 * emitter cannot tell those apart, which is the point.
 */
export const NO_BRANCHES_CAVEAT: readonly string[] = [
  'Conditional logic is not visible to the language server:',
  'this shows calls in source order, not branches.',
];
