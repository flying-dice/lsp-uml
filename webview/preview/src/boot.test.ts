/**
 * The boot payload and the theme read — the two things the client picks up out
 * of the document rather than off the bridge.
 */

import { describe, expect, it } from 'vitest';

import { BOOT_ELEMENT_ID, parseBoot } from './boot';
import { DARK_BODY_CLASSES, isDarkTheme } from './theme';

describe('parseBoot', () => {
  it('reads the source and the engine URI the host baked in', () => {
    expect(parseBoot('{"source":"@startuml\\n@enduml","plantumlUri":"https://x/plantuml.js"}')).toEqual(
      { source: '@startuml\n@enduml', plantumlUri: 'https://x/plantuml.js' },
    );
  });

  it('never throws on a missing or malformed block', () => {
    // A throw here would happen before a single listener was attached, leaving
    // a page with dead buttons and no explanation.
    for (const raw of [null, undefined, '', 'not json', '[]', '"a string"', 'null']) {
      expect(parseBoot(raw)).toEqual({ source: '', plantumlUri: '' });
    }
  });

  it('falls back field by field rather than all-or-nothing', () => {
    expect(parseBoot('{"source":"@startuml"}')).toEqual({ source: '@startuml', plantumlUri: '' });
    expect(parseBoot('{"plantumlUri":"https://x"}')).toEqual({ source: '', plantumlUri: 'https://x' });
    expect(parseBoot('{"source":42,"plantumlUri":[]}')).toEqual({ source: '', plantumlUri: '' });
  });

  it('names the element the host writes', () => {
    expect(BOOT_ELEMENT_ID).toBe('preview-boot');
  });
});

describe('isDarkTheme', () => {
  it('renders PlantUML’s dark palette for dark and high-contrast themes', () => {
    for (const token of DARK_BODY_CLASSES) {
      expect(isDarkTheme([token])).toBe(true);
    }
    expect(isDarkTheme(['vscode-body', 'vscode-dark'])).toBe(true);
  });

  it('renders the light palette for light themes', () => {
    expect(isDarkTheme([])).toBe(false);
    expect(isDarkTheme(['vscode-light'])).toBe(false);
  });

  it('does not mistake high-contrast-LIGHT for a dark theme', () => {
    // The prefix trap: 'vscode-high-contrast-light'.startsWith('vscode-high-contrast')
    // is true, which is why this matches whole class tokens.
    expect(isDarkTheme(['vscode-high-contrast-light'])).toBe(false);
  });
});
