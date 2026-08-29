package com.lspuml.corpus.domain;

import java.time.LocalDate;

/** A single lending of one media item to one member. */
public class Loan {

    private final MediaItem item;
    private final String memberId;
    private final LocalDate dueDate;
    private LoanStatus status;

    public Loan(MediaItem item, String memberId, LocalDate dueDate) {
        this.item = item;
        this.memberId = memberId;
        this.dueDate = dueDate;
        this.status = LoanStatus.ACTIVE;
    }

    public MediaItem getItem() {
        return item;
    }

    public String getMemberId() {
        return memberId;
    }

    public LocalDate getDueDate() {
        return dueDate;
    }

    public LoanStatus getStatus() {
        return status;
    }

    public void setStatus(LoanStatus status) {
        this.status = status;
    }

    public boolean isOverdue(LocalDate today) {
        return status == LoanStatus.ACTIVE && today.isAfter(dueDate);
    }
}
