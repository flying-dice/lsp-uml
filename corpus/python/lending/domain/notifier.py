from __future__ import annotations

from typing import Protocol

from lending.domain.member import Member


class Notifier(Protocol):
    """Delivers messages to members.

    Explicitly subclassed by lending.services.email_notifier.EmailNotifier so
    the realization edge is indexable as well as structural.
    """

    def notify(self, recipient: Member, message: str) -> None:
        ...
