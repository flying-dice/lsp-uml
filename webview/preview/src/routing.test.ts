/**
 * Message routing in the preview client.
 *
 * The interesting assertion here is the *second* describe: the client routes
 * through the real `isPreviewInbound`, so a message the host's guard rejects is
 * a message the webview drops. Before card 31 the webview had its own
 * hand-written `typeof message.source === 'string'` check and the two could
 * disagree without anything noticing.
 */

import { describe, expect, it } from 'vitest';

import {
  copySourceMessage,
  exportFailedMessage,
  exportResultMessage,
  isPreviewOutbound,
  readyMessage,
  renderFailedMessage,
  renderMessage,
  requestExportMessage,
} from '../../../src/preview/protocol';
import { routeInbound } from './routing';

describe('routeInbound', () => {
  it('routes a render message the host actually builds', () => {
    expect(routeInbound(renderMessage('@startuml\n@enduml'))).toEqual({
      kind: 'render',
      source: '@startuml\n@enduml',
    });
  });

  it('routes an export request the host actually builds', () => {
    expect(routeInbound(requestExportMessage('req-7', 'png', 2))).toEqual({
      kind: 'export',
      requestId: 'req-7',
      format: 'png',
      scale: 2,
    });
  });

  it('carries an empty source through rather than treating it as absent', () => {
    // `update('')` is a legal thing for the host to do; the pane should empty.
    expect(routeInbound(renderMessage(''))).toEqual({ kind: 'render', source: '' });
  });
});

describe('routeInbound — what it drops', () => {
  it('ignores anything that is not a message', () => {
    for (const raw of [null, undefined, 'render', 7, [], {}]) {
      expect(routeInbound(raw)).toEqual({ kind: 'ignore' });
    }
  });

  it('ignores the webview’s own outbound messages echoed back', () => {
    for (const message of [readyMessage(), copySourceMessage(), renderFailedMessage('x')]) {
      expect(routeInbound(message)).toEqual({ kind: 'ignore' });
    }
  });

  it('applies the same rules the host applies, not looser ones', () => {
    const good = requestExportMessage('req-1', 'png', 2);
    // Each of these passes the old hand-written check ("type is requestExport
    // and requestId is a string") and fails the real guard.
    expect(routeInbound({ ...good, requestId: '' })).toEqual({ kind: 'ignore' });
    expect(routeInbound({ ...good, format: 'pdf' })).toEqual({ kind: 'ignore' });
    expect(routeInbound({ ...good, scale: 0 })).toEqual({ kind: 'ignore' });
    expect(routeInbound({ ...good, scale: null })).toEqual({ kind: 'ignore' });
    expect(routeInbound({ type: 'render', source: 42 })).toEqual({ kind: 'ignore' });
  });
});

/**
 * The other half of what the bundle bought: the client posts messages built by
 * the protocol's own constructors, so the host's guard accepts every one of
 * them by construction rather than by inspection.
 */
describe('the outbound constructors the client posts through', () => {
  it('produces messages the host guard accepts', () => {
    const messages = [
      readyMessage(),
      copySourceMessage(),
      renderFailedMessage('The PlantUML engine could not be loaded: boom'),
      exportResultMessage('req-1', 'svg', '<svg/>'),
      exportResultMessage('req-2', 'png', 'iVBORw0KGgo='),
      exportFailedMessage('req-3', 'the rendered SVG could not be rasterised'),
    ];
    for (const message of messages) {
      expect(isPreviewOutbound(message)).toBe(true);
    }
  });

  it('stamps the type field the host switches on', () => {
    expect(readyMessage()).toEqual({ type: 'ready' });
    expect(copySourceMessage()).toEqual({ type: 'copySource' });
    expect(exportResultMessage('r', 'png', 'AAA')).toEqual({
      type: 'exportResult',
      requestId: 'r',
      format: 'png',
      data: 'AAA',
    });
  });
});
