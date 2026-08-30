# Go conformance image — gopls via golang.go. decisions/11.
#
# This is one of the two rows docs/10 lists as UNVERIFIED, for exactly the reason
# this image removes: golang.go without a Go toolchain installs fine and then
# never starts a server, which reads like a server bug rather than a missing
# toolchain.
ARG BASE_IMAGE=lsp-uml/ci-base:local
FROM ${BASE_IMAGE}

USER root
# No default: BuildKit fills it in, and the RUN below falls back to the image's
# own architecture when it is empty (same pattern as the base image).
ARG TARGETARCH
# corpus/go/go.mod declares go 1.22, and gopls itself needs a recent toolchain —
# bookworm's golang package is too old for both, so take the official tarball.
ARG GO_VERSION=1.23.4
# Pinned rather than @latest: the matrix publishes which server version produced
# a row (docs/10), and "whatever gopls was newest that morning" cannot be quoted.
ARG GOPLS_VERSION=v0.17.1

RUN set -eu; \
  go_arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
  case "$go_arch" in \
    amd64|arm64) : ;; \
    *) echo "unsupported architecture: $go_arch" >&2; exit 1 ;; \
  esac; \
  curl -fsSL -o /tmp/go.tar.gz "https://go.dev/dl/go${GO_VERSION}.linux-${go_arch}.tar.gz"; \
  tar -C /usr/local -xzf /tmp/go.tar.gz; \
  rm /tmp/go.tar.gz

ENV GOROOT=/usr/local/go \
    GOPATH=/opt/go \
    GOMODCACHE=/opt/go/pkg/mod \
    GOCACHE=/tmp/go-build \
    GOFLAGS=-mod=mod \
    PATH=/usr/local/go/bin:/opt/go/bin:$PATH

# gopls, built at image build time. golang.go otherwise offers to install it on
# first activation — a network round trip inside the test run, and a modal the
# test host would have to answer.
RUN go install "golang.org/x/tools/gopls@${GOPLS_VERSION}" \
  && gopls version \
  && chmod -R 0777 /opt/go /tmp/go-build

RUN install-extension golang.go \
  && chmod -R 0777 "$VSCODE_TEST_HOME/extensions"

# Tells matrixLanguages.ts that this machine really does have the toolchain, so
# the Go row stops being `blocked` and becomes a real extension install.
ENV LSP_UML_MATRIX_TOOLCHAINS=go \
    LSP_UML_MATRIX_LANG=go
USER node
