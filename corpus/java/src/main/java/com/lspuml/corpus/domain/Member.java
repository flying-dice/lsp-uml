package com.lspuml.corpus.domain;

import java.util.ArrayList;
import java.util.List;

public class Member {

    private final String id;
    private final String name;
    private final String email;
    private final List<Loan> loans = new ArrayList<>();

    public Member(String id, String name, String email) {
        this.id = id;
        this.name = name;
        this.email = email;
    }

    public String getId() {
        return id;
    }

    public String getName() {
        return name;
    }

    public String getEmail() {
        return email;
    }

    public List<Loan> getLoans() {
        return List.copyOf(loans);
    }

    public void addLoan(Loan loan) {
        loans.add(loan);
    }

    public List<Loan> activeLoans() {
        return loans.stream()
                .filter(loan -> loan.getStatus() == LoanStatus.ACTIVE)
                .toList();
    }
}
