/**
 * {@link UseCaseModel} → PlantUML use-case-diagram source
 * (boards/project-backlog/34, decisions/17-derived-use-case-view.md).
 *
 * Pure: no `vscode`, no I/O, no clock, no randomness. The same model and the
 * same options always produce byte-identical output — golden tests and the
 * preview's "did anything change?" check both depend on that.
 *
 * ## Mapping summary
 *
 * | IR | PlantUML |
 * | --- | --- |
 * | `UseCaseBoundary` | `rectangle "<name>" as <alias> { … }` |
 * | `UseCase` | `usecase "<name>" as <alias>` inside the rectangle |
 * | `UseCaseActor` | `actor "<module path>" as <alias>` outside it |
 * | `UseCaseLink` | `<actor> --> <usecase>` |
 * | `callSiteCount > 1` | `… : x<n>` on the arrow |
 * | the standing caveat + `meta.notes` | one `legend` … `endlegend` block |
 *
 * ## The honesty requirements this emitter exists to satisfy
 *
 * Decision 17 fixes four disclosures, and every one of them is a deliberate line
 * of output rather than something a reader is expected to infer. They ride in
 * the legend, on every diagram, whether or not the particular harvest had
 * anything to apologise for:
 *
 * 1. **The actors are calling modules, not people.** Their names are directory
 *    paths, which helps, but the sentence is printed anyway — a use-case diagram
 *    invites exactly the wrong reading.
 * 2. **What is missing is a number.** `caps.callablesWithoutExternalCallers`
 *    counts the callables that produced no link, and the caveat says plainly
 *    that this is not the same as "unused": a framework entry point is called
 *    from somewhere static call hierarchy cannot see.
 * 3. **The scan is bounded and says where it stopped** — how many callables of
 *    how many were asked about.
 * 4. **The picture is of calls, not of intent.** Nothing here was declared by an
 *    author; it was derived, and the title says "derived use-case view".
 *
 * ## Ordering
 *
 * The model arrives ordered (`orderedUseCaseModel` in the IR) and this emitter
 * re-applies that ordering rather than trusting it, so a hand-built or merged
 * model renders as stably as a harvested one. The order is a property of the
 * *structure*, which is why it lives in `src/ir/useCase.ts` and not here: the
 * canvas would have to agree with it.
 */

import type { UseCaseActor, UseCaseLink, UseCaseModel } from '../../ir';
import { danglingLinks, orderedUseCaseModel } from '../../ir';

import { AliasTable, sanitizeText } from './text';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface EmitUseCaseDiagramOptions {
  /** Emitted as `title <text>` directly after `@startuml`. */
  readonly title?: string;
}

/**
 * Neutral look, plus the one directive that makes a use-case diagram readable.
 *
 * `left to right direction` puts the actors down the left and the boundary to
 * their right, which is how the notation is read. Without it PlantUML stacks
 * actors above a wide rectangle and the arrows all point downwards, which is a
 * legal diagram and an unhelpful one.
 */
export const DEFAULT_USE_CASE_HEADER: readonly string[] = [
  'skinparam shadowing false',
  'skinparam defaultFontName Sans-Serif',
  'skinparam packageStyle rectangle',
  'left to right direction',
];

/**
 * The standing caveat. Unlike the sequence emitter's, this one has no `note
 * across` variant to choose between: a use-case diagram has no lifelines to
 * span, so the caveat is always a legend section. That also means it survives
 * the empty case, where there is nothing else on the page to explain it.
 */
const DERIVED_CAVEAT: readonly string[] = [
  'A derived use-case view, not a requirements model:',
  'an actor here is a calling module, never a person or an external system,',
  'and a use case is a callable that receives calls from outside this folder.',
  'Only calls a static call hierarchy can see are counted.',
];

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Render a {@link UseCaseModel} as PlantUML use-case-diagram source, including
 * the `@startuml`/`@enduml` wrapper. Always ends with a newline.
 */
export function emitUseCaseDiagram(
  input: UseCaseModel,
  options: EmitUseCaseDiagramOptions = {},
): string {
  const model = orderedUseCaseModel(input);
  const aliases = new AliasTable();
  for (const actor of model.actors) {
    aliases.assign(actor.id, `actor_${actor.name}`);
  }
  for (const useCase of model.useCases) {
    aliases.assign(useCase.id, `uc_${useCase.name}`);
  }

  const lines: string[] = ['@startuml'];

  if (options.title !== undefined && options.title !== '') {
    lines.push(`title ${sanitizeText(options.title)}`);
  }

  lines.push('', ...DEFAULT_USE_CASE_HEADER);

  if (model.actors.length > 0) {
    lines.push('');
    for (const actor of model.actors) {
      lines.push(actorLine(actor, aliases));
    }
  }

  lines.push('', ...boundaryBlock(model, aliases));

  const links = linkLines(model, aliases);
  if (links.length > 0) {
    lines.push('', ...links);
  }

  lines.push('', ...legendBlock(model));
  lines.push('@enduml');
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------

/**
 * An actor's label is its module path, and the declared name — when a future
 * annotation pass supplies one — is appended in parentheses rather than
 * replacing it. Decision 17: a reader must always be able to get back to the
 * code the box was derived from.
 */
function actorLine(actor: UseCaseActor, aliases: AliasTable): string {
  const label =
    actor.declaredName === undefined
      ? actor.name
      : `${actor.declaredName} (${actor.name})`;
  return `actor "${sanitizeText(label)}" as ${aliases.require(actor.id)}`;
}

// ---------------------------------------------------------------------------
// The boundary
// ---------------------------------------------------------------------------

/**
 * The system boundary, which *is* the scope.
 *
 * A rectangle with no braces when there is nothing inside it. `rectangle "x" {
 * }` with an empty body is where PlantUML stops being a diagram, and the empty
 * case is not hypothetical: a folder nothing calls into is the honest answer for
 * plenty of real folders. The boxless form still draws the boundary, so the
 * picture says "this folder, and no use of it" rather than saying nothing.
 */
function boundaryBlock(model: UseCaseModel, aliases: AliasTable): string[] {
  const name = sanitizeText(model.boundary.name);
  if (model.useCases.length === 0) {
    return [`rectangle "${name}"`];
  }

  const lines = [`rectangle "${name}" {`];
  for (const useCase of model.useCases) {
    const label =
      useCase.declaredName === undefined
        ? useCase.name
        : `${useCase.declaredName} (${useCase.name})`;
    lines.push(`  usecase "${sanitizeText(label)}" as ${aliases.require(useCase.id)}`);
  }
  lines.push('}');
  return lines;
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/**
 * One arrow per link, labelled with its call-site count **only when there is
 * more than one**. `x1` on every edge is noise; `x3` is information, and the
 * absence of a label reads correctly as "once".
 *
 * A link whose endpoint the model does not contain is commented out rather than
 * dropped. It cannot come from a real harvest, and if one ever does appear the
 * reader should see that an edge went missing instead of quietly getting a
 * smaller picture — the same rule `emitSequence.ts` applies to a message with no
 * lifeline.
 */
function linkLines(model: UseCaseModel, aliases: AliasTable): string[] {
  const dangling = new Set<UseCaseLink>(danglingLinks(model));
  return model.links.map((link) => {
    if (dangling.has(link)) {
      return `' link omitted: ${sanitizeText(link.actorId)} -> ${sanitizeText(link.useCaseId)}`;
    }
    const arrow = `${aliases.require(link.actorId)} --> ${aliases.require(link.useCaseId)}`;
    return link.callSiteCount > 1 ? `${arrow} : x${link.callSiteCount}` : arrow;
  });
}

// ---------------------------------------------------------------------------
// Footer disclosures
// ---------------------------------------------------------------------------

/**
 * The one legend, carrying the standing caveat and then whatever this
 * particular harvest could not do.
 *
 * A `legend` rather than a `note as X` block, and that is not a style choice:
 * card 25 found `note as` to be a class-diagram construct that PlantUML rejects
 * outright in other diagram types, taking the whole picture with it. A legend is
 * a caption box under the frame, which is what a disclosure *about* a picture
 * should look like, and it is valid everywhere. PlantUML keeps only the last
 * legend in a document, so there is exactly one, ever.
 */
function legendBlock(model: UseCaseModel): string[] {
  const sections: string[][] = [[...DERIVED_CAVEAT]];

  if (model.useCases.length === 0) {
    sections.push([
      `Nothing outside ${sanitizeText(model.boundary.name)} was found calling into it.`,
    ]);
  }

  const bullets = (model.meta.notes ?? []).map((note) => `* ${sanitizeText(note)}`);
  if (bullets.length > 0) {
    sections.push(['Partial data — this view is not a complete picture:', ...bullets]);
  }

  const body = sections.flatMap((section, index) => (index === 0 ? section : ['', ...section]));
  return ['legend', ...body, 'endlegend'];
}
