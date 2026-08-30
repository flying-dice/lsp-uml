/**
 * Pass 4 — display signatures from the hover provider
 * (decisions/15-hover-display-signatures.md).
 *
 * The thinking is in `../signaturePlan.ts` and is pure: which members want a
 * hover, what the budget cuts, how the answers fold back in. What is left here
 * is one `executeHoverProvider` call per planned request, run with the harvest's
 * concurrency limit.
 */

import * as vscode from 'vscode';

import type { Range, UmlEntity } from '../../ir';
import type { PlainHover } from '../hoverSignature';
import { hoverMarkdown } from '../hoverSignature';
import type { CancellationLike, HarvestOptions } from '../../ir/ports';
import { PROVIDER_COMMANDS, executeProviderList } from '../providerCommands';
import type { RetryOptions } from '../retry';
import { mapWithConcurrency } from '../retry';
import { applySignatures, planSignatureLookups, signatureCapNote } from '../signaturePlan';
import type { ProgressReporter } from './progress';

/**
 * This pass runs *after* the structural pass, so the server has already proven
 * it answers. A hover that is still empty on the second ask is a member the
 * server has nothing to say about, not a cold start — so the budget is short,
 * and it is per member: one slow hover must not hold up 500 others.
 */
const SIGNATURE_RETRY: RetryOptions = {
  attempts: 2,
  initialDelayMs: 150,
  timeoutMs: 5_000,
};

/**
 * Hover requests one harvest will spend. Roughly ten members per file at the
 * 500-file cap would be 5 000 round trips; 500 is about 2 s against a warm
 * tsserver and covers every fixture in `corpus/` many times over. Past it the
 * remaining members keep their bare names and `meta.notes` says so — the same
 * "truncate loudly" policy as `maxFiles`.
 */
const DEFAULT_MAX_SIGNATURE_LOOKUPS = 500;

export interface SignatureResult {
  readonly entities: readonly UmlEntity[];
  readonly notes: readonly string[];
}

function isCancelled(cancellation: CancellationLike | undefined): boolean {
  return cancellation?.isCancellationRequested === true;
}

export async function enrichSignatures(
  entities: readonly UmlEntity[],
  memberAnchors: ReadonlyMap<string, readonly Range[]>,
  options: HarvestOptions,
  concurrency: number,
  progress: ProgressReporter,
): Promise<SignatureResult> {
  if ((options.signatures ?? 'on') === 'off' || isCancelled(options.cancellation)) {
    return { entities, notes: [] };
  }

  const limit = options.maxSignatureLookups ?? DEFAULT_MAX_SIGNATURE_LOOKUPS;
  const plan = planSignatureLookups(entities, memberAnchors, limit);
  const capNote = signatureCapNote(plan, limit);
  const notes = capNote === undefined ? [] : [capNote];

  if (plan.requests.length === 0) {
    return { entities, notes };
  }

  progress.retotal(progress.total + plan.requests.length);

  const markdown = await mapWithConcurrency(plan.requests, concurrency, async (request) => {
    if (isCancelled(options.cancellation)) {
      return undefined;
    }
    const outcome = await executeProviderList<PlainHover>(
      PROVIDER_COMMANDS.hover,
      [
        vscode.Uri.parse(request.uri),
        new vscode.Position(request.at.start.line, request.at.start.character),
      ],
      SIGNATURE_RETRY,
    );
    progress.step('signatures');
    return outcome.degraded ? undefined : hoverMarkdown(outcome.value);
  });

  return { entities: applySignatures(entities, plan.requests, markdown), notes };
}
