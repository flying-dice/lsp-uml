from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from enum import Enum

from lending.domain.media import MediaItem


class LoanStatus(Enum):
    ACTIVE = "active"
    OVERDUE = "overdue"
    RETURNED = "returned"


@dataclass
class Loan:
    """A single lending of one media item to one member."""

    item: MediaItem
    member_id: str
    due_date: date
    status: LoanStatus = LoanStatus.ACTIVE

    def is_overdue(self, today: date) -> bool:
        return self.status is LoanStatus.ACTIVE and today > self.due_date
