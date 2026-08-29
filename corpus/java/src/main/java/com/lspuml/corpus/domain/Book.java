package com.lspuml.corpus.domain;

public class Book extends MediaItem {

    private final String author;
    private final int pages;

    public Book(String id, String title, int year, String author, int pages) {
        super(id, title, year);
        this.author = author;
        this.pages = pages;
    }

    public String getAuthor() {
        return author;
    }

    public int getPages() {
        return pages;
    }

    @Override
    public int loanPeriodDays() {
        return 21;
    }

    @Override
    public String describe() {
        return "%s by %s".formatted(super.describe(), author);
    }
}
