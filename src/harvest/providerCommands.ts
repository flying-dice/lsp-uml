/**
 * The single choke point through which VS Code provider commands are executed.
 *
 * CLAUDE.md's boundary 2 says only `src/harvest/**` may touch provider
 * commands; this module narrows that further to one function, so the whole
 * codebase has exactly one `executeCommand('vscode.execute…')` call site. The
 * rest of the harvest layer — and the card-01 spike in
 * `src/test/integration/` — goes through {@link executeProvider}.
 *
 * Command inventory and return shapes: docs/04-research-lsp-capabilities.md §1.
 */

import * as vscode from 'vscode';

import type { RetryOptions, RetryOutcome } from './retry';
import { isNonEmptyArray, retryUntil } from './retry';

/**
 * The provider commands the harvest layer is allowed to issue. Keeping them in
 * a closed union means a typo is a compile error rather than a silent
 * `undefined` at run time (VS Code resolves unknown commands to a rejection).
 */
export const PROVIDER_COMMANDS = {
  documentSymbols: 'vscode.executeDocumentSymbolProvider',
  definition: 'vscode.executeDefinitionProvider',
  typeDefinition: 'vscode.executeTypeDefinitionProvider',
  implementation: 'vscode.executeImplementationProvider',
  hover: 'vscode.executeHoverProvider',
  references: 'vscode.executeReferenceProvider',
  prepareTypeHierarchy: 'vscode.prepareTypeHierarchy',
  supertypes: 'vscode.provideSupertypes',
  subtypes: 'vscode.provideSubtypes',
  prepareCallHierarchy: 'vscode.prepareCallHierarchy',
  outgoingCalls: 'vscode.provideOutgoingCalls',
  incomingCalls: 'vscode.provideIncomingCalls',
} as const;

export type ProviderCommand = (typeof PROVIDER_COMMANDS)[keyof typeof PROVIDER_COMMANDS];

/**
 * Execute one provider command. Rejections are *not* swallowed here — the
 * retry wrapper decides what a failure means — but note that VS Code resolves
 * rather than rejects when a provider simply has no answer, so `undefined` is
 * the common "nothing to say" reply.
 */
export async function executeProvider<T>(
  command: ProviderCommand,
  ...args: readonly unknown[]
): Promise<T | undefined> {
  return vscode.commands.executeCommand<T>(command, ...args);
}

/**
 * Execute a provider command that is expected to return a list, retrying with
 * backoff while the answer is empty.
 *
 * This is the warm-up mitigation from docs/04-research-lsp-capabilities.md §5:
 * a server that is still indexing answers `undefined`/`[]` and is
 * indistinguishable from a server that genuinely has nothing to say, so we
 * retry a bounded number of times and then report the emptiness as *degraded*
 * rather than as an error. Always resolves.
 */
export async function executeProviderList<T>(
  command: ProviderCommand,
  args: readonly unknown[],
  options?: RetryOptions,
): Promise<RetryOutcome<readonly T[]>> {
  return retryUntil<readonly T[]>(
    async () => (await executeProvider<readonly T[]>(command, ...args)) ?? [],
    isNonEmptyArray,
    [],
    options,
    command,
  );
}
