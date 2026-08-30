# Conformance base image — decisions/11-containerized-conformance.md
#
# Everything every language row needs and nothing any single row needs:
# Node, an Electron-capable headless environment, and a VS Code build baked in
# so a test run downloads *nothing*. Per-language images (ci/docker/<lang>/) add
# one toolchain and pre-install one extension into the baked extensions dir.
#
# Build context is the repo root:
#   docker build -f ci/docker/base/Dockerfile -t lsp-uml/ci-base:local .
FROM node:22-bookworm

# BuildKit fills TARGETARCH in automatically — but only when the ARG carries no
# default, which is why it has none here. It falls back to the *image's* own
# architecture below, so a plain non-BuildKit `docker build` still works.
ARG TARGETARCH
# `latest`, or a pinned VS Code version such as 1.135.0. Pin it when a matrix
# result needs to be reproducible — docs/10 records the version it measured on.
ARG VSCODE_VERSION=latest

# What an Electron app needs on a bare node:22-bookworm image. This is the list
# docs/12-ci.md documents; it used to be an apt step in .gitlab-ci.yml and is now
# built once into the image instead of on every job.
#
#   xvfb, xauth            the display itself — VS Code will not start without one.
#                          `xvfb-run` shells out to `xauth` to write the magic
#                          cookie and dies with "xauth command not found" if it
#                          is missing; the two are separate Debian packages.
#   libgtk-3-0, libgbm1    window toolkit and graphics buffer manager
#   libnss3, libnspr4      NSS, Chromium's crypto/certificate stack
#   libasound2             ALSA — Chromium links it even with no audio device
#   libatk*, libcups2,     the rest of Chromium's X11 / accessibility / text
#   libdrm2, libpango,     dependency set
#   libcairo2, libx*
#   libsecret-1-0          VS Code's credential store
#   libxkbfile1            VS Code's keyboard-layout native module
#   fonts-liberation       a real font, so webview text measurement is sane
RUN apt-get update -qq \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    xvfb xauth libgtk-3-0 libgbm1 libnss3 libnspr4 libasound2 libatk1.0-0 \
    libatk-bridge2.0-0 libcups2 libdrm2 libpango-1.0-0 libcairo2 libx11-6 \
    libx11-xcb1 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 \
    libxkbcommon0 libxkbfile1 libxrandr2 libxss1 libsecret-1-0 libglib2.0-0 \
    fonts-liberation ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/*

# package-lock.json is written by npm 11 (lockfileVersion 3 with npm 11's nested
# layout), and node:22-bookworm ships npm 10.9 — which rejects that lock with
# "Missing: picomatch@4.0.7 from lock file". Caught by running this image for
# real, not by reading the yaml. Pin the major so `npm ci` means the same thing
# on a laptop, in a container, and in a job.
RUN npm install -g npm@11 && npm --version

ENV VSCODE_TEST_HOME=/opt/vscode-test

# The VS Code desktop build @vscode/test-electron would otherwise download on
# first run. update.code.visualstudio.com is the same origin test-electron uses,
# so this is the identical artifact — just fetched at image build time.
RUN set -eu; \
  arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
  case "$arch" in \
    amd64) vscode_arch=x64 ;; \
    arm64) vscode_arch=arm64 ;; \
    *) echo "unsupported architecture: $arch" >&2; exit 1 ;; \
  esac; \
  echo "[image] VS Code ${VSCODE_VERSION} for linux-${vscode_arch}"; \
  mkdir -p "$VSCODE_TEST_HOME"; \
  curl -fsSL -o /tmp/vscode.tar.gz \
    "https://update.code.visualstudio.com/${VSCODE_VERSION}/linux-${vscode_arch}/stable"; \
  tar -C "$VSCODE_TEST_HOME" -xzf /tmp/vscode.tar.gz; \
  rm /tmp/vscode.tar.gz; \
  mv "$VSCODE_TEST_HOME"/VSCode-linux-* "$VSCODE_TEST_HOME/vscode"; \
  "$VSCODE_TEST_HOME/vscode/bin/code" --version || true

# The three variables src/test/integration/runTests.ts reads to run against a
# pre-baked image: the binary (no download), the extensions dir (no marketplace
# round trip) and a writable state dir *outside* the repo, so a bind-mounted
# working copy is never written to.
ENV LSP_UML_VSCODE_EXECUTABLE=$VSCODE_TEST_HOME/vscode/code \
    LSP_UML_MATRIX_EXTENSIONS_DIR=$VSCODE_TEST_HOME/extensions \
    LSP_UML_VSCODE_TEST_ROOT=$VSCODE_TEST_HOME/state \
    ELECTRON_DISABLE_SECURITY_WARNINGS=1 \
    DONT_PROMPT_WSL_INSTALL=1

# Installs one extension into the baked dir, exactly the way
# @vscode/test-electron's `runVSCodeCommand` does it: the VS Code binary run as
# plain Node against its own cli.js, which needs no display.
COPY ci/docker/base/install-extension.sh /usr/local/bin/install-extension
RUN chmod +x /usr/local/bin/install-extension

# 0777 rather than `chown node`: `npm run conformance` runs the container with
# the *host* developer's uid so bind-mounted files keep their ownership, and that
# uid is 501 on macOS, 1000 on most Linux boxes, and something else on a runner.
# These are throwaway test directories in a throwaway container.
RUN mkdir -p "$VSCODE_TEST_HOME/extensions" "$VSCODE_TEST_HOME/state" \
      /workspace/node_modules /workspace/out \
  && chmod -R 0777 "$VSCODE_TEST_HOME/extensions" "$VSCODE_TEST_HOME/state" /workspace \
  # Never `chmod -R` the VS Code build itself: `chrome-sandbox` is a setuid
  # helper that Chromium refuses to use unless it is root-owned and mode 4755 —
  # relaxing it makes the host die with "The SUID sandbox helper binary was
  # found, but is not configured correctly". Restored explicitly so a rebuild
  # can never quietly lose it again.
  && chown root:root "$VSCODE_TEST_HOME/vscode/chrome-sandbox" \
  && chmod 4755 "$VSCODE_TEST_HOME/vscode/chrome-sandbox"

WORKDIR /workspace
# A real non-root user, so Chromium's sandbox is happy without --no-sandbox and
# without the chown/runuser dance the pre-container pipeline needed. `node` (uid
# 1000) ships with the base image.
USER node

CMD ["npm", "run", "conformance:run"]
