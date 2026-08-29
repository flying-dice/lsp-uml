use std::rc::Rc;

use super::media::MediaItem;

/// Lifecycle state of a [`Loan`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoanStatus {
    Active,
    Overdue,
    Returned,
}

/// A single lending of one media item to one member.
/// Dates are plain day counters to keep the corpus dependency-free.
#[derive(Clone)]
pub struct Loan {
    pub item: Rc<dyn MediaItem>,
    pub member_id: String,
    pub due_day: u32,
    pub status: LoanStatus,
}

impl Loan {
    pub fn is_overdue(&self, today: u32) -> bool {
        self.status == LoanStatus::Active && today > self.due_day
    }
}
