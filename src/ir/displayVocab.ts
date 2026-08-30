/**
 * UML display vocabulary — the notation, not a renderer's styling.
 *
 * A UML visibility glyph is not a PlantUML detail and not a canvas detail: `+`
 * means public in the notation itself, and every view of the same member has to
 * agree about it. That makes it IR vocabulary, and `src/ir/` is the one place a
 * renderer *and* a webview may both import from (CLAUDE.md's boundary rules;
 * `vscode`-free like the rest of this package).
 *
 * ## Why this file exists
 *
 * It had already gone wrong. `src/render/plantuml/emit.ts` and
 * `webview/canvas/src/actions.ts` each kept a private copy of the table, and the
 * two had silently diverged: the canvas drew `private` with U+2212 MINUS SIGN
 * where the emitter writes ASCII `-`, so a picture and the `.puml` of the same
 * member disagreed about it (boards/project-backlog/31, DRY 0.55). Nobody
 * changed one and forgot the other on purpose — that is simply what two copies
 * of a lookup table do.
 *
 * ## ASCII, deliberately
 *
 * The emitter's set wins. PlantUML's class-body grammar reads `+`, `-`, `#`, `~`
 * as visibility markers and nothing else — U+2212 would be emitted as part of
 * the member's *name* — so the emitter has no freedom here, while the canvas
 * has. One vocabulary means the constrained side picks it.
 *
 * Whatever else a view adds around a glyph (the canvas's `title` tooltips, an
 * icon font, a colour) stays with that view: this is the notation, not the
 * presentation of it.
 */

import type { Visibility } from './model';

/**
 * UML visibility glyphs. `unknown` renders **nothing** — a server that reported
 * no modifier must never be drawn as `+`, in any view (see `Visibility` in
 * `./model.ts`).
 *
 * Keyed by the `Visibility` union rather than by `string`, so adding a member to
 * that union breaks every consumer until someone decides what it looks like.
 */
export const VISIBILITY_GLYPHS: Record<Visibility, string> = {
  public: '+',
  private: '-',
  protected: '#',
  package: '~',
  unknown: '',
};
