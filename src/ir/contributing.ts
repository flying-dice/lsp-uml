/**
 * "Which files is this diagram made of?" — IR traversal, nothing else.
 *
 * These three functions walk `UmlModel` and `CallGraph` internals: entity and
 * member locations, relationship endpoint *ids* (which encode a URI —
 * docs/07-ir-reference.md), participant and call-site locations, and the shape
 * of a `HarvestScope`. That is IR knowledge, so it lives beside the IR.
 *
 * They used to live in `src/app/diagramSession.ts`, which meant the session
 * bookkeeping module also knew how an entity id is spelled and which fields of
 * a `CallGraph` carry a location. Card 31 (COUPLING 0.3, SRP 0.5) moved them
 * here: a session now asks the IR which files it came from and gets on with
 * staleness, debouncing and pinning.
 *
 * The consumer is `src/app/` — a diagram session's `contributingUris` and its
 * `contributes(uri)` check — but nothing here knows what a session is, and
 * nothing here imports `vscode`.
 */

import type { CallGraph } from './callGraph';
import type { HarvestScope, UmlModel } from './model';
import { parseEntityId } from './model';

/**
 * Which files a class diagram was built from.
 *
 * Entity and member locations are the obvious half. Relationship endpoints are
 * the half that is easy to miss: an edge may point at a supertype *outside* the
 * harvested scope (src/harvest/vscodeSymbolSource.ts's fallback finds subtypes
 * by asking the supertype), and editing that file genuinely changes the
 * diagram. Ids carry their URI (docs/07-ir-reference.md), so no extra data is
 * needed to recover it.
 *
 * Note the consequence of ids being `<uri>#<qualifiedName>`: a rename changes an
 * id, so a refresh is a delete+add rather than an update. That is fine for the
 * caller — the set is rebuilt wholesale from every successful refresh.
 */
export function contributingUrisOfModel(model: UmlModel): readonly string[] {
  const uris = new Set<string>();
  for (const entity of model.entities) {
    uris.add(entity.location.uri);
    for (const member of entity.members) {
      uris.add(member.location.uri);
    }
  }
  for (const relationship of model.relationships) {
    for (const id of [relationship.from, relationship.to]) {
      const parsed = parseEntityId(id);
      if (parsed !== undefined) {
        uris.add(parsed.uri);
      }
    }
  }
  return [...uris];
}

/**
 * Which files a sequence diagram was built from: the lifelines' declarations,
 * the callables on them, and the call sites. Externals carry no location and
 * contribute nothing — editing `lib.es5.d.ts` is not a thing the user does.
 */
export function contributingUrisOfGraph(graph: CallGraph): readonly string[] {
  const uris = new Set<string>();
  for (const participant of graph.participants) {
    if (participant.location !== undefined) {
      uris.add(participant.location.uri);
    }
  }
  for (const node of graph.nodes) {
    if (node.location !== undefined) {
      uris.add(node.location.uri);
    }
  }
  for (const call of graph.calls) {
    if (call.callSite !== undefined) {
      uris.add(call.callSite.uri);
    }
  }
  return [...uris];
}

/** Is `uri` inside the harvested scope? String comparison — URIs are normalised. */
export function scopeContains(scope: HarvestScope | undefined, uri: string): boolean {
  if (scope === undefined) {
    return false;
  }
  if (scope.kind === 'workspace') {
    return true;
  }
  if (scope.uri === undefined) {
    return false;
  }
  if (scope.kind === 'file') {
    return scope.uri === uri;
  }
  const folder = scope.uri.endsWith('/') ? scope.uri.slice(0, -1) : scope.uri;
  return uri.startsWith(`${folder}/`);
}
