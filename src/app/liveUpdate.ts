/**
 * The delivery half of live update (boards/project-backlog/08,
 * features/live-update.feature): workspace events in, session bookkeeping out.
 *
 * Everything that decides *what should happen* lives in the `vscode`-free
 * ./diagramSession.ts. What lives here is everything that only VS Code can
 * answer or show:
 *
 * - `onDidSaveTextDocument` / `onDidChangeTextDocument` → the registry;
 * - `lsp-uml.refreshOnSave`, read fresh on every save so a settings change needs
 *   no reload;
 * - the status-bar item that carries the stale/pinned indicator while a diagram
 *   is open, and the two command handlers behind it.
 *
 * It executes no provider commands (CLAUDE.md boundary 2) — it never harvests;
 * it asks a session to, and the session calls back into the use case that owns
 * the harvest.
 *
 * ## Why change events matter as well as saves
 *
 * The spec's stale indicator is about the diagram no longer matching the code,
 * and code stops matching the moment it is *typed*, not when it is saved
 * (features/live-update.feature: "when a contributing file changes"). So a dirty
 * contributing document marks the session stale immediately; a save either
 * clears that by re-harvesting, or leaves it standing when auto-refresh is off
 * or the diagram is pinned.
 */

import * as vscode from 'vscode';

import { COMMAND_IDS } from './commandIds';
import type { DiagramSession } from './diagramSession';
import type { DiagramSessionRegistry } from './diagramSessionRegistry';

const CONFIG_SECTION = 'lsp-uml';
const REFRESH_ON_SAVE = 'refreshOnSave';

/**
 * `lsp-uml.refreshOnSave`, read fresh every time. Default `true`: a live diagram
 * is the point of the feature, and pinning is the way to opt out per diagram.
 */
export function refreshOnSaveEnabled(): boolean {
  return vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>(REFRESH_ON_SAVE, true);
}

export interface LiveUpdateDeps {
  readonly sessions: DiagramSessionRegistry;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface LiveUpdate {
  /** The {@link COMMAND_IDS.refreshDiagram} handler. */
  refreshDiagram(): Promise<void>;
  /** The {@link COMMAND_IDS.togglePinDiagram} handler. */
  togglePinDiagram(): Promise<void>;
  dispose(): void;
}

export function createLiveUpdate(deps: LiveUpdateDeps): LiveUpdate {
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = COMMAND_IDS.refreshDiagram;

  const disposables: vscode.Disposable[] = [
    status,
    vscode.workspace.onDidSaveTextDocument((document) => {
      deps.sessions.notifySaved(document.uri.toString());
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      // Only real edits, and only unsaved ones: a save fires a change event too
      // (with `isDirty` already false), and re-marking stale there would race
      // the refresh the save is about to trigger.
      if (event.contentChanges.length > 0 && event.document.isDirty) {
        deps.sessions.markDirty(event.document.uri.toString());
      }
    }),
    // The registry is `vscode`-free, so its unsubscribe is a plain function.
    {
      dispose: deps.sessions.onDidChange((session) => {
        render(session);
      }),
    },
  ];

  render(deps.sessions.active);

  function render(session: DiagramSession | undefined): void {
    if (session === undefined || session.disposed) {
      status.hide();
      return;
    }
    status.text = statusText(session);
    status.tooltip = tooltip(session);
    status.backgroundColor =
      session.warning !== undefined
        ? new vscode.ThemeColor('statusBarItem.warningBackground')
        : undefined;
    status.show();
  }

  async function refreshDiagram(): Promise<void> {
    const session = deps.sessions.active;
    if (session === undefined) {
      void vscode.window.showInformationMessage(
        'LSP UML: no diagram is open — generate one first.',
      );
      return;
    }
    deps.log.appendLine(`[session] manual refresh of ${session.title}`);
    await session.refresh('manual');
  }

  async function togglePinDiagram(): Promise<void> {
    const session = deps.sessions.active;
    if (session === undefined) {
      void vscode.window.showInformationMessage(
        'LSP UML: no diagram is open — generate one first.',
      );
      return;
    }
    // Read the flag *before* the toggle so the message describes the new state.
    const pinning = !session.pinned;
    await session.togglePin();
    vscode.window.setStatusBarMessage(
      pinning
        ? `$(pin) LSP UML: ${session.title} pinned — saves will not refresh it`
        : `$(pinned-dirty) LSP UML: ${session.title} unpinned — live again`,
      5_000,
    );
  }

  return {
    refreshDiagram,
    togglePinDiagram,
    dispose(): void {
      for (const disposable of disposables.splice(0)) {
        disposable.dispose();
      }
    },
  };
}

/**
 * Four states, four icons. Pinned wins over stale in the *label*, exactly as the
 * panel title does — the feature file says the pinned indicator replaces the
 * stale one — while the tooltip still admits the drift.
 */
function statusText(session: DiagramSession): string {
  if (session.status === 'refreshing') {
    return '$(sync~spin) LSP UML: refreshing';
  }
  if (session.pinned) {
    return '$(pin) LSP UML: pinned';
  }
  if (session.warning !== undefined) {
    return '$(warning) LSP UML: stale';
  }
  if (session.stale) {
    return '$(circle-slash) LSP UML: stale';
  }
  return '$(pulse) LSP UML: live';
}

function tooltip(session: DiagramSession): string {
  const lines = [session.displayTitle];
  if (session.pinned) {
    lines.push(
      session.stale
        ? 'Pinned, and the code has changed since. Unpin to catch up.'
        : 'Pinned: saves will not refresh this diagram.',
    );
  } else if (session.stale) {
    lines.push('The code has changed since this diagram was generated.');
  } else {
    lines.push('Up to date with the code it was generated from.');
  }
  if (session.warning !== undefined) {
    lines.push(`Last refresh: ${session.warning}`);
  }
  lines.push('Click to refresh.');
  return lines.join('\n');
}
