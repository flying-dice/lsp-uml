/**
 * {@link CallGraph} → PlantUML activity-diagram source, `activity-beta` syntax
 * (boards/project-backlog/35, decisions/18-call-flow-activity-view.md).
 *
 * Pure: no `vscode`, no I/O, no clock, no randomness. The same graph and the
 * same options always produce byte-identical output — golden tests and the
 * preview's "did anything change?" check both depend on that.
 *
 * ## Mapping summary
 *
 * | IR                                     | activity-beta                                 |
 * | -------------------------------------- | --------------------------------------------- |
 * | the root callable                      | `start` … `stop`                               |
 * | a `Call`, in `Call.order`              | `:<Owner>.<callee>();`                         |
 * | the calls made *by* an expanded callee | nested `partition "<Owner>" { … }`             |
 * | `marker: 'recursion'`                  | the action + `note right: recursive call …`    |
 * | `marker: 'truncated'`                  | the action + `note right: depth limit N …`     |
 * | `meta.notes`                           | a `legend` … `endlegend` footer block          |
 *
 * ## What this emitter refuses to draw
 *
 * **Decision diamonds. Ever.** An activity diagram is a control-flow notation and
 * LSP exposes no control flow: there is no request that returns a body's
 * branches, and inferring them would mean parsing the source
 * (decisions/01-lsp-data-via-vscode-provider-commands.md). So there is no `if`,
 * no `switch`, no `while`, no `repeat` in this file's vocabulary, and no option
 * to turn one on. Instead every diagram carries {@link NO_BRANCHES_CAVEAT}, which
 * says so in the legend whether or not the code happens to branch — the emitter
 * cannot tell those cases apart, which is exactly the point.
 *
 * **Fork/join for fan-out.** Several calls from one caller are drawn one after
 * another, not as parallel branches. `Call.order` is a pre-order traversal with
 * source-ordered siblings, so the *only* ordering fact in the data is "these call
 * sites appear one after another in the text". A fork would replace that fact
 * with a claim of concurrency the data does not contain. Sequential actions
 * under-claim; fork would over-claim, and this project errs towards
 * under-claiming (decision 18).
 *
 * **A loop-back edge for recursion.** A loop is control flow too. What the walk
 * knows is that it declined to expand a callee already on the current path — a
 * fact about the walk, not about the program — so the action is drawn once and
 * annotated.
 *
 * ## Partitions, not swimlanes
 *
 * A `partition` wraps the calls made **by** an expanded callee and is labelled
 * with that callee's owner: the entity or module whose code is executing while
 * those actions happen. Swimlanes (`|Catalog|`) were prototyped and rejected —
 * they cannot nest, so the call tree's nesting would be erased, and they make the
 * flow zigzag horizontally across a column per participant. Decision 18 carries
 * the full comparison.
 *
 * Action labels are qualified (`Owner.symbol()`) because a leaf call gets no box
 * of its own and would otherwise have nothing naming its owner.
 *
 * ## activity-beta's own quirks
 *
 * Every construct here was rendered through the real `@plantuml/core` before it
 * was written down — nested partitions, a `note right` inside a partition, a note
 * as the last thing before `stop`, a bare `start`/`stop` with no actions between
 * them, a `legend` after `stop`. `npm run test:render` keeps it that way
 * (decisions/12-render-validity-gate.md). Golden tests agree with the emitter;
 * only the engine can agree with PlantUML.
 */

import type { Call, CallGraph, CallNode, CallNodeId, CallParticipant } from '../../ir';

import { NO_BRANCHES_CAVEAT, STATIC_CALL_CAVEAT } from './disclosures';
import { sanitizeText } from './text';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

/**
 * Where an action's label came from.
 *
 * `'symbol'` is the callee's own name, which is all the language server ever
 * offers. `'declared'` is a name a human wrote on the callable — the
 * `@activity("Validate loan")` direction recorded under "Authored annotations"
 * in decisions/18-call-flow-activity-view.md.
 *
 * The distinction is carried rather than flattened because a reader must never
 * have to guess which they are looking at: a declared label is author metadata,
 * and the diagram says so in its legend rather than passing a human's caption off
 * as a symbol the server reported.
 */
export interface ActionLabel {
  readonly text: string;
  readonly source: 'symbol' | 'declared';
}

export interface EmitActivityDiagramOptions {
  /** Emitted as `title <text>` directly after `@startuml`. */
  readonly title?: string;
  /**
   * Author-declared action names, keyed by {@link CallNodeId}.
   *
   * Nothing populates this yet — tag parsing is a follow-up card, and decision 18
   * is explicit that it must stay *declared* metadata rather than anything
   * inferred. The seam exists here so that pass has somewhere to deliver to, and
   * so the provenance rule (see {@link ActionLabel}) is settled before the first
   * caller rather than after it.
   *
   * A declared name **decorates**: it changes what an action is called, never
   * which actions exist, their order, or their nesting.
   */
  readonly declaredNames?: ReadonlyMap<CallNodeId, string>;
}

/**
 * Neutral look. Deliberately shorter than the sequence header: there is no
 * `autonumber` here, because numbering actions would imply an execution sequence
 * the walk cannot vouch for, and the two `sequenceMessageAlign` /
 * `responseMessageBelowArrow` directives are sequence-only.
 */
export const DEFAULT_ACTIVITY_HEADER: readonly string[] = [
  'skinparam shadowing false',
  'skinparam defaultFontName Sans-Serif',
];

/** Disclosed when at least one action is labelled from an author-declared name. */
const DECLARED_LABEL_NOTICE =
  'Some actions are labelled from names declared in the source, not from the callable they call.';

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Render a {@link CallGraph} as PlantUML activity-diagram source, including the
 * `@startuml`/`@enduml` wrapper. Always ends with a newline.
 */
export function emitActivityDiagram(
  graph: CallGraph,
  options: EmitActivityDiagramOptions = {},
): string {
  const nodes = new Map<string, CallNode>(graph.nodes.map((node) => [node.id, node]));
  const participants = new Map<string, CallParticipant>(
    graph.participants.map((participant) => [participant.id, participant]),
  );

  const flow = emitFlow(graph, nodes, participants, options);
  const root = sanitizeText(nodes.get(graph.root)?.symbolName ?? graph.root);

  const lines: string[] = ['@startuml'];

  if (options.title !== undefined && options.title !== '') {
    lines.push(`title ${sanitizeText(options.title)}`);
  }

  lines.push('', ...DEFAULT_ACTIVITY_HEADER, '', 'start');

  if (flow.lines.length > 0) {
    lines.push(...flow.lines);
  }
  lines.push('stop');

  // A `start` wired straight to a `stop` is a valid, honest picture — the flow
  // really did contain nothing the server could see — but on its own it does not
  // say *why*. The legend does; see `footerLines`.
  const emptyExplanation =
    flow.lines.length === 0 ? `No actions: no calls were reported for ${root}.` : undefined;

  lines.push('', ...footerLines(graph, emptyExplanation, flow.declaredLabels > 0));

  lines.push('@enduml');
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

interface Flow {
  readonly lines: readonly string[];
  /** How many actions took an author-declared name; drives the legend notice. */
  readonly declaredLabels: number;
}

/**
 * Walk the graph from the root, emitting an action per call and a nested
 * partition around the calls an expanded callee makes.
 *
 * The traversal mirrors `orderCalls` in the harvest layer and the sequence
 * emitter's: pre-order, each callable expanded at most once, so a callee reached
 * twice shows both actions but only one nested partition. Any call the traversal
 * cannot reach from the root — not possible from a real walk, possible from a
 * hand-built graph — is emitted flat afterwards rather than silently dropped.
 */
function emitFlow(
  graph: CallGraph,
  nodes: ReadonlyMap<string, CallNode>,
  participants: ReadonlyMap<string, CallParticipant>,
  options: EmitActivityDiagramOptions,
): Flow {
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
  let declaredLabels = 0;

  const emitCall = (call: Call, indent: string): void => {
    emitted.add(call);
    const callee = nodes.get(call.to);
    if (callee === undefined) {
      // A call whose callee is not in `nodes` has no name and no owner; drawing
      // an action for it would be inventing both.
      lines.push(`${indent}' action omitted: ${sanitizeAction(call.to)}`);
      return;
    }

    const label = actionLabel(callee, options);
    if (label.source === 'declared') {
      declaredLabels += 1;
    }
    lines.push(`${indent}:${label.text};`);

    for (const note of markerNotes(call, callee, graph)) {
      lines.push(`${indent}${note}`);
    }

    const children = call.marker === undefined ? (bySource.get(call.to) ?? []) : [];
    if (children.length === 0 || expanded.has(call.to)) {
      return;
    }

    // The box means "we are now executing inside this callee's owner". It is
    // opened per *expansion* rather than per entity change, so the caller/callee
    // nesting is always drawn — even where a callable calls a sibling on its own
    // class, which a group-by-entity rule would flatten into a false claim that
    // both were called by the same caller.
    expanded.add(call.to);
    lines.push(`${indent}partition "${ownerName(callee, participants)}" {`);
    for (const child of children) {
      emitCall(child, `${indent}  `);
    }
    lines.push(`${indent}}`);
  };

  expanded.add(graph.root);
  for (const call of bySource.get(graph.root) ?? []) {
    emitCall(call, '');
  }

  for (const call of [...graph.calls].sort((a, b) => a.order - b.order)) {
    if (!emitted.has(call)) {
      emitCall(call, '');
    }
  }

  return { lines, declaredLabels };
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/**
 * `Owner.symbol()` — the qualified form, always.
 *
 * A leaf call has no partition of its own, so a bare `symbol()` would leave the
 * reader with no way to tell whose code runs. The owner name then appears both on
 * an action and on the box below it when that call is expanded; that repetition
 * is the price of never losing either fact (decision 18).
 */
function actionLabel(callee: CallNode, options: EmitActivityDiagramOptions): ActionLabel {
  const declared = options.declaredNames?.get(callee.id);
  if (declared !== undefined) {
    const text = sanitizeAction(declared);
    if (text !== '') {
      return { text, source: 'declared' };
    }
  }
  const owner = sanitizeAction(ownerOf(callee));
  const name = sanitizeAction(callee.symbolName);
  return { text: owner === '' ? `${name}()` : `${owner}.${name}()`, source: 'symbol' };
}

/**
 * The owner as the *node* knows it — parsed back out of the participant id
 * rather than looked up, so an action can be labelled even on a graph whose
 * participant list is incomplete. {@link makeParticipantId} builds these as
 * `<uri>#<container>` and `external:<name>`.
 */
function ownerOf(callee: CallNode): string {
  const id = callee.participantId;
  const hash = id.lastIndexOf('#');
  if (hash >= 0) {
    return id.slice(hash + 1);
  }
  return id.startsWith('external:') ? id.slice('external:'.length) : id;
}

/**
 * The partition label. Prefers the participant's display name, which is what the
 * sequence view puts on a lifeline, and falls back to the id-derived owner so a
 * hand-built graph still gets a box rather than an empty one.
 */
function ownerName(
  callee: CallNode,
  participants: ReadonlyMap<string, CallParticipant>,
): string {
  const declared = participants.get(callee.participantId)?.name;
  const name = sanitizeText(declared ?? ownerOf(callee));
  return name === '' ? 'unknown' : name;
}

/**
 * {@link sanitizeText}, plus the one character an action label owns: `;` ends an
 * activity, so a symbol name containing one would cut its own label in half and
 * leave the remainder as a stray statement. PlantUML parses it either way —
 * `npm run test:render` says so — which is precisely why it needs a test rather
 * than a crash to catch it.
 */
function sanitizeAction(value: string): string {
  return sanitizeText(value.replace(/;/g, ' '));
}

// ---------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------

/**
 * The annotation explaining why an action was not followed further. Both markers
 * are a `note right` on the action itself, so the disclosure sits against the
 * step it is about and names it.
 *
 * Note the shape of what is *not* here: no loop-back arrow for recursion, no
 * `...` for truncation. See the module header.
 */
function markerNotes(call: Call, callee: CallNode, graph: CallGraph): string[] {
  const name = sanitizeText(callee.symbolName);
  if (call.marker === 'recursion') {
    return [`note right: recursive call — ${name}() is not expanded again`];
  }
  if (call.marker === 'truncated') {
    return [
      `note right: depth limit ${graph.meta.maxDepth} reached — calls made by ${name}() are not shown`,
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Footer disclosures
// ---------------------------------------------------------------------------

/**
 * One `legend`, holding every disclosure the diagram owes its reader.
 *
 * A single block rather than several: PlantUML keeps only the **last** `legend`
 * in a diagram, so a second one would silently delete the first. The sequence
 * emitter can afford `note across` for its standing caveat because it has
 * lifelines to span; an activity diagram has no such construct, so everything
 * lands here.
 *
 * Order is fixed and deliberate — why the picture is empty (when it is), what a
 * static walk cannot promise, that no branch is drawn, where a label came from,
 * then what the harvest itself could not reach.
 */
function footerLines(
  graph: CallGraph,
  emptyExplanation: string | undefined,
  hasDeclaredLabels: boolean,
): string[] {
  const sections: string[][] = [];

  if (emptyExplanation !== undefined) {
    sections.push([emptyExplanation]);
  }
  sections.push([...STATIC_CALL_CAVEAT]);
  sections.push([...NO_BRANCHES_CAVEAT]);
  if (hasDeclaredLabels) {
    sections.push([DECLARED_LABEL_NOTICE]);
  }

  const bullets = (graph.meta.notes ?? []).map((note) => `* ${sanitizeText(note)}`);
  if (bullets.length > 0) {
    sections.push(['Partial data — this diagram is not a complete picture:', ...bullets]);
  }

  const body = sections.flatMap((section, index) => (index === 0 ? section : ['', ...section]));
  return ['legend', ...body, 'endlegend'];
}
