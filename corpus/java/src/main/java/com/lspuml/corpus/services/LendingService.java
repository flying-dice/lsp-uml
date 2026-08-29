package com.lspuml.corpus.services;

import java.time.LocalDate;
import java.util.Optional;

import com.lspuml.corpus.domain.Loan;
import com.lspuml.corpus.domain.MediaItem;
import com.lspuml.corpus.domain.Member;
import com.lspuml.corpus.domain.Notifier;

public class LendingService {

    private final Catalog catalog;
    private final Notifier notifier;

    public LendingService(Catalog catalog, Notifier notifier) {
        this.catalog = catalog;
        this.notifier = notifier;
    }

    public Optional<Loan> checkout(Member member, String itemId, LocalDate today) {
        Optional<MediaItem> found = catalog.find(itemId);
        if (found.isEmpty()) {
            return Optional.empty();
        }
        MediaItem item = found.get();
        Loan loan = new Loan(item, member.getId(), today.plusDays(item.loanPeriodDays()));
        member.addLoan(loan);
        notifier.notify(member, "Checked out " + item.describe());
        return Optional.of(loan);
    }

    /** Recursive: 0.50 per overdue day. */
    public double overdueFine(int daysOverdue) {
        if (daysOverdue <= 0) {
            return 0.0;
        }
        return 0.5 + overdueFine(daysOverdue - 1);
    }
}
