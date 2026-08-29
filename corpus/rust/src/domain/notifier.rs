use super::member::Member;

/// Delivers messages to members. Implemented in the services module.
pub trait Notifier {
    fn notify(&self, recipient: &Member, message: &str);
}
