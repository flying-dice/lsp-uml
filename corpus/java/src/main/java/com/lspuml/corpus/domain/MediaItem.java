package com.lspuml.corpus.domain;

/** A lendable item held by the library. */
public abstract class MediaItem {

    private final String id;
    private final String title;
    private final int year;

    protected MediaItem(String id, String title, int year) {
        this.id = id;
        this.title = title;
        this.year = year;
    }

    public String getId() {
        return id;
    }

    public String getTitle() {
        return title;
    }

    public int getYear() {
        return year;
    }

    /** How many days this item may be borrowed for. */
    public abstract int loanPeriodDays();

    public String describe() {
        return "%s (%d)".formatted(title, year);
    }
}
