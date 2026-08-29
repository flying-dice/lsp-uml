from __future__ import annotations

from lending.domain.loan import Loan, LoanStatus


class Member:
    """A registered borrower holding zero or more loans."""

    def __init__(self, id: str, name: str, email: str) -> None:
        self.id = id
        self.name = name
        self.email = email
        self.loans: list[Loan] = []

    def add_loan(self, loan: Loan) -> None:
        self.loans.append(loan)

    def active_loans(self) -> list[Loan]:
        return [loan for loan in self.loans if loan.status is LoanStatus.ACTIVE]
