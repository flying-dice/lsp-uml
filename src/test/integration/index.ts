import Mocha from 'mocha';

/**
 * Entry point the extension host calls (`--extensionTestsPath`).
 *
 * The suite is loaded with a dynamic import rather than mocha's usual file
 * glob: esbuild bundles this file, so at run time there are no test files on
 * disk to discover. The import must stay dynamic — a static one would be
 * hoisted and would call `describe` before mocha has published its globals.
 *
 * Two disjoint suites, chosen by the runner (src/test/integration/runTests.ts):
 *
 *  - default — workspace `corpus/typescript/`, built-in language features only;
 *  - matrix (`LSP_UML_MATRIX=1`) — workspace `corpus/`, third-party language
 *    extensions installed. The default suites assert that the workspace folder
 *    *is* `corpus/typescript`, so the two cannot share a host.
 */
export async function run(): Promise<void> {
  const matrix = process.env.LSP_UML_MATRIX === '1';
  const capture = process.env.LSP_UML_CAPTURE !== undefined;
  // A cold jdtls can take minutes to answer its first request; the per-suite
  // timeouts in matrix.test.ts are what actually bound it.
  const mocha = new Mocha({ ui: 'bdd', color: true, timeout: matrix || capture ? 900_000 : 60_000 });
  mocha.suite.emit('pre-require', globalThis, 'integration', mocha);

  if (capture) {
    // A third, disjoint mode: workspace = this repository, so the harvest is
    // aimed at lsp-uml's own source. See ./capture.ts.
    await import('./capture');
  } else if (matrix) {
    await import('./matrix.test');
  } else {
    await import('./extension.smoke.test');
    await import('./lspProbe.test');
    // Before harvest.test: it measures the hover shapes the harvest layer's
    // signature pass depends on, so a format change is reported as "the shape
    // moved" rather than as a dozen wrong member strings.
    await import('./hover.test');
    // Card 34: same idea one provider over — it measures what the reference and
    // incoming-call providers answer, which is what the boundary pass reads.
    await import('./references.test');
    await import('./harvest.test');
    await import('./preview.test');
    await import('./commands.test');
    await import('./sequenceCommand.test');
    // Card 35: the same walk, drawn as a call flow. Straight after the sequence
    // suite because the two share a harvest and a preview panel, and the last
    // test in it asserts that the second gesture takes the panel from the first.
    await import('./activityCommand.test');
    // Card 34: the derived use-case view. After the two call-hierarchy suites
    // because it walks the same provider in the opposite direction, and before
    // the canvas ones because it takes the preview panel from them.
    await import('./useCaseCommand.test');
    await import('./canvas.test');
    await import('./canvasRender.test');
    // The experimental 3D view (boards/project-backlog/30). After the canvas
    // suites because it drives both ports in one command and is the slowest
    // non-matrix suite; before export.test, which closes editors.
    await import('./threeView.test');
    await import('./export.test');
    await import('./liveupdate.test');
    // After liveupdate.test: both work on temp copies and both drive the
    // session registry, and this one leaves `lsp-uml.defaultRenderer` set for
    // part of its run.
    await import('./canvasSession.test');
    // Same reasoning: it sets `lsp-uml.defaultRenderer` and
    // `lsp-uml.sequence.maxDepth` for part of its run, and clears both.
    await import('./canvasSequence.test');
    // Last on purpose: it closes every editor and asserts on a host with no
    // active one, which would pull the rug from under the suites above.
    await import('./degradation.test');
  }

  const failures = await new Promise<number>((resolve) => {
    mocha.run(resolve);
  });

  if (failures > 0) {
    throw new Error(`${failures} integration test(s) failed.`);
  }
}
