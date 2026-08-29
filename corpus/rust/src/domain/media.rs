//! Media items. Rust has no inheritance: `MediaItem` is a trait (with a
//! default `describe`) and `Book`/`Dvd` are unrelated structs implementing it.

/// Behaviour shared by all lendable items.
pub trait MediaItem {
    fn id(&self) -> &str;
    fn title(&self) -> &str;
    fn year(&self) -> u16;

    /// How many days this item may be borrowed for.
    fn loan_period_days(&self) -> u32;

    fn describe(&self) -> String {
        format!("{} ({})", self.title(), self.year())
    }
}

pub struct Book {
    pub id: String,
    pub title: String,
    pub year: u16,
    pub author: String,
    pub pages: u32,
}

impl MediaItem for Book {
    fn id(&self) -> &str {
        &self.id
    }

    fn title(&self) -> &str {
        &self.title
    }

    fn year(&self) -> u16 {
        self.year
    }

    fn loan_period_days(&self) -> u32 {
        21
    }

    /// Overrides the trait's default implementation.
    fn describe(&self) -> String {
        format!("{} ({}) by {}", self.title, self.year, self.author)
    }
}

pub struct Dvd {
    pub id: String,
    pub title: String,
    pub year: u16,
    pub director: String,
    pub runtime_minutes: u32,
}

impl MediaItem for Dvd {
    fn id(&self) -> &str {
        &self.id
    }

    fn title(&self) -> &str {
        &self.title
    }

    fn year(&self) -> u16 {
        self.year
    }

    fn loan_period_days(&self) -> u32 {
        7
    }
}
