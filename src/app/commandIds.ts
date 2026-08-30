/**
 * The command ids this extension contributes, in one place.
 *
 * Card 31 (DRY 0.35) found `'lsp-uml.refreshDiagram'` written out three times
 * with nothing linking the copies: the `registerCommand` call in
 * `src/extension.ts`, the status-bar item's `command` in `./liveUpdate.ts`, and
 * `package.json`'s `contributes.commands`. Two of those three are TypeScript
 * and can share a constant; this is it.
 *
 * ## The copy that cannot be folded in
 *
 * `package.json` is the third, and it is unavoidable: VS Code reads the
 * manifest before any of our code runs, so a command id has to be spelled there
 * as a literal. What this module buys is that the manifest is now the *only*
 * other place — a renamed command is two coordinated edits (here and the
 * manifest) instead of four uncoordinated ones, and a typo in the host code
 * fails to compile rather than silently registering a command no menu points
 * at.
 *
 * `src/test/integration/**` deliberately keeps its own literals: a test that
 * imported the id it is asserting on would pass even if the id were wrong.
 */

/**
 * Every id, keyed by what the gesture does.
 *
 * `as const` rather than an enum so the values are the literal strings VS Code
 * wants, and so {@link CommandId} is the union of exactly those literals.
 */
export const COMMAND_IDS = {
  /** Class diagram for the clicked file/folder, or the active editor. */
  generateClassDiagram: 'lsp-uml.generateClassDiagram',
  /** Sequence diagram for the callable under the cursor. */
  generateSequenceDiagram: 'lsp-uml.generateSequenceDiagram',
  /** Activity diagram — the same walk as a call flow (decisions/18). */
  generateActivityDiagram: 'lsp-uml.generateActivityDiagram',
  /** The derived use-case view for the clicked folder (boards/project-backlog/34). */
  generateUseCaseDiagram: 'lsp-uml.generateUseCaseDiagram',
  /** The class-diagram harvest, delivered to the interactive canvas. */
  openInCanvas: 'lsp-uml.openInCanvas',
  /** The experimental 3D system view (boards/project-backlog/30). */
  open3dView: 'lsp-uml.open3dView',
  /** Re-harvest the diagram in the active session now. */
  refreshDiagram: 'lsp-uml.refreshDiagram',
  /** Pin/unpin the active session, so saves stop refreshing it. */
  togglePinDiagram: 'lsp-uml.togglePinDiagram',
  /** Export the diagram on screen as SVG, PNG or `.puml`. */
  exportDiagram: 'lsp-uml.exportDiagram',
  /** `exportDiagram('puml')` under its own name and menu entry. */
  savePlantumlSource: 'lsp-uml.savePlantumlSource',
} as const;

export type CommandId = (typeof COMMAND_IDS)[keyof typeof COMMAND_IDS];
