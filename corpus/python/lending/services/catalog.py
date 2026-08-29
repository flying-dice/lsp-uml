from __future__ import annotations

from lending.domain.media import MediaItem
from lending.services.repository import Repository


class Catalog:
    """Indexes the library's media items."""

    def __init__(self) -> None:
        self._items: Repository[MediaItem] = Repository()

    def add_item(self, item: MediaItem) -> None:
        self._items.add(item.id, item)

    def find(self, id: str) -> MediaItem | None:
        return self._items.get(id)
