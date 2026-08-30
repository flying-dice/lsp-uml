/**
 * The derived use-case view, delivered to the PlantUML preview
 * (boards/project-backlog/34, decisions/17-derived-use-case-view.md,
 * features/generate-use-case-diagram.feature).
 *
 * The driving side of the hexagon, and the closest twin of
 * `classDiagramCommand.ts`: both are about a *folder*, both resolve what the
 * user pointed at through `./harvestTarget.ts`, and both hand the preview a
 * finished diagram plus the recipe for re-making one. It constructs no adapters
 * — `src/extension.ts` builds the `UseCaseSource` and the preview host and
 * injects them.
 *
 * It touches `vscode` deliberately (progress, notifications — UX belongs to a
 * delivery adapter) but never a *provider* command; those stay behind the port
 * (CLAUDE.md boundary 2, eslint rule 3).
 *
 * ## The primary gesture is a folder, not a cursor
 *
 * A boundary is a *place in the tree*, so the gesture this command is designed
 * for is right-clicking a folder in the explorer. The palette works too and
 * falls back to the active editor's **folder** rather than to the file: a
 * one-file boundary is a legitimate question but almost never the one someone
 * means by "use cases", and answering the narrow question silently would look
 * like the wide one came back empty.
 *
 * ## Three outcomes, three sentences
 *
 * The port answers `'ok' | 'no-symbols' | 'unsupported'`, and each gets its own
 * message, because "nothing calls into this folder", "there was nothing here to
 * ask about" and "your language server cannot answer this" are three different
 * facts and only the first is a picture worth opening.
 *
 * An `'ok'` model with no use cases in it *is* opened: the emitter draws the
 * boundary with nothing inside and says so in the legend, which is a truer
 * answer than a dialog — the user asked about a folder and gets a picture of
 * that folder.
 */

import * as vscode from 'vscode';

import type { HarvestScope, UseCaseModel, UseCaseOptions, UseCaseSource } from '../ir';
import { contributingUrisOfUseCases } from '../ir';
import { emitUseCaseDiagram } from '../render';
import type { RefreshOutcome, RefreshRequest } from './diagramSession';
import type { HarvestTarget } from './harvestTarget';
import { resolveHarvestTarget } from './harvestTarget';
import { refreshOnSaveEnabled } from './liveUpdate';
import type { PreviewHost } from './previewHost';
import { useCaseLookupBudget } from './settings';

export interface UseCaseDiagramDeps {
  readonly useCases: UseCaseSource;
  /** The preview and its single diagram session, behind one owner (./previewHost.ts). */
  readonly preview: PreviewHost;
  /** The `LSP UML` output channel; owned and disposed by the composition root. */
  readonly log: vscode.OutputChannel;
}

export interface UseCaseDiagramCommand {
  /**
   * The `lsp-uml.generateUseCaseDiagram` handler.
   *
   * `resource` is what VS Code passes from the explorer context menu (the
   * clicked folder, or file). Absent — the command palette — means "the folder
   * the active editor is in".
   *
   * Never rejects: every failure mode ends in a message the user can act on.
   */
  run(resource?: vscode.Uri): Promise<void>;
}

/** The panel title, before a session appends any `(stale)` / `(pinned)` suffix. */
export function useCaseTitle(boundary: string): string {
  return `Use Cases — ${boundary}`;
}

/**
 * The diagram's own title, and the one place the UI names what this artefact is.
 *
 * "Derived", every time, and never "the use cases of your system" (decision 17).
 * The word is doing work: it is the difference between a claim about the code
 * and a claim about the product.
 */
export function useCaseDiagramTitle(boundary: string): string {
  return `${boundary} — derived use-case view`;
}

export function createUseCaseDiagramCommand(deps: UseCaseDiagramDeps): UseCaseDiagramCommand {
  async function run(resource?: vscode.Uri): Promise<void> {
    const target = await resolveHarvestTarget(resource);
    if (target === undefined) {
      void vscode.window.showWarningMessage(
        'LSP UML: right-click a folder in the Explorer, or open a file in one, to derive a use-case view.',
      );
      return;
    }

    const scope = boundaryScopeOf(target);

    let outcome: Awaited<ReturnType<UseCaseSource['harvestUseCases']>>;
    let cancelled = false;
    try {
      const run = await withProgress(deps.useCases, scope, target.title);
      outcome = run.outcome;
      cancelled = run.cancelled;
    } catch (error) {
      // The port contracts not to reject (src/ir/ports.ts), so this is a bug
      // rather than a weak language server. The stack goes to the channel; the
      // user gets a sentence.
      deps.log.appendLine(`[error] use cases for ${target.title}: ${describeError(error)}`);
      void vscode.window
        .showErrorMessage(
          `LSP UML: could not derive a use-case view for ${target.title}.`,
          'Show Details',
        )
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    logRun(deps.log, target.title, outcome.status, outcome.model, cancelled);

    if (cancelled) {
      vscode.window.setStatusBarMessage(
        `$(circle-slash) LSP UML: ${target.title} use cases cancelled`,
        5_000,
      );
      return;
    }

    if (outcome.status !== 'ok') {
      // Nothing to draw, and two different reasons for it. Leave any existing
      // preview alone — replacing a good diagram with an empty one loses the
      // user's context for no gain.
      void vscode.window
        .showWarningMessage(explain(outcome.status, target.title), 'Show Details')
        .then((choice) => {
          if (choice === 'Show Details') {
            deps.log.show(true);
          }
        });
      return;
    }

    present(target, scope, outcome.model);

    const notes = outcome.model.meta.notes ?? [];
    if (notes.length > 0) {
      vscode.window.setStatusBarMessage(
        `$(info) LSP UML: ${notes.length} caveat${notes.length === 1 ? '' : 's'} — see the diagram legend or the LSP UML output`,
        8_000,
      );
    }
  }

  function present(target: HarvestTarget, scope: HarvestScope, model: UseCaseModel): void {
    const boundary = model.boundary.name;
    const source = emitUseCaseDiagram(model, { title: useCaseDiagramTitle(boundary) });

    deps.preview.present(
      { kind: 'usecase', title: boundary, source, model, sourceUri: scope.uri },
      {
        kind: 'usecase',
        title: useCaseTitle(boundary),
        // The use cases' own files, plus the boundary as a scope. A caller
        // module's file is deliberately not in the set — see
        // `contributingUrisOfUseCases` for why, and for what that costs.
        contributingUris: contributingUrisOfUseCases(model),
        scope,
        refreshOnSave: refreshOnSaveEnabled,
        regenerate: (request) => regenerateFor(target, scope, request),
        log: (line) => {
          deps.log.appendLine(line);
        },
      },
    );
  }

  /**
   * A refresh is the same scan and the same emit as the original run —
   * re-derived from the same scope, so a live view can never drift into being a
   * view of something else. Quiet: no progress notification on a save.
   */
  async function regenerateFor(
    target: HarvestTarget,
    scope: HarvestScope,
    request: RefreshRequest,
  ): Promise<RefreshOutcome> {
    let outcome: Awaited<ReturnType<UseCaseSource['harvestUseCases']>>;
    try {
      // The budget is read again, fresh: a user who raises it and saves gets the
      // wider scan, exactly as re-running the command would.
      outcome = await deps.useCases.harvestUseCases(scope, {
        cancellation: request.cancellation,
        maxCallerLookups: useCaseLookupBudget(),
      });
    } catch (error) {
      deps.log.appendLine(`[error] refresh use cases ${target.title}: ${describeError(error)}`);
      return { status: 'failed', detail: `could not re-scan ${target.title}` };
    }

    if (request.cancellation.isCancellationRequested) {
      return { status: 'cancelled' };
    }

    logRun(deps.log, target.title, outcome.status, outcome.model, false);

    if (outcome.status === 'unsupported') {
      return { status: 'failed', detail: 'the language server stopped answering call hierarchy' };
    }
    if (outcome.status === 'no-symbols') {
      return { status: 'empty', detail: `no callables found in ${target.title}` };
    }

    const boundary = outcome.model.boundary.name;
    const source = emitUseCaseDiagram(outcome.model, { title: useCaseDiagramTitle(boundary) });
    // Recorded, not pushed: the session pushes the payload below through its own
    // target (./previewHost.ts).
    deps.preview.record({
      kind: 'usecase',
      title: boundary,
      source,
      model: outcome.model,
      sourceUri: scope.uri,
    });
    return {
      status: 'ok',
      payload: { kind: 'plantuml', source },
      contributingUris: contributingUrisOfUseCases(outcome.model),
    };
  }

  return { run };
}

// ---------------------------------------------------------------------------
// The target
// ---------------------------------------------------------------------------

/**
 * A boundary is a folder, so a file target is widened to the folder it is in.
 *
 * The shared `resolveHarvestTarget` answers "file or folder?" for three other
 * commands and is not taught a fourth notion of scope; the widening is this
 * command's own rule, and it is why the palette fallback (the active editor)
 * gives you the editor's *directory*. A file-scoped boundary is answerable — the
 * port accepts one — but nobody asks "what are the use cases of media.ts" by
 * clicking a folder, and answering the narrow question when the wide one was
 * meant reads as an empty result.
 */
function boundaryScopeOf(target: HarvestTarget): HarvestScope {
  if (target.scope.kind !== 'file' || target.scope.uri === undefined) {
    return target.scope;
  }
  const at = target.scope.uri.lastIndexOf('/');
  return at <= 0
    ? target.scope
    : { kind: 'folder', uri: target.scope.uri.slice(0, at) };
}

// ---------------------------------------------------------------------------
// The scan, wrapped in progress + cancellation
// ---------------------------------------------------------------------------

interface ProgressedRun {
  readonly outcome: Awaited<ReturnType<UseCaseSource['harvestUseCases']>>;
  readonly cancelled: boolean;
}

async function withProgress(
  useCases: UseCaseSource,
  scope: HarvestScope,
  title: string,
): Promise<ProgressedRun> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `LSP UML: finding who calls into ${title}`,
      cancellable: true,
    },
    async (progress, token) => {
      let reported = 0;
      const options: UseCaseOptions = {
        // vscode.CancellationToken satisfies CancellationLike structurally,
        // which is the whole reason the port declares it that way.
        cancellation: token,
        // `lsp-uml.useCase.maxCallerLookups` is read here, fresh, and passed
        // *in*: src/harvest is settings-free by contract (src/ir/ports.ts).
        maxCallerLookups: useCaseLookupBudget(),
        onProgress: ({ completed, total, label }) => {
          const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
          progress.report({ increment: percent - reported, message: label });
          reported = percent;
        },
      };
      const outcome = await useCases.harvestUseCases(scope, options);
      return { outcome, cancelled: token.isCancellationRequested };
    },
  );
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function explain(status: 'no-symbols' | 'unsupported', title: string): string {
  return status === 'unsupported'
    ? `LSP UML: the language server for ${title} answers no call hierarchy, so callers cannot be found.`
    : `LSP UML: no callable members found in ${title}. Only methods and constructors of types the ` +
        'symbol provider reports can become use cases.';
}

function logRun(
  log: vscode.OutputChannel,
  title: string,
  status: string,
  model: UseCaseModel,
  cancelled: boolean,
): void {
  const caps = model.meta.caps;
  log.appendLine(
    `[${model.meta.generatedAt}] use cases ${title}: ${status} — ` +
      `${model.useCases.length} use case(s), ${model.actors.length} actor(s), ` +
      `${model.links.length} link(s); scanned ${caps.callablesQueried}/${caps.callablesFound} callables` +
      (cancelled ? ' (cancelled)' : ''),
  );
  for (const note of model.meta.notes ?? []) {
    log.appendLine(`  - ${note}`);
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }
  return String(error);
}
