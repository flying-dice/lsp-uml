import Mocha from 'mocha';

/**
 * Entry point the extension host calls (`--extensionTestsPath`).
 *
 * The suite is loaded with a dynamic import rather than mocha's usual file
 * glob: esbuild bundles this file, so at run time there are no test files on
 * disk to discover. The import must stay dynamic — a static one would be
 * hoisted and would call `describe` before mocha has published its globals.
 */
export async function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'bdd', color: true, timeout: 60_000 });
  mocha.suite.emit('pre-require', globalThis, 'integration', mocha);

  await import('./extension.smoke.test');
  await import('./lspProbe.test');
  await import('./harvest.test');
  await import('./preview.test');
  await import('./commands.test');

  const failures = await new Promise<number>((resolve) => {
    mocha.run(resolve);
  });

  if (failures > 0) {
    throw new Error(`${failures} integration test(s) failed.`);
  }
}
