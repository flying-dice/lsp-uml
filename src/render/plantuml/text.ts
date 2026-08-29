/**
 * PlantUML text mechanics shared by the class and sequence emitters: escaping,
 * ordering, and identifier aliasing.
 *
 * Extracted when the sequence emitter arrived (boards/project-backlog/17) —
 * both diagram kinds need the same three things and must agree on them, since a
 * label sanitized one way in one diagram and another way in the other would be
 * a bug waiting for the first entity with a brace in its name.
 *
 * Pure, like everything under `src/render/`.
 */

// ---------------------------------------------------------------------------
// Ordering
// ---------------------------------------------------------------------------

/**
 * Code-unit ordering, deliberately not `localeCompare`: collation treats `.`,
 * `<` and `_` as low-weight punctuation and varies with the host's ICU data,
 * which would make golden output environment-dependent.
 */
export function compareStrings(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

// ---------------------------------------------------------------------------
// Escaping
// ---------------------------------------------------------------------------

/**
 * Make arbitrary text safe inside a quoted PlantUML label, on a member line, or
 * on a message arrow: collapse whitespace (newlines would end the statement),
 * drop braces (a `}` would close a class body early) and swap `"` for `'`
 * (PlantUML has no escape for a quote inside a quoted name).
 */
export function sanitizeText(value: string): string {
  return value.replace(/[{}]/g, '').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
}

/** {@link sanitizeText}, mapping "nothing left" back to `undefined`. */
export function sanitizeDetail(detail: string | undefined): string | undefined {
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
 * every id gets a sanitized alias. Assignment order is the emission order,
 * which makes the collision suffixes deterministic too.
 */
export class AliasTable {
  private readonly used = new Set<string>();
  private readonly byId = new Map<string, string>();

  assign(id: string, base: string): string {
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

  has(id: string): boolean {
    return this.byId.has(id);
  }

  /** Every id reaching an emitter has been assigned; missing is a bug. */
  require(id: string): string {
    const alias = this.byId.get(id);
    if (alias === undefined) {
      throw new Error(`No PlantUML alias assigned for id ${id}`);
    }
    return alias;
  }
}

export function sanitizeAlias(base: string): string {
  const cleaned = base.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (cleaned === '') {
    return 'E';
  }
  return /^[0-9]/.test(cleaned) ? `E_${cleaned}` : cleaned;
}
