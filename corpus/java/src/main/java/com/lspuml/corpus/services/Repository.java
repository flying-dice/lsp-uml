package com.lspuml.corpus.services;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Generic keyed in-memory store. */
public class Repository<T> {

    private final Map<String, T> items = new HashMap<>();

    public void add(String id, T item) {
        items.put(id, item);
    }

    public Optional<T> get(String id) {
        return Optional.ofNullable(items.get(id));
    }

    public List<T> all() {
        return List.copyOf(items.values());
    }
}
