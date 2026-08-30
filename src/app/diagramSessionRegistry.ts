/**
 * Every live diagram session, and the fan-out of workspace events to them
 * (boards/project-backlog/08, features/live-update.feature).
 *
 * Split out of `./diagramSession.ts` by card 31 (SRP 0.5): that module was a
 * state machine *and* a registry *and* a set of IR traversal helpers. The state
 * machine stayed, the traversal moved to `src/ir/contributing.ts`, and this is
 * the registry.
 *
 * The split is not cosmetic. A session and the registry hold opposite kinds of
 * state — one diagram's staleness versus which panels are live — and they
 * change for opposite reasons: a session changes when the live-update *rules*
 * change, the registry changes when a *target* is added. Card 28 added a target
 * without touching a rule; card 08 added the rules without a second target.
 *
 * Sessions are keyed by target id, not by diagram: two sessions with the same
 * id would be fighting over one panel, so adopting one disposes the other.
 * That is what lets a PlantUML preview session and a canvas session be live
 * simultaneously and both hear every save.
 *
 * `vscode`-free, exactly as `./diagramSession.ts` is: saves arrive as URI
 * strings and the unsubscribe handles are plain functions. Only
 * `./liveUpdate.ts` turns editor events into calls on this.
 */

import type { DiagramSession } from './diagramSession';

export interface DiagramSessionRegistry {
  /**
   * Take ownership of a session, disposing any existing one with the same id
   * (they would be fighting over one panel). Returns the session.
   */
  adopt(session: DiagramSession): DiagramSession;
  /** The most recently adopted live session, if any. */
  readonly active: DiagramSession | undefined;
  readonly all: readonly DiagramSession[];
  notifySaved(uri: string): void;
  markDirty(uri: string): void;
  onDidChange(listener: (session: DiagramSession | undefined) => void): () => void;
  dispose(): void;
}

export function createDiagramSessionRegistry(): DiagramSessionRegistry {
  /** Insertion-ordered; the last entry is the most recently adopted. */
  const sessions = new Map<string, DiagramSession>();
  const unsubscribes = new Map<string, () => void>();
  const listeners = new Set<(session: DiagramSession | undefined) => void>();

  function announce(): void {
    const current = active();
    for (const listener of [...listeners]) {
      listener(current);
    }
  }

  function active(): DiagramSession | undefined {
    let last: DiagramSession | undefined;
    for (const session of sessions.values()) {
      if (!session.disposed) {
        last = session;
      }
    }
    return last;
  }

  function drop(id: string): void {
    unsubscribes.get(id)?.();
    unsubscribes.delete(id);
    sessions.delete(id);
  }

  return {
    adopt(session: DiagramSession): DiagramSession {
      const existing = sessions.get(session.id);
      if (existing !== undefined && existing !== session) {
        drop(session.id);
        // Detaches only — the panel belongs to the new session now.
        existing.dispose();
      }
      sessions.set(session.id, session);
      unsubscribes.set(
        session.id,
        session.onDidChange((changed) => {
          if (changed.disposed && sessions.get(changed.id) === changed) {
            drop(changed.id);
          }
          announce();
        }),
      );
      announce();
      return session;
    },
    get active() {
      return active();
    },
    get all() {
      return [...sessions.values()];
    },
    notifySaved(uri: string): void {
      for (const session of [...sessions.values()]) {
        session.notifySaved(uri);
      }
    },
    markDirty(uri: string): void {
      for (const session of [...sessions.values()]) {
        session.markDirty(uri);
      }
    },
    onDidChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose(): void {
      for (const session of [...sessions.values()]) {
        session.dispose();
      }
      sessions.clear();
      unsubscribes.clear();
      listeners.clear();
    },
  };
}
