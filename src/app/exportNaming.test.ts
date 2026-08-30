import { describe, expect, it } from 'vitest';

import {
  basenameOfPath,
  exportBaseName,
  pathOfUri,
  slugify,
  sourceFolderOf,
  stripExtension,
} from './exportNaming';

const ORDERS = 'file:///work/src/orders/order-service.ts';

describe('pathOfUri', () => {
  it('takes the path out of a file URI, fragment and query excluded', () => {
    expect(pathOfUri(ORDERS)).toBe('/work/src/orders/order-service.ts');
    expect(pathOfUri(`${ORDERS}#OrderService`)).toBe('/work/src/orders/order-service.ts');
    expect(pathOfUri('vscode-vfs://github/o/r/src/a.ts')).toBe('/o/r/src/a.ts');
  });

  it('treats something that is not a URI as a path', () => {
    expect(pathOfUri('/work/src/a.ts')).toBe('/work/src/a.ts');
  });
});

describe('slugify', () => {
  it('produces a name every filesystem accepts', () => {
    expect(slugify('order-service')).toBe('order-service');
    // Dots go too: `LendingService.checkout.svg` reads as a double extension.
    expect(slugify('LendingService.checkout')).toBe('LendingService-checkout');
    expect(slugify('UML — media.ts')).toBe('UML-media-ts');
    expect(slugify('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(slugify('...')).toBe('');
  });
});

describe('stripExtension / basenameOfPath', () => {
  it('drops one trailing extension, and never a leading dot', () => {
    expect(stripExtension('order-service.ts')).toBe('order-service');
    expect(stripExtension('order.service.ts')).toBe('order.service');
    expect(stripExtension('.eslintrc')).toBe('.eslintrc');
    expect(stripExtension('Cargo')).toBe('Cargo');
  });

  it('finds the last segment of a path', () => {
    expect(basenameOfPath('/work/src/orders/order-service.ts')).toBe('order-service.ts');
    expect(basenameOfPath('/work/src/orders/')).toBe('orders');
    expect(basenameOfPath('')).toBe('');
  });
});

describe('exportBaseName', () => {
  it('names a class diagram after the file it came from', () => {
    // features/export.feature: "a file `order-service.puml` is proposed next to
    // `src/orders/order-service.ts`".
    expect(exportBaseName({ kind: 'class', sourceUri: ORDERS }, 'order-service.ts')).toBe(
      'order-service',
    );
  });

  it('names a folder diagram after the folder', () => {
    expect(exportBaseName({ kind: 'class', sourceUri: 'file:///work/src/orders' }, 'orders')).toBe(
      'orders',
    );
  });

  it('names a sequence diagram after its callable, not its file', () => {
    // Several sequence diagrams come out of one file; naming them all after
    // the file would have each one propose to overwrite the last.
    expect(
      exportBaseName({ kind: 'sequence', sourceUri: ORDERS }, 'OrderService.cancelOrder'),
    ).toBe('OrderService-cancelOrder');
  });

  it('names an activity diagram after its callable too', () => {
    // Same rule and the same reason: an activity diagram is about a callable,
    // and one file holds many (decisions/18-call-flow-activity-view.md).
    expect(
      exportBaseName({ kind: 'activity', sourceUri: ORDERS }, 'OrderService.cancelOrder'),
    ).toBe('OrderService-cancelOrder');
  });

  it('falls back to the title, and then to a constant, when there is no URI', () => {
    // Not extension-stripped: a title is a display string, not a file name.
    expect(exportBaseName(undefined, 'UML — media.ts')).toBe('UML-media-ts');
    expect(exportBaseName(undefined, '...')).toBe('diagram');
    expect(exportBaseName({ kind: 'class' }, 'media.ts')).toBe('media-ts');
  });
});

describe('sourceFolderOf', () => {
  it('gives the containing folder for a file', () => {
    expect(sourceFolderOf(ORDERS)).toBe('file:///work/src/orders');
  });

  it('gives the folder itself for a folder scope', () => {
    expect(sourceFolderOf('file:///work/src/orders')).toBe('file:///work/src/orders');
    expect(sourceFolderOf('file:///work/src/orders/')).toBe('file:///work/src/orders');
  });

  it('has no answer without a source', () => {
    expect(sourceFolderOf(undefined)).toBeUndefined();
    expect(sourceFolderOf('')).toBeUndefined();
  });
});
