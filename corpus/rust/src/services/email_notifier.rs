use crate::domain::member::Member;
use crate::domain::notifier::Notifier;

/// Delivers notifications by email.
pub struct EmailNotifier {
    pub from_address: String,
}

impl Notifier for EmailNotifier {
    fn notify(&self, recipient: &Member, message: &str) {
        println!(
            "[email from {}] to {}: {}",
            self.from_address, recipient.email, message
        );
    }
}
