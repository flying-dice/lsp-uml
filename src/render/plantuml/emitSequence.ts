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
 * | `marker: 'truncated'`                | `...maxDepth N reached …...` delay marker |
 * | `meta.notes`                         | a `PARTIAL_DATA` note block               |
 *
 * ## The honesty requirements this emitter exists to satisfy
 *
 * `features/generate-sequence-diagram.feature` asks for three specific
 * disclosures, and each is a deliberate line of output rather than something a
 * reader is expected to infer:
 *
 * 1. **"calls beyond depth N are shown as collapsed messages marked as
 *    truncated"** — the message is still drawn, followed by PlantUML's `...`
 *    delay marker naming the depth that stopped it. An arrow that simply had no
 *    children would read as "this callee calls nothing", which is a different
 *    and false claim.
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

const STATIC_CAVEAT = [
  'note across',
  'Static call sites, not observed execution:',
  'message order follows the order calls appear in the source,',
  'and conditional or repeated execution is not shown.',
  'end note',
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
  const lines: string[] = ['@startuml'];

  if (options.title !== undefined && options.title !== '') {
    lines.push(`title ${sanitizeText(options.title)}`);
  }

  const header = options.skinparams === undefined ? DEFAULT_SEQUENCE_HEADER : options.skinparams;
  if (header !== false && header.length > 0) {
    lines.push('', ...header);
  }

  if (participants.length > 0) {
    lines.push('');
    for (const participant of participants) {
      lines.push(participantLine(participant, aliases));
    }
  }

  const messages = emitMessages(graph, nodes, aliases, options.activation !== false);
  if (messages.length > 0) {
    lines.push('', ...messages);
  } else {
    lines.push(
      '',
      `' no outgoing calls were reported for ${sanitizeText(rootLabel(graph, nodes))}`,
    );
  }

  if (options.staticNote !== false) {
    lines.push('', ...STATIC_CAVEAT);
  }

  if (options.notesFooter !== false) {
    const footer = notesBlock(graph);
    if (footer.length > 0) {
      lines.push('', ...footer);
    }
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
 * The annotation that explains why a message was not followed further.
 *
 * `'recursion'` gets a note on the callee's own lifeline; `'truncated'` gets
 * PlantUML's `...` delay marker, which renders as an explicit gap and is the
 * idiomatic way to say "time passes / something is elided" in a sequence
 * diagram. Both name the thing that was not expanded, so the reader knows
 * exactly what is missing.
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
    return [`...depth limit ${graph.meta.maxDepth} reached — calls made by ${name}() are not shown...`];
  }
  return [];
}

function rootLabel(graph: CallGraph, nodes: ReadonlyMap<string, CallNode>): string {
  return nodes.get(graph.root)?.symbolName ?? graph.root;
}

// ---------------------------------------------------------------------------
// Notes footer
// ---------------------------------------------------------------------------

/**
 * The graph's own caveats, rendered next to the picture they qualify — the same
 * contract the class emitter's `PARTIAL_DATA` block honours, so an exported
 * diagram carries its disclosures with it.
 */
function notesBlock(graph: CallGraph): string[] {
  const notes = graph.meta.notes ?? [];
  if (notes.length === 0) {
    return [];
  }
  return [
    'note as PARTIAL_DATA',
    'Partial data — this diagram is not a complete picture:',
    ...notes.map((note) => `* ${sanitizeText(note)}`),
    'end note',
  ];
}
