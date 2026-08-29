package com.lspuml.corpus.services;

import com.lspuml.corpus.domain.Member;
import com.lspuml.corpus.domain.Notifier;

public class EmailNotifier implements Notifier {

    private final String fromAddress;

    public EmailNotifier(String fromAddress) {
        this.fromAddress = fromAddress;
    }

    @Override
    public void notify(Member recipient, String message) {
        System.out.printf("[email from %s] to %s: %s%n", fromAddress, recipient.getEmail(), message);
    }
}
