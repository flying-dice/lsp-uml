use crate::domain::loan::{Loan, LoanStatus};
use crate::domain::member::Member;
use crate::domain::notifier::Notifier;

use super::catalog::Catalog;

/// Checks items out to members.
pub struct LendingService {
    catalog: Catalog,
    notifier: Box<dyn Notifier>,
}

impl LendingService {
    pub fn new(catalog: Catalog, notifier: Box<dyn Notifier>) -> Self {
        Self { catalog, notifier }
    }

    pub fn checkout(&self, member: &mut Member, item_id: &str, today: u32) -> Option<Loan> {
        let item = self.catalog.find(item_id)?;
        let message = format!("Checked out {}", item.describe());
        let loan = Loan {
            member_id: member.id.clone(),
            due_day: today + item.loan_period_days(),
            status: LoanStatus::Active,
            item,
        };
        member.add_loan(loan.clone());
        self.notifier.notify(member, &message);
        Some(loan)
    }

    /// Recursive: 0.50 per overdue day.
    pub fn overdue_fine(&self, days_overdue: u32) -> f64 {
        if days_overdue == 0 {
            0.0
        } else {
            0.5 + self.overdue_fine(days_overdue - 1)
        }
    }
}
