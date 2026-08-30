/**
 * Where an export is proposed, and what it is called
 * (boards/project-backlog/11, features/export.feature).
 *
 * Deliberately `vscode`-free and string-only, so the naming rules the spec
 * actually talks about — "a file `order-service.puml` is proposed next to
 * `src/orders/order-service.ts`" — are testable under bare vitest
 * (./exportNaming.test.ts) rather than only through a save dialog nobody can
 * drive. `src/app/exportCommand.ts` turns the strings this returns into a
 * `vscode.Uri`.
 *
 * URIs are picked apart by hand instead of through `vscode.Uri` for the same
 * reason. That is safe here because the only thing being read is the path, and
 * every URI reaching this module was produced by `Uri.toString()` in the first
 * place (an entity id, a harvest scope) — so it is already normalised.
 */

/** The path component of a URI string: after the authority, before `?` or `#`. */
export function pathOfUri(uri: string): string {
  const withoutFragment = uri.split('#')[0]?.split('?')[0] ?? uri;
  const schemeEnd = withoutFragment.indexOf('://');
  if (schemeEnd < 0) {
    // Not a URI at all — treat the whole thing as a path.
    return withoutFragment;
  }
  const afterScheme = withoutFragment.slice(schemeEnd + 3);
  const slash = afterScheme.indexOf('/');
  return slash < 0 ? '' : afterScheme.slice(slash);
}

export function basenameOfPath(path: string): string {
  const segments = path.split('/').filter((segment) => segment.length > 0);
  return segments[segments.length - 1] ?? '';
}

export function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? name : name.slice(0, dot);
}

/**
 * Everything a file name must not contain on any of the three platforms, plus
 * the dots — `LendingService.checkout.svg` reads as a double extension.
 */
export function slugify(value: string): string {
  return value
    .replace(/[.]/g, '-')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The base name (no extension) an export should propose.
 *
 * A class diagram or a canvas is named after the **file or folder it came
 * from**, which is what makes `order-service.ts` → `order-service.puml`. A
 * sequence or activity diagram is named after its **callable** instead: several
 * of those come out of one file, and naming them all after the file would have
 * each one propose to overwrite the last.
 */
export function exportBaseName(
  diagram:
    | {
        readonly kind?: 'class' | 'sequence' | 'activity' | 'usecase';
        readonly sourceUri?: string;
      }
    | undefined,
  title: string,
): string {
  if (!isCallableScoped(diagram?.kind) && diagram?.sourceUri !== undefined) {
    const name = basenameOfPath(pathOfUri(diagram.sourceUri));
    if (name !== '') {
      const slug = slugify(stripExtension(name));
      if (slug !== '') {
        return slug;
      }
    }
  }
  // The title is *not* extension-stripped: a title is a display string, not a
  // file name, and `OrderService.cancelOrder` would lose its method.
  return slugify(title) || 'diagram';
}

/**
 * The two diagram kinds that are about a *callable* rather than a file — and so
 * take their name from the title, which is the callable's qualified name.
 *
 * `undefined` counts as file-scoped: it is what the preview's untitled fallback
 * passes (src/app/exportArtifacts.ts), and that fallback has a `sourceUri` or it
 * has nothing.
 */
function isCallableScoped(
  kind: 'class' | 'sequence' | 'activity' | 'usecase' | undefined,
): boolean {
  // `'usecase'` is deliberately absent: a derived use-case view is about a
  // *folder*, so it takes its `.puml` name from that folder exactly as a
  // folder-scoped class diagram does (decisions/17-derived-use-case-view.md).
  return kind === 'sequence' || kind === 'activity';
}

/**
 * The folder a `.puml` should be proposed in: the diagram's own directory for a
 * file-scoped diagram, the folder itself for a folder-scoped one.
 *
 * "Is this a file?" is answered by "does the last segment have a dot?" rather
 * than by a `stat`. A stat would make this async for no gain: getting it wrong
 * only changes which directory the save dialog opens at, and the user is
 * looking at that dialog.
 */
export function sourceFolderOf(sourceUri: string | undefined): string | undefined {
  if (sourceUri === undefined || sourceUri === '') {
    return undefined;
  }
  const path = pathOfUri(sourceUri);
  const name = basenameOfPath(path);
  if (name === '' || !name.includes('.')) {
    return trimTrailingSlash(sourceUri);
  }
  const cut = sourceUri.lastIndexOf('/');
  return cut <= 0 ? undefined : sourceUri.slice(0, cut);
}

function trimTrailingSlash(uri: string): string {
  return uri.endsWith('/') ? uri.slice(0, -1) : uri;
}
