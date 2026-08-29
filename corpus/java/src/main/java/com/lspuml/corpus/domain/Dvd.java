package com.lspuml.corpus.domain;

public class Dvd extends MediaItem {

    private final String director;
    private final int runtimeMinutes;

    public Dvd(String id, String title, int year, String director, int runtimeMinutes) {
        super(id, title, year);
        this.director = director;
        this.runtimeMinutes = runtimeMinutes;
    }

    public String getDirector() {
        return director;
    }

    public int getRuntimeMinutes() {
        return runtimeMinutes;
    }

    @Override
    public int loanPeriodDays() {
        return 7;
    }
}
