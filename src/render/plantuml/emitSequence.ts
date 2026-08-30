/**
 * {@link CallGraph} → PlantUML sequence-diagram source
 * (boards/project-backlog/17, decisions/08-sequence-call-model.md).
 *
 * Pure: no `vscode`, no I/O, no clock, no randomness. The same graph and the
 * same options always produce byte-identical output — golden tests and the
 * preview's "did anything change?" check both depend on that.
 *
 * ## Mapping summary
 *
 * | IR                                   | PlantUML                                  |
 * | ------------------------------------ | ----------------------------------------- |
 * | `CallParticipant`                    | `participant "<name>" as <alias>`         |
 * | external participant                 | `… <<external>>`                          |
 * | `Call`                               | `A -> B : method()`                       |
 * | a call's expanded subtree            | `activate B` … `deactivate B`             |
 * | `marker: 'recursion'`                | self-message + `note right: recursive …`  |
 * | `marker: 'truncated'`                | `note right: depth limit N reached …`     |
 * | `meta.notes`                         | a `legend` … `endlegend` footer block     |
 *
 * ## The honesty requirements this emitter exists to satisfy
 *
 * `features/generate-sequence-diagram.feature` asks for three specific
 * disclosures, and each is a deliberate line of output rather than something a
 * reader is expected to infer:
 *
 * 1. **"calls beyond depth N are shown as collapsed messages marked as
 *    truncated"** — the message is still drawn, followed by a note on the
 *    callee's lifeline naming the depth that stopped it. An arrow that simply
 *    had no children would read as "this callee calls nothing", which is a
 *    different and false claim.
 * 2. **"the recursive call is drawn as a self-message annotated as recursive"**
 *    — a self-arrow plus a note, emitted exactly once. The walk never expands
 *    it, so the diagram cannot run away.
 * 3. **"the diagram carries a note that message order and branching reflect
 *    static call sites, not observed execution"** — a standing footer note on
 *    every sequence diagram, not only on ones that happen to contain a branch.
 *    Static call hierarchy never sees a condition, so the caveat is never
 *    untrue.
 *
 * ## Ordering
 *
 * Participants are declared in **first-use order** (root first), which is what
 * keeps the lifelines in reading order instead of alphabetical order — the one
 * place this emitter deliberately diverges from the class emitter, where sorting
 * is what makes output stable. Here the order is already meaningful and already
 * deterministic: the harvest walk assigned `Call.order` as a pre-order traversal
 * with source-ordered siblings.
 */

import type { Call, CallGraph, CallNode, CallParticipant } from '../../ir';
import { participantsInFirstUseOrder } from '../../ir';

import { AliasTable, sanitizeText } from './text';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface EmitSequenceDiagramOptions {
  /** Emitted as `title <text>` directly after `@startuml`. */
  readonly title?: string;
  /**
   * Header directives emitted verbatim before the participants. `false` emits
   * none; omitted uses {@link DEFAULT_SEQUENCE_HEADER}.
   */
  readonly skinparams?: readonly string[] | false;
  /**
   * Draw `activate`/`deactivate` bars around a call whose callee was expanded.
   * Default `true`. Set `false` for a flatter diagram on very wide graphs.
   */
  readonly activation?: boolean;
  /**
   * Emit the standing "static call sites, not observed execution" caveat.
   * Default `true`, and there is no honest reason to turn it off other than
   * embedding the diagram somewhere that states the caveat itself.
   */
  readonly staticNote?: boolean;
  /** Set `false` to suppress the `meta.notes` footer. Default `true`. */
  readonly notesFooter?: boolean;
}

/** Neutral look, plus autonumbering so "message order" is readable as such. */
export const DEFAULT_SEQUENCE_HEADER: readonly string[] = [
  'skinparam shadowing false',
  'skinparam defaultFontName Sans-Serif',
  'skinparam sequenceMessageAlign left',
  'skinparam responseMessageBelowArrow false',
  'autonumber',
];

/**
 * The same header for a diagram with no messages in it. `autonumber` numbers
 * messages; with none to number PlantUML cannot tell what kind of diagram it is
 * looking at, decides it is a class diagram, and rejects `autonumber` as a
 * syntax error — taking the whole picture with it. Found by `npm run
 * test:render` (boards/project-backlog/25).
 */
const EMPTY_SEQUENCE_HEADER: readonly string[] = DEFAULT_SEQUENCE_HEADER.filter(
  (directive) => directive !== 'autonumber',
);

/**
 * The body of the standing caveat. The wrapper around it is chosen at emit time
 * (see {@link footerBlocks}) because `note across` needs a lifeline to span.
 */
const STATIC_CAVEAT = [
  'Static call sites, not observed execution:',
  'message order follows the order calls appear in the source,',
  'and conditional or repeated execution is not shown.',
];

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Render a {@link CallGraph} as PlantUML sequence-diagram source, including the
 * `@startuml`/`@enduml` wrapper. Always ends with a newline.
 */
export function emitSequenceDiagram(
  graph: CallGraph,
  options: EmitSequenceDiagramOptions = {},
): string {
  const participants = participantsInFirstUseOrder(graph);
  const aliases = new AliasTable();
  for (const participant of participants) {
    aliases.assign(participant.id, participant.name);
  }

  const nodes = new Map<string, CallNode>(graph.nodes.map((node) => [node.id, node]));
  const messages = emitMessages(graph, nodes, aliases, options.activation !== false);
  const hasParticipants = participants.length > 0;
  const root = sanitizeText(rootLabel(graph, nodes));

  const lines: string[] = ['@startuml'];

  if (options.title !== undefined && options.title !== '') {
    lines.push(`title ${sanitizeText(options.title)}`);
  }

  const header =
    options.skinparams === undefined
      ? messages.length > 0
        ? DEFAULT_SEQUENCE_HEADER
        : EMPTY_SEQUENCE_HEADER
      : options.skinparams;
  if (header !== false && header.length > 0) {
    lines.push('', ...header);
  }

  if (hasParticipants) {
    lines.push('');
    for (const participant of participants) {
      lines.push(participantLine(participant, aliases));
    }
  }

  if (messages.length > 0) {
    lines.push('', ...messages);
  } else if (hasParticipants) {
    // The lifeline alone already makes this a diagram; the comment records who
    // it is a diagram *of*.
    lines.push('', `' no outgoing calls were reported for ${root}`);
  }

  // With no lifelines and no messages there is nothing for PlantUML to draw and
  // a comment is not a diagram — `@startuml`/`@enduml` around one is a syntax
  // error. So the explanation goes in the legend, where it is both valid and,
  // for once, visible to the person looking at an empty picture.
  const emptyExplanation = hasParticipants
    ? undefined
    : `No lifelines: no calls were reported for ${root}.`;

  for (const block of footerBlocks(graph, options, hasParticipants, emptyExplanation)) {
    lines.push('', ...block);
  }

  lines.push('@enduml');
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Participants
// ---------------------------------------------------------------------------

function participantLine(participant: CallParticipant, aliases: AliasTable): string {
  const line = `participant "${sanitizeText(participant.name)}" as ${aliases.require(participant.id)}`;
  // Only externals are stereotyped. Badging every `module` lifeline would make
  // the common case (a file of free functions) look like a degradation.
  return participant.isExternal ? `${line} <<external>>` : line;
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

/**
 * Walk the graph from the root, emitting a message per call and bracketing an
 * expanded callee in `activate`/`deactivate`.
 *
 * The traversal mirrors `orderCalls` in the harvest layer: pre-order, each
 * callable expanded at most once, so a callee reached twice shows both messages
 * but only one subtree. Any call the traversal cannot reach from the root — not
 * possible from a real walk, possible from a hand-built graph — is emitted flat
 * afterwards rather than silently dropped.
 */
function emitMessages(
  graph: CallGraph,
  nodes: ReadonlyMap<string, CallNode>,
  aliases: AliasTable,
  activation: boolean,
): string[] {
  const bySource = new Map<string, Call[]>();
  for (const call of [...graph.calls].sort((a, b) => a.order - b.order)) {
    const bucket = bySource.get(call.from);
    if (bucket === undefined) {
      bySource.set(call.from, [call]);
    } else {
      bucket.push(call);
    }
  }

  const lines: string[] = [];
  const emitted = new Set<Call>();
  const expanded = new Set<string>();

  const emitCall = (call: Call): void => {
    emitted.add(call);
    const callee = nodes.get(call.to);
    const caller = nodes.get(call.from);
    const fromAlias = participantAlias(caller, aliases);
    const toAlias = participantAlias(callee, aliases);
    if (fromAlias === undefined || toAlias === undefined) {
      // An endpoint with no node or no participant cannot be drawn honestly.
      lines.push(`' message omitted: ${sanitizeText(call.from)} -> ${sanitizeText(call.to)}`);
      return;
    }

    const label = `${sanitizeText(callee?.symbolName ?? call.to)}()`;
    lines.push(`${fromAlias} -> ${toAlias} : ${label}`);

    const children = call.marker === undefined ? (bySource.get(call.to) ?? []) : [];
    const willExpand = children.length > 0 && !expanded.has(call.to);
    const annotation = markerLines(call, callee, graph, toAlias);

    if (!willExpand && annotation.length === 0) {
      return;
    }

    if (activation) {
      lines.push(`activate ${toAlias}`);
    }
    lines.push(...annotation);
    if (willExpand) {
      expanded.add(call.to);
      for (const child of children) {
        emitCall(child);
      }
    }
    if (activation) {
      lines.push(`deactivate ${toAlias}`);
    }
  };

  expanded.add(graph.root);
  for (const call of bySource.get(graph.root) ?? []) {
    emitCall(call);
  }

  for (const call of [...graph.calls].sort((a, b) => a.order - b.order)) {
    if (!emitted.has(call)) {
      emitCall(call);
    }
  }

  return lines;
}

function participantAlias(node: CallNode | undefined, aliases: AliasTable): string | undefined {
  if (node === undefined || !aliases.has(node.participantId)) {
    return undefined;
  }
  return aliases.require(node.participantId);
}

/**
 * The annotation that explains why a message was not followed further. Both
 * markers are a note on the callee's own lifeline, so the disclosure sits
 * against the thing it is about and names it.
 *
 * `'truncated'` used to be PlantUML's `...` delay marker, which is the idiomatic
 * way to say "something is elided" — and which PlantUML refuses to have an
 * `activate` or a `deactivate` next to ("You cannot Activate/Deactivate just
 * after a ..."). A truncated call is almost always nested inside a caller's
 * activation bar, whose `deactivate` lands on the very next line, so with
 * `activation` on (the default) the marker took the whole diagram down. A blank
 * line does not help; only distance does, and there is no distance to give it.
 * `npm run test:render` found this; the note has no such adjacency rule.
 */
function markerLines(
  call: Call,
  callee: CallNode | undefined,
  graph: CallGraph,
  toAlias: string,
): string[] {
  const name = sanitizeText(callee?.symbolName ?? call.to);
  if (call.marker === 'recursion') {
    return [`note right of ${toAlias}: recursive call — ${name}() is not expanded again`];
  }
  if (call.marker === 'truncated') {
    return [
      `note right of ${toAlias}: depth limit ${graph.meta.maxDepth} reached — calls made by ${name}() are not shown`,
    ];
  }
  return [];
}

function rootLabel(graph: CallGraph, nodes: ReadonlyMap<string, CallNode>): string {
  return nodes.get(graph.root)?.symbolName ?? graph.root;
}

// ---------------------------------------------------------------------------
// Footer disclosures
// ---------------------------------------------------------------------------

/*
 * ## Why these two blocks are wrapped differently
 *
 * Both were once `note` blocks, and one of them was the wrong kind of note.
 * `note as <ALIAS>` declares a *free-floating, named* note — a class-diagram
 * construct. A sequence diagram has no such thing, and PlantUML does not skip
 * the line: it abandons the whole diagram and draws "Syntax Error? (Assumed
 * diagram type: sequence)" instead. Since a tsserver harvest essentially always
 * reports at least one caveat, that made *every* TypeScript sequence diagram a
 * syntax error (boards/project-backlog/25).
 *
 * The replacements, both verified against the real engine by `npm run
 * test:render`:
 *
 * - The standing caveat keeps `note across`, which spans the lifelines and
 *   reads as part of the conversation. Its one precondition is that there *are*
 *   lifelines: on a graph with no participants at all `note across` is itself a
 *   syntax error (the second bug the render gate found), so that case falls back
 *   into the legend below.
 * - `meta.notes` becomes a `legend` — a caption box under the diagram frame,
 *   which is what a disclosure *about* the picture should look like, and is
 *   valid in both diagram types.
 *
 * PlantUML keeps only the **last** `legend` in a diagram, so there is exactly
 * one, ever; `note across` blocks stack, so the caveat and the legend coexist.
 */

function footerBlocks(
  graph: CallGraph,
  options: EmitSequenceDiagramOptions,
  hasParticipants: boolean,
  emptyExplanation: string | undefined,
): string[][] {
  const blocks: string[][] = [];
  // Sections of the one legend, joined by a blank line so they stay readable as
  // separate paragraphs inside a single caption box.
  const sections: string[][] = [];

  if (emptyExplanation !== undefined) {
    sections.push([emptyExplanation]);
  }

  if (options.staticNote !== false) {
    if (hasParticipants) {
      blocks.push(['note across', ...STATIC_CAVEAT, 'end note']);
    } else {
      sections.push([...STATIC_CAVEAT]);
    }
  }

  if (options.notesFooter !== false) {
    const bullets = (graph.meta.notes ?? []).map((note) => `* ${sanitizeText(note)}`);
    if (bullets.length > 0) {
      sections.push(['Partial data — this diagram is not a complete picture:', ...bullets]);
    }
  }

  if (sections.length > 0) {
    const body = sections.flatMap((section, index) => (index === 0 ? section : ['', ...section]));
    blocks.push(['legend', ...body, 'endlegend']);
  }

  return blocks;
}
