# TypeScript conformance image — decisions/11.
#
# The reference row, and the only one that adds nothing: tsserver ships inside
# VS Code, so the base image already contains the whole toolchain. It exists as
# its own image anyway, because the point of the suite is that every row is
# produced the same way — and because `integration:vscode` (the extension-host
# suite, which opens corpus/typescript) runs on it too.
ARG BASE_IMAGE=lsp-uml/ci-base:local
FROM ${BASE_IMAGE}

ENV LSP_UML_MATRIX_LANG=typescript

# Deliberately no `install-extension`: --disable-extensions is never passed, so
# VS Code's built-in TypeScript language features answer the provider commands
# (runTests.ts:29-32).
