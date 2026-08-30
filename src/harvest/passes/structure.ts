/**
 * Passes 2 and 3 — the cold-start ladder, and the structural read it protects.
 *
 * This is the "warm-up collaborator": everything the harvest knows about
 * *whether a server is answering yet*, on the `documentSymbol` side. The policy
 * it enforces on the hierarchy side lives in `../readiness.ts`, which is pure;
 * this module is the part that has to touch `vscode`.
 *
 * ## Optimistic first, ladder only if it looks cold
 *
 * Every file is read with the cheap steady-state policy. Only if the whole scope
 * came back with *nothing* is it worth suspecting a cold server, and only then
 * is the backoff ladder paid and the scope read again.
 *
 * The alternative — warm up first, always — makes the common case (a warm
 * server) pay for the rare one, and makes the harmless case (a genuinely empty
 * file) pay twice over: card 01 measured 26 s on one re-export barrel, and a
 * warm-up-first draft took 36 s on the same file.
 *
 * ## What `warm` does and does not mean
 *
 * It means "some `documentSymbol` query answered", and that is *all* it means.
 * Card 21: on `redhat.java`'s default Hybrid launch mode a syntax-only server
 * answers document symbols in about 1.3 s while the real jdtls is still
 * importing, so this flag goes true long before the server can answer anything
 * else. It is therefore used only to skip the cold-start ladder — never as
 * evidence that a *hierarchy* query's empty answer is meaningful.
 */

import * as vscode from 'vscode';

import type { MappedDocument, PlainDocumentSymbol } from '../mapSymbols';
import { mapDocument } from '../mapSymbols';
import type { CancellationLike, HarvestOptions } from '../../ir/ports';
import { PROVIDER_COMMANDS, executeProviderList } from '../providerCommands';
import type { RetryOptions } from '../retry';
import { mapWithConcurrency } from '../retry';
import type { ProgressReporter } from './progress';

/**
 * The cold-start ladder — roughly 7 s of patience, paid at most once per source
 * instance and only when a whole scope came back empty. Card 01 measured the
 * first `documentSymbol` of a session failing and the second succeeding ~400 ms
 * later; the longer tail is headroom for jdtls/Roslyn, which start far slower.
 */
export const WARMUP_RETRY: RetryOptions = {
  attempts: 6,
  initialDelayMs: 300,
  maxDelayMs: 2_500,
  timeoutMs: 20_000,
};

/**
 * Once the server has answered anything at all, an empty reply almost always
 * means the file genuinely has no symbols — a re-export barrel, a config file, a
 * README. Retrying those is how card 01's first attempt spent 26 seconds on one
 * empty file. Two attempts is the compromise.
 */
export const STEADY_RETRY: RetryOptions = {
  attempts: 2,
  initialDelayMs: 250,
  timeoutMs: 10_000,
};

export interface StructurePassOptions {
  readonly warmupRetry?: RetryOptions;
  readonly steadyRetry?: RetryOptions;
}

export interface StructureResult {
  readonly documents: readonly MappedDocument[];
  readonly notes: readonly string[];
}

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

function basename(uri: vscode.Uri): string {
  return uri.path.split('/').pop() ?? uri.path;
}

export class StructurePass {
  /** "Some `documentSymbol` query answered" — see the note on the module. */
  private warm = false;

  constructor(private readonly options: StructurePassOptions = {}) {}

  /** True once the server has proven it answers document symbols. */
  get symbolsAnswered(): boolean {
    return this.warm;
  }

  async run(
    files: readonly vscode.Uri[],
    options: HarvestOptions,
    concurrency: number,
    progress: ProgressReporter,
  ): Promise<StructureResult> {
    const notes: string[] = [];

    const readAll = async (): Promise<(MappedDocument | undefined)[]> =>
      mapWithConcurrency(files, concurrency, async (uri) => {
        if (isCancelled(options.cancellation)) {
          return undefined;
        }
        const symbols = await this.readSymbols(uri, notes);
        progress.step(basename(uri));
        return symbols === undefined ? undefined : mapDocument(uri.toString(), symbols);
      });

    let documents = await readAll();
    const firstFile = files[0];
    if (
      firstFile !== undefined &&
      !this.warm &&
      !isCancelled(options.cancellation) &&
      documents.every((document) => document === undefined || document.entities.length === 0)
    ) {
      if (await this.warmUp(firstFile)) {
        documents = await readAll();
      } else {
        notes.push(
          'No symbols were reported for any file in scope. Either these files declare no types, ' +
            'or the language server for them never became ready.',
        );
      }
    }

    return {
      documents: documents.filter((document): document is MappedDocument => document !== undefined),
      notes,
    };
  }

  /**
   * Try to prove the server is alive by asking one file for symbols with the
   * full backoff ladder. Returns whether it answered.
   *
   * There is no "is the server ready" API (vscode#169566), so this is the only
   * evidence available. A file that is legitimately empty can never produce it —
   * hence the caller's note about not being able to tell the two apart.
   */
  private async warmUp(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.openTextDocument(uri);
    } catch {
      return false;
    }
    const outcome = await executeProviderList<PlainDocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [uri],
      this.options.warmupRetry ?? WARMUP_RETRY,
    );
    if (!outcome.degraded) {
      this.warm = true;
    }
    return this.warm;
  }

  /**
   * One `executeDocumentSymbolProvider` call on the steady-state policy.
   *
   * Returns `undefined` only when the document could not be opened at all
   * (binary, deleted, unreadable); an empty array is a legitimate answer and is
   * mapped to zero entities without comment.
   */
  private async readSymbols(
    uri: vscode.Uri,
    notes: string[],
  ): Promise<readonly PlainDocumentSymbol[] | undefined> {
    try {
      // Fires didOpen so the server indexes the file. Documents opened this way
      // are not shown and are garbage collected once unreferenced, so we harvest
      // immediately (docs/04-research-lsp-capabilities.md §5).
      await vscode.workspace.openTextDocument(uri);
    } catch {
      notes.push(`Skipped ${basename(uri)}: the file could not be opened as text.`);
      return undefined;
    }

    const outcome = await executeProviderList<PlainDocumentSymbol>(
      PROVIDER_COMMANDS.documentSymbols,
      [uri],
      this.options.steadyRetry ?? STEADY_RETRY,
    );

    if (!outcome.degraded) {
      // The server has proven it answers *this* provider; stop paying the
      // cold-start ladder. It proves nothing about any other provider.
      this.warm = true;
    }
    return outcome.value;
  }
}
