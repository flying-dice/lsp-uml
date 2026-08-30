/**
 * Pass 1 — which files is this harvest about?
 *
 * The whole of it is one `vscode.workspace.findFiles` plus a truncation policy,
 * which is exactly why it is its own module: nothing else in the harvest needs
 * to know about globs, and this needs to know nothing about symbols.
 */

import * as vscode from 'vscode';

import type { HarvestScope } from '../../ir';
import type { HarvestOptions } from '../../ir/ports';

const DEFAULT_MAX_FILES = 500;
const DEFAULT_INCLUDE = '**/*';
const DEFAULT_EXCLUDE =
  '**/{node_modules,.git,dist,out,build,target,bin,obj,vendor,.venv,venv,__pycache__,.next,coverage}/**';

export interface EnumeratedFiles {
  readonly files: readonly vscode.Uri[];
  /** Non-empty when the scope was cut short; goes straight into `meta.notes`. */
  readonly notes: readonly string[];
}

export async function enumerateFiles(
  scope: HarvestScope,
  options: HarvestOptions,
): Promise<EnumeratedFiles> {
  const include = options.include ?? DEFAULT_INCLUDE;
  const exclude = options.exclude ?? DEFAULT_EXCLUDE;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;

  const pattern =
    scope.kind === 'folder' && scope.uri !== undefined
      ? new vscode.RelativePattern(vscode.Uri.parse(scope.uri), include)
      : include;

  // Ask for one more than the cap so truncation is detectable rather than
  // silent — a diagram missing half a workspace must say so.
  const found = await vscode.workspace.findFiles(pattern, exclude, maxFiles + 1);
  if (found.length > maxFiles) {
    return {
      files: found.slice(0, maxFiles),
      notes: [
        `Harvest truncated at ${maxFiles} files; narrow the scope or raise maxFiles for a complete diagram.`,
      ],
    };
  }
  return { files: found, notes: [] };
}
