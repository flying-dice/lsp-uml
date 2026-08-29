package com.lspuml.corpus.domain;

/** Delivers messages to members. Implemented in the services package. */
public interface Notifier {

    void notify(Member recipient, String message);
}
