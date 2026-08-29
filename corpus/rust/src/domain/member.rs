use super::loan::{Loan, LoanStatus};

/// A registered borrower holding zero or more loans.
pub struct Member {
    pub id: String,
    pub name: String,
    pub email: String,
    loans: Vec<Loan>,
}

impl Member {
    pub fn new(id: String, name: String, email: String) -> Self {
        Self {
            id,
            name,
            email,
            loans: Vec::new(),
        }
    }

    pub fn add_loan(&mut self, loan: Loan) {
        self.loans.push(loan);
    }

    pub fn active_loans(&self) -> Vec<&Loan> {
        self.loans
            .iter()
            .filter(|loan| loan.status == LoanStatus::Active)
            .collect()
    }
}
