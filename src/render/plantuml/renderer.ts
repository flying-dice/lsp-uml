/**
 * The PlantUML renderer behind the pluggable renderer port (decisions/03).
 *
 * Thin by design: all the mapping lives in {@link emitClassDiagram}, which the
 * preview and export cards can also call directly when they only want text.
 */

import type { UmlModel } from '../../ir';
import type { RenderArtifact, Renderer } from '../types';

import type { EmitClassDiagramOptions } from './emit';
import { emitClassDiagram } from './emit';

/** The IANA-style media type PlantUML source is served as. */
export const PLANTUML_MIME_TYPE = 'text/vnd.plantuml';

export const plantumlRenderer: Renderer<EmitClassDiagramOptions> = {
  id: 'plantuml',
  label: 'PlantUML',
  render(model: UmlModel, options?: EmitClassDiagramOptions): RenderArtifact {
    return {
      kind: 'text',
      mimeType: PLANTUML_MIME_TYPE,
      content: emitClassDiagram(model, options),
    };
  },
};
