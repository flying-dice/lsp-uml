from __future__ import annotations

from lending.domain.member import Member
from lending.domain.notifier import Notifier


class EmailNotifier(Notifier):
    """Delivers notifications by email."""

    def __init__(self, from_address: str) -> None:
        self.from_address = from_address

    def notify(self, recipient: Member, message: str) -> None:
        print(f"[email from {self.from_address}] to {recipient.email}: {message}")
