/**
 * IR → PlantUML class-diagram source (boards/project-backlog/05).
 *
 * Pure: no `vscode`, no I/O, no clock, no randomness. The same model and the
 * same options always produce byte-identical output — golden tests and the
 * preview's "did anything change?" check both depend on that.
 *
 * ## Mapping summary
 *
 * | IR                        | PlantUML                                      |
 * | ------------------------- | --------------------------------------------- |
 * | `class`                   | `class`                                       |
 * | `interface`               | `interface`                                   |
 * | `enum`                    | `enum`                                        |
 * | `struct`                  | `class … <<struct>>`                          |
 * | `trait`                   | `interface … <<trait>>`                       |
 * | `unknown`                 | `class … <<unknown>>`                         |
 * | class with abstract member| `abstract class` (UML: an abstract operation  |
 * |                           | makes its owning class abstract)              |
 * | `inheritance`             | `--\|>`                                       |
 * | `implementation`          | `..\|>`                                       |
 * | `association`             | `-->`                                         |
 * | `dependency`              | `..>`                                         |
 * | visibility                | `+` public, `-` private, `#` protected,       |
 * |                           | `~` package, nothing for `unknown`            |
 * | `isStatic` / `isAbstract` | `{static}` / `{abstract}` modifiers           |
 * | `method` / `constructor`  | trailing `()` so PlantUML files it as an      |
 * |                           | operation rather than an attribute            |
 *
 * ## Deliberate choices
 *
 * - **Aliases.** Every entity is declared as `class "<label>" as <alias>`. The
 *   label is the IR `qualifiedName` verbatim (so `Library.Book` and `Box<T>`
 *   read correctly); the alias is a sanitized, collision-free identifier,
 *   because PlantUML identifiers may not contain `.`, `<`, `>` or spaces.
 * - **Dangling endpoints.** `mergeModels` deliberately keeps relationships
 *   whose endpoints are out of harvest scope (docs/07-ir-reference.md). The
 *   default (`danglingEndpoints: 'stub'`) declares the missing endpoint as a
 *   `<<external>>` box so the edge is still visible and honestly marked as
 *   out-of-scope; `'skip'` drops those edges and leaves a `'` comment saying
 *   how many were dropped. Silently dropping them is never an option.
 * - **Member order** follows the IR. Harvest order is whatever the language
 *   server reported (not necessarily source order) but it *is* stable, so the
 *   emitter preserves it rather than imposing an order of its own; if members
 *   should be sorted, that belongs in harvest where the positions live.
 *   Entities and relationships *are* sorted here, since their IR order is
 *   merely first-seen across merged passes.
 * - **`detail` is display-only** (docs/07): it is sanitized (whitespace
 *   collapsed, braces removed so they cannot close the class body) and never
 *   parsed.
 */

import type {
  CompletenessLevel,
  EntityId,
  UmlEntity,
  UmlMember,
  UmlModel,
  UmlRelationship,
  Visibility,
} from '../../ir';
import { parseEntityId } from '../../ir';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface EmitClassDiagramOptions {
  /** Emitted as `title <text>` directly after `@startuml`. */
  readonly title?: string;
  /**
   * `'directory'` wraps entities in `package` blocks keyed by the directory of
   * their source URI, with the longest directory prefix common to every entity
   * stripped so the names read as `domain`, `services`, … Default `'none'`.
   */
  readonly groupBy?: 'none' | 'directory';
  /** How to handle relationship endpoints missing from `model.entities`. */
  readonly danglingEndpoints?: 'stub' | 'skip';
  /**
   * Header directives emitted verbatim before the entities. `false` emits none;
   * omitted uses {@link DEFAULT_HEADER}.
   */
  readonly skinparams?: readonly string[] | false;
  /** Set `false` to suppress the partial-data footer note. Default `true`. */
  readonly completenessNote?: boolean;
}

/** Neutral look: no attribute icons, no shadows, no empty compartments. */
export const DEFAULT_HEADER: readonly string[] = [
  'skinparam classAttributeIconSize 0',
  'skinparam shadowing false',
  'skinparam roundCorner 8',
  'skinparam defaultFontName Sans-Serif',
  'hide empty members',
];

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Render a {@link UmlModel} as PlantUML class-diagram source, including the
 * `@startuml`/`@enduml` wrapper. Always ends with a newline.
 */
export function emitClassDiagram(model: UmlModel, options: EmitClassDiagramOptions = {}): string {
  const entities = [...model.entities].sort(compareEntities);
  const aliases = new AliasTable();
  for (const entity of entities) {
    aliases.assign(entity.id, entity.qualifiedName);
  }

  const known = new Set(entities.map((entity) => entity.id));
  const stubMode = options.danglingEndpoints ?? 'stub';
  const relationships = [...model.relationships];
  const dangling = collectDanglingEndpoints(relationships, known);
  if (stubMode === 'stub') {
    for (const id of dangling) {
      aliases.assign(id, endpointLabel(id));
    }
  }

  const kept =
    stubMode === 'stub'
      ? relationships
      : relationships.filter((rel) => known.has(rel.from) && known.has(rel.to));
  const skipped = relationships.length - kept.length;

  const lines: string[] = ['@startuml'];

  if (options.title !== undefined && options.title !== '') {
    lines.push(`title ${sanitizeText(options.title)}`);
  }

  const header = options.skinparams === undefined ? DEFAULT_HEADER : options.skinparams;
  if (header !== false && header.length > 0) {
    lines.push('', ...header);
  }

  if (entities.length > 0) {
    lines.push('');
    lines.push(...emitEntities(entities, aliases, options.groupBy ?? 'none'));
  }

  if (stubMode === 'stub' && dangling.length > 0) {
    lines.push('', "' endpoints outside the harvest scope");
    for (const id of dangling) {
      lines.push(`class "${sanitizeText(endpointLabel(id))}" as ${aliases.require(id)} <<external>>`);
    }
  }

  if (skipped > 0) {
    lines.push(
      '',
      `' ${skipped} relationship(s) omitted: endpoint outside the harvest scope`,
    );
  }

  if (kept.length > 0) {
    lines.push('');
    for (const rel of sortRelationships(kept, aliases)) {
      lines.push(relationshipLine(rel, aliases));
    }
  }

  if (options.completenessNote !== false) {
    const note = completenessNote(model);
    if (note.length > 0) {
      lines.push('', ...note);
    }
  }

  lines.push('@enduml');
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

/**
 * Code-unit ordering, deliberately not `localeCompare`: collation treats `.`,
 * `<` and `_` as low-weight punctuation and varies with the host's ICU data,
 * which would make golden output environment-dependent.
 */
function compareStrings(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function compareEntities(a: UmlEntity, b: UmlEntity): number {
  return compareStrings(a.qualifiedName, b.qualifiedName) || compareStrings(a.id, b.id);
}

function emitEntities(
  entities: readonly UmlEntity[],
  aliases: AliasTable,
  groupBy: 'none' | 'directory',
): string[] {
  if (groupBy === 'none') {
    return entities.flatMap((entity) => entityBlock(entity, aliases, ''));
  }

  const groups = groupByDirectory(entities);
  const lines: string[] = [];
  for (const [index, group] of groups.entries()) {
    if (index > 0) {
      lines.push('');
    }
    lines.push(`package "${sanitizeText(group.name)}" {`);
    for (const entity of group.entities) {
      lines.push(...entityBlock(entity, aliases, '  '));
    }
    lines.push('}');
  }
  return lines;
}

interface DirectoryGroup {
  readonly name: string;
  readonly entities: readonly UmlEntity[];
}

/**
 * Bucket entities by the directory part of their source URI, stripping the
 * directory prefix every entity shares so package names stay short.
 */
function groupByDirectory(entities: readonly UmlEntity[]): DirectoryGroup[] {
  const directories = entities.map((entity) => directoryOf(entity.location.uri));
  const prefix = commonSegmentPrefix(directories);

  const buckets = new Map<string, UmlEntity[]>();
  for (const [index, entity] of entities.entries()) {
    const full = directories[index] ?? '';
    const name = packageName(full, prefix);
    const bucket = buckets.get(name);
    if (bucket) {
      bucket.push(entity);
    } else {
      buckets.set(name, [entity]);
    }
  }

  return [...buckets.entries()]
    .map(([name, grouped]) => ({ name, entities: grouped }))
    .sort((a, b) => compareStrings(a.name, b.name));
}

function directoryOf(uri: string): string {
  const at = uri.lastIndexOf('/');
  return at === -1 ? '' : uri.slice(0, at);
}

function commonSegmentPrefix(directories: readonly string[]): string[] {
  const first = directories[0];
  if (first === undefined) {
    return [];
  }
  let prefix = first.split('/');
  for (const directory of directories.slice(1)) {
    const segments = directory.split('/');
    let shared = 0;
    while (shared < prefix.length && shared < segments.length && prefix[shared] === segments[shared]) {
      shared += 1;
    }
    prefix = prefix.slice(0, shared);
  }
  return prefix;
}

function packageName(directory: string, prefix: readonly string[]): string {
  const rest = directory.split('/').slice(prefix.length).filter((segment) => segment !== '');
  return rest.length > 0 ? rest.join('/') : '(root)';
}

function entityBlock(entity: UmlEntity, aliases: AliasTable, indent: string): string[] {
  const alias = aliases.require(entity.id);
  const { keyword, stereotype } = declarationFor(entity);
  const head = `${indent}${keyword} "${sanitizeText(entity.qualifiedName)}" as ${alias}${
    stereotype === undefined ? '' : ` <<${stereotype}>>`
  }`;

  if (entity.members.length === 0) {
    return [head];
  }

  return [
    `${head} {`,
    ...entity.members.map((member) => `${indent}  ${memberLine(member)}`),
    `${indent}}`,
  ];
}

function declarationFor(entity: UmlEntity): { keyword: string; stereotype?: string } {
  switch (entity.kind) {
    case 'interface':
      return { keyword: 'interface' };
    case 'enum':
      return { keyword: 'enum' };
    case 'struct':
      return { keyword: 'class', stereotype: 'struct' };
    case 'trait':
      return { keyword: 'interface', stereotype: 'trait' };
    case 'unknown':
      return { keyword: 'class', stereotype: 'unknown' };
    case 'class':
      // UML: a class owning an abstract operation is itself abstract. The IR
      // has no entity-level flag, so this is derived, never guessed.
      return { keyword: entity.members.some((m) => m.isAbstract) ? 'abstract class' : 'class' };
  }
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const VISIBILITY_SYMBOL: Record<Visibility, string> = {
  public: '+',
  private: '-',
  protected: '#',
  package: '~',
  unknown: '',
};

function memberLine(member: UmlMember): string {
  const modifiers: string[] = [];
  if (member.isStatic === true) {
    modifiers.push('{static}');
  }
  if (member.isAbstract === true) {
    modifiers.push('{abstract}');
  }
  // Enum constants carry no visibility in UML notation.
  const visibility =
    member.kind === 'enumMember' ? '' : VISIBILITY_SYMBOL[member.visibility ?? 'unknown'];
  return [...modifiers, `${visibility}${memberBody(member)}`].join(' ');
}

function memberBody(member: UmlMember): string {
  const name = sanitizeText(member.name);
  const detail = sanitizeDetail(member.detail);
  const isOperation = member.kind === 'method' || member.kind === 'constructor';

  if (isOperation) {
    if (detail === undefined) {
      return `${name}()`;
    }
    // A server that reports `(a: string): void` already supplies the parens.
    return detail.startsWith('(') ? `${name}${detail}` : `${name}() : ${detail}`;
  }

  return detail === undefined ? name : `${name} : ${detail.replace(/^:\s*/, '')}`;
}

// ---------------------------------------------------------------------------
// Relationships
// ---------------------------------------------------------------------------

const ARROW: Record<UmlRelationship['kind'], string> = {
  inheritance: '--|>',
  implementation: '..|>',
  association: '-->',
  dependency: '..>',
};

/** Sorted by rendered arrow so the block is stable regardless of harvest order. */
function sortRelationships(
  relationships: readonly UmlRelationship[],
  aliases: AliasTable,
): UmlRelationship[] {
  return [...relationships].sort((a, b) => {
    const from = compareStrings(aliases.require(a.from), aliases.require(b.from));
    if (from !== 0) {
      return from;
    }
    const to = compareStrings(aliases.require(a.to), aliases.require(b.to));
    return to !== 0 ? to : compareStrings(a.kind, b.kind);
  });
}

function relationshipLine(relationship: UmlRelationship, aliases: AliasTable): string {
  const line = `${aliases.require(relationship.from)} ${ARROW[relationship.kind]} ${aliases.require(
    relationship.to,
  )}`;
  const label = sanitizeDetail(relationship.label);
  return label === undefined ? line : `${line} : ${label}`;
}

function collectDanglingEndpoints(
  relationships: readonly UmlRelationship[],
  known: ReadonlySet<EntityId>,
): EntityId[] {
  const missing = new Set<EntityId>();
  for (const relationship of relationships) {
    for (const endpoint of [relationship.from, relationship.to]) {
      if (!known.has(endpoint)) {
        missing.add(endpoint);
      }
    }
  }
  return [...missing].sort(
    (a, b) => compareStrings(endpointLabel(a), endpointLabel(b)) || compareStrings(a, b),
  );
}

/** A dangling endpoint is only an id; show its qualified name where we can. */
function endpointLabel(id: EntityId): string {
  return parseEntityId(id)?.qualifiedName ?? id;
}

// ---------------------------------------------------------------------------
// Completeness footer
// ---------------------------------------------------------------------------

const RANK: Record<CompletenessLevel, number> = { none: 0, partial: 1, full: 2 };

const AXIS_MESSAGE: Record<'members' | 'inheritance' | 'associations', Record<'none' | 'partial', string>> = {
  members: {
    none: 'members missing — no members were harvested',
    partial: 'members partial — some entities were only partially enumerated',
  },
  inheritance: {
    none: 'inheritance missing — the language server exposes no type hierarchy',
    partial: 'inheritance partial — the language server exposes no type hierarchy for some types',
  },
  associations: {
    none: 'associations missing — typed member references were not resolved',
    partial: 'associations partial — some typed member references were not resolved',
  },
};

/**
 * A footer note whenever the harvest did not complete every axis, so a partial
 * diagram is never presented as the whole truth (decisions/07, docs/07).
 * Returns an empty array when there is nothing to disclose.
 */
function completenessNote(model: UmlModel): string[] {
  const bullets: string[] = [];

  if (model.entities.length > 0) {
    for (const axis of ['members', 'inheritance', 'associations'] as const) {
      const worst = model.entities.reduce<CompletenessLevel>(
        (level, entity) =>
          RANK[entity.completeness[axis]] < RANK[level] ? entity.completeness[axis] : level,
        'full',
      );
      if (worst !== 'full') {
        bullets.push(`* ${AXIS_MESSAGE[axis][worst]}`);
      }
    }
  }

  for (const note of model.meta.notes ?? []) {
    bullets.push(`* ${sanitizeText(note)}`);
  }

  if (bullets.length === 0) {
    return [];
  }

  return [
    'note as PARTIAL_DATA',
    'Partial data — this diagram is not a complete picture:',
    ...bullets,
    'end note',
  ];
}

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------

/**
 * Make arbitrary text safe inside a quoted PlantUML label or on a member line:
 * collapse whitespace (newlines would end the statement), drop braces (a `}`
 * would close the class body early) and swap `"` for `'` (PlantUML has no
 * escape for a quote inside a quoted name).
 */
function sanitizeText(value: string): string {
  return value.replace(/[{}]/g, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
}

function sanitizeDetail(detail: string | undefined): string | undefined {
  if (detail === undefined) {
    return undefined;
  }
  const cleaned = sanitizeText(detail);
  return cleaned === '' ? undefined : cleaned;
}

// ---------------------------------------------------------------------------
// Aliases
// ---------------------------------------------------------------------------

/**
 * PlantUML identifiers may not contain `.`, `<`, `>`, spaces and friends, so
 * each entity id gets a sanitized alias. Assignment order is the (sorted)
 * emission order, which makes the collision suffixes deterministic too.
 */
class AliasTable {
  private readonly used = new Set<string>();
  private readonly byId = new Map<EntityId, string>();

  assign(id: EntityId, base: string): string {
    const existing = this.byId.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const root = sanitizeAlias(base);
    let alias = root;
    let suffix = 2;
    while (this.used.has(alias)) {
      alias = `${root}_${suffix}`;
      suffix += 1;
    }
    this.used.add(alias);
    this.byId.set(id, alias);
    return alias;
  }

  /** Every id reaching the emitter has been assigned; missing is a bug. */
  require(id: EntityId): string {
    const alias = this.byId.get(id);
    if (alias === undefined) {
      throw new Error(`No PlantUML alias assigned for entity id ${id}`);
    }
    return alias;
  }
}

function sanitizeAlias(base: string): string {
  const cleaned = base.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (cleaned === '') {
    return 'E';
  }
  return /^[0-9]/.test(cleaned) ? `E_${cleaned}` : cleaned;
}
