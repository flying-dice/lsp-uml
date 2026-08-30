# Python conformance image — Pylance via ms-python.python. decisions/11.
ARG BASE_IMAGE=lsp-uml/ci-base:local
FROM ${BASE_IMAGE}

USER root

# corpus/python/pyproject.toml asks for >= 3.11, which is bookworm's python3.
RUN apt-get update -qq \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

# Both ids on purpose. ms-python.python is what matrixLanguages.ts installs, but
# the *server* being measured is Pylance, which is a separate extension — on a
# marketplace-connected laptop the Python extension pulls it in, and an image
# that must do zero downloads at test time cannot rely on that happening later.
RUN install-extension ms-python.python ms-python.vscode-pylance \
  && chmod -R 0777 "$VSCODE_TEST_HOME/extensions"

# The matrix runner writes `python.defaultInterpreterPath` from `which python3`
# (runTests.ts:findPython); this is only a belt-and-braces default for anyone
# opening the image interactively through .devcontainer/python.
ENV LSP_UML_MATRIX_LANG=python
USER node
