package com.lspuml.corpus.services;

import java.util.Optional;

import com.lspuml.corpus.domain.MediaItem;

public class Catalog {

    private final Repository<MediaItem> items = new Repository<>();

    public void addItem(MediaItem item) {
        items.add(item.getId(), item);
    }

    public Optional<MediaItem> find(String id) {
        return items.get(id);
    }
}
