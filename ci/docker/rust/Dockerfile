# Rust conformance image — rust-analyzer via rust-lang.rust-analyzer. decisions/11.
ARG BASE_IMAGE=lsp-uml/ci-base:local
FROM ${BASE_IMAGE}

USER root
ARG RUST_VERSION=1.83.0

# rustup rather than bookworm's `cargo` package: rust-analyzer shells out to
# `cargo metadata` over corpus/rust, and the distro toolchain is several years
# behind the one the extension expects. `rust-src` is what lets the server
# resolve std types instead of reporting half a file.
ENV RUSTUP_HOME=/opt/rust/rustup \
    CARGO_HOME=/opt/rust/cargo \
    PATH=/opt/rust/cargo/bin:$PATH
RUN curl -fsSL https://sh.rustup.rs -o /tmp/rustup-init.sh \
  && sh /tmp/rustup-init.sh -y --no-modify-path --profile minimal \
       --default-toolchain "$RUST_VERSION" --component rust-src \
  && rm /tmp/rustup-init.sh \
  && rustc --version && cargo --version \
  # The runtime uid is not fixed (see the base image) and cargo writes a
  # registry index and target/ as it answers rust-analyzer.
  && chmod -R 0777 /opt/rust

# The extension ships the rust-analyzer binary itself, per platform — which is
# why this is installed *by the baked VS Code build*, so it resolves the right
# platform-specific VSIX.
RUN install-extension rust-lang.rust-analyzer \
  && chmod -R 0777 "$VSCODE_TEST_HOME/extensions"

ENV LSP_UML_MATRIX_LANG=rust
USER node
