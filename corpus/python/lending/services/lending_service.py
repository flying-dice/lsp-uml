from __future__ import annotations

from datetime import date, timedelta

from lending.domain.loan import Loan, LoanStatus
from lending.domain.member import Member
from lending.domain.notifier import Notifier
from lending.services.catalog import Catalog


class LendingService:
    """Checks items out to members."""

    def __init__(self, catalog: Catalog, notifier: Notifier) -> None:
        self.catalog = catalog
        self.notifier = notifier

    def checkout(self, member: Member, item_id: str, today: date) -> Loan | None:
        item = self.catalog.find(item_id)
        if item is None:
            return None
        loan = Loan(
            item=item,
            member_id=member.id,
            due_date=today + timedelta(days=item.loan_period_days()),
            status=LoanStatus.ACTIVE,
        )
        member.add_loan(loan)
        self.notifier.notify(member, f"Checked out {item.describe()}")
        return loan

    def overdue_fine(self, days_overdue: int) -> float:
        """Recursive: 0.50 per overdue day."""
        if days_overdue <= 0:
            return 0.0
        return 0.5 + self.overdue_fine(days_overdue - 1)
