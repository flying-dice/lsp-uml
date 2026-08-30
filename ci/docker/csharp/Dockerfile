# C# conformance image — Roslyn LSP via ms-dotnettools.csharp. decisions/11.
#
# The second of docs/10's UNVERIFIED rows: ms-dotnettools.csharp acquires a .NET
# runtime on activation, so on a machine without an SDK it activates, downloads,
# and still answers nothing useful.
ARG BASE_IMAGE=lsp-uml/ci-base:local
FROM ${BASE_IMAGE}

USER root
# corpus/csharp targets net8.0.
ARG DOTNET_CHANNEL=8.0

# libicu is the .NET runtime's globalisation dependency; without it the SDK exits
# immediately unless invariant globalisation is forced.
RUN apt-get update -qq \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    libicu72 \
  && rm -rf /var/lib/apt/lists/*

# Microsoft's own installer script rather than the packages.microsoft.com apt
# feed: fewer moving parts, and it resolves the architecture itself.
ENV DOTNET_ROOT=/opt/dotnet \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_NOLOGO=1 \
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 \
    DOTNET_CLI_HOME=/tmp/dotnet-home \
    PATH=/opt/dotnet:$PATH
RUN curl -fsSL -o /tmp/dotnet-install.sh https://dot.net/v1/dotnet-install.sh \
  && bash /tmp/dotnet-install.sh --channel "$DOTNET_CHANNEL" --install-dir "$DOTNET_ROOT" \
  && rm /tmp/dotnet-install.sh \
  && dotnet --version \
  && mkdir -p "$DOTNET_CLI_HOME" \
  && chmod -R 0777 "$DOTNET_ROOT" "$DOTNET_CLI_HOME"

RUN install-extension ms-dotnettools.csharp \
  && chmod -R 0777 "$VSCODE_TEST_HOME/extensions"

# The Roslyn server is a .NET application shipped inside the extension; pointing
# it at the SDK we just installed is what stops it downloading its own.
ENV LSP_UML_MATRIX_TOOLCHAINS=csharp \
    LSP_UML_MATRIX_LANG=csharp
USER node
