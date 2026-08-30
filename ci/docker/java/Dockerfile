# Java conformance image — jdtls via redhat.java. decisions/11.
ARG BASE_IMAGE=lsp-uml/ci-base:local
FROM ${BASE_IMAGE}

USER root

# JDK 17: corpus/java/pom.xml compiles to 17, and redhat.java refuses to start a
# language server on anything older. `-headless` keeps the AWT/GTK stack out —
# the extension host provides the display, the JVM needs none.
RUN apt-get update -qq \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends \
    openjdk-17-jdk-headless \
  && rm -rf /var/lib/apt/lists/*

# jdtls imports corpus/java as a Maven project using the m2e bundled inside
# redhat.java, so no `mvn` binary is needed — but it does need a writable Maven
# repository, and the runtime uid is not fixed (see the base image).
ENV MAVEN_OPTS=-Dmaven.repo.local=/tmp/.m2/repository

RUN install-extension redhat.java \
  && chmod -R 0777 "$VSCODE_TEST_HOME/extensions"

ENV LSP_UML_MATRIX_LANG=java
USER node
