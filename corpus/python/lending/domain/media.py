"""Media items: abstract base plus concrete Book and Dvd."""

from __future__ import annotations

from abc import ABC, abstractmethod


class MediaItem(ABC):
    """A lendable item held by the library."""

    def __init__(self, id: str, title: str, year: int) -> None:
        self.id = id
        self.title = title
        self.year = year

    @abstractmethod
    def loan_period_days(self) -> int:
        """How many days this item may be borrowed for."""

    def describe(self) -> str:
        return f"{self.title} ({self.year})"


class Book(MediaItem):
    def __init__(self, id: str, title: str, year: int, author: str, pages: int) -> None:
        super().__init__(id, title, year)
        self.author = author
        self.pages = pages

    def loan_period_days(self) -> int:
        return 21

    def describe(self) -> str:
        return f"{super().describe()} by {self.author}"


class Dvd(MediaItem):
    def __init__(
        self, id: str, title: str, year: int, director: str, runtime_minutes: int
    ) -> None:
        super().__init__(id, title, year)
        self.director = director
        self.runtime_minutes = runtime_minutes

    def loan_period_days(self) -> int:
        return 7
