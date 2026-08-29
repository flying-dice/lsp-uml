use std::rc::Rc;

use crate::domain::media::MediaItem;

use super::repository::Repository;

/// Indexes the library's media items.
pub struct Catalog {
    items: Repository<Rc<dyn MediaItem>>,
}

impl Catalog {
    pub fn new() -> Self {
        Self {
            items: Repository::new(),
        }
    }

    pub fn add_item(&mut self, item: Rc<dyn MediaItem>) {
        let id = item.id().to_string();
        self.items.add(&id, item);
    }

    pub fn find(&self, id: &str) -> Option<Rc<dyn MediaItem>> {
        self.items.get(id).cloned()
    }
}

impl Default for Catalog {
    fn default() -> Self {
        Self::new()
    }
}
