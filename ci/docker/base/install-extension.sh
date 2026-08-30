#!/bin/sh
# Install one marketplace extension into the image's baked extensions dir.
#
# This is exactly what @vscode/test-electron's `runVSCodeCommand` does
# (src/test/integration/runTests.ts:46-75): run the VS Code binary as plain Node
# against its own cli.js. That path needs no display, which a Docker build does
# not have, and it picks the right platform-specific VSIX (rust-analyzer and the
# Roslyn server ship per-architecture builds) for the baked VS Code build.
#
# Usage: install-extension redhat.java [more.ids …]
set -eu

: "${VSCODE_TEST_HOME:?VSCODE_TEST_HOME is not set — this script belongs to the conformance base image}"

for id in "$@"; do
  echo "[image] installing $id"
  ELECTRON_RUN_AS_NODE=1 "$VSCODE_TEST_HOME/vscode/code" \
    "$VSCODE_TEST_HOME/vscode/resources/app/out/cli.js" \
    --install-extension "$id" \
    --extensions-dir "$VSCODE_TEST_HOME/extensions" \
    --user-data-dir "$VSCODE_TEST_HOME/build-user-data" \
    --force
done

# The runner's presence check is a directory listing (runTests.ts:47-50), so what
# matters is that each id left a `<publisher>.<name>-<version>` folder behind.
ls -1 "$VSCODE_TEST_HOME/extensions"
