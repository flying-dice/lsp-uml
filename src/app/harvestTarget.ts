/**
 * "What did the user point at?" — the one answer three use cases share.
 *
 * The class-diagram, canvas and 3D-view commands all begin the same way: take
 * the URI a context menu passed (or fall back to the active editor), find out
 * whether it is a file or a folder, and name the diagram after it. Card 31
 * (DRY 0.35) found that resolution written out three times, along with three
 * private copies of `basename` — a fourth lived in the sequence command and two
 * more in `src/harvest/`.
 *
 * The three copies were identical, which is the tell: this is not a coincidence
 * of shape, it is one rule — "a diagram is about a file or a folder, and it is
 * called after it" — that the three commands *share* rather than each own.
 *
 * The sequence command is deliberately not a client: its target is a cursor,
 * not a URI (see the header of ./sequenceDiagramCommand.ts). It uses only
 * {@link basenameOfUri}, for a log line.
 *
 * `src/harvest/passes/structure.ts`'s copy is left alone on purpose. It is
 * behind the port and answers a different question (naming a *document* being
 * harvested), and reaching across the boundary to share a four-line string
 * function is a worse trade than the duplication.
 * TODO: clean-code (card 31, DRY 0.3) — if `src/harvest/` ever grows a second
 * copy, give that package its own local helper rather than importing this one.
 */

import * as vscode from 'vscode';

import type { HarvestScope } from '../ir';
import { basenameOfPath } from './exportNaming';

/** A resolved harvest target: the scope to harvest, and what to call it. */
export interface HarvestTarget {
  readonly scope: HarvestScope;
  /** Basename of the file or folder — the diagram and panel title. */
  readonly title: string;
}

/**
 * The last path segment of a URI.
 *
 * Delegates the string work to `./exportNaming.ts`, which already owned it
 * (`basenameOfPath`) and is `vscode`-free and unit-tested. The fallback to the
 * whole path is what the commands' private copies did: a URI whose path is a
 * single segment, or empty, still has to produce *some* title.
 */
export function basenameOfUri(uri: vscode.Uri): string {
  return basenameOfPath(uri.path) || uri.path;
}

/**
 * Resolve what the user pointed at into a harvest target, or `undefined` when
 * they pointed at nothing (the palette with no active editor).
 *
 * A context menu hands us a URI with no indication of what it is, so the type
 * comes from `fs.stat`. A URI that cannot be stat'ed (an untitled or virtual
 * document) is treated as a file: the harvest will produce an honest empty
 * model with a note rather than a dialog about statting.
 */
export async function resolveHarvestTarget(
  resource: vscode.Uri | undefined,
): Promise<HarvestTarget | undefined> {
  const uri = resource ?? vscode.window.activeTextEditor?.document.uri;
  if (uri === undefined) {
    return undefined;
  }

  let isDirectory = false;
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    isDirectory = stat.type === vscode.FileType.Directory;
  } catch {
    isDirectory = false;
  }

  return {
    scope: { kind: isDirectory ? 'folder' : 'file', uri: uri.toString() },
    title: basenameOfUri(uri),
  };
}
