from __future__ import annotations

from typing import Generic, TypeVar

T = TypeVar("T")


class Repository(Generic[T]):
    """Generic keyed in-memory store."""

    def __init__(self) -> None:
        self._items: dict[str, T] = {}

    def add(self, id: str, item: T) -> None:
        self._items[id] = item

    def get(self, id: str) -> T | None:
        return self._items.get(id)

    def all(self) -> list[T]:
        return list(self._items.values())
