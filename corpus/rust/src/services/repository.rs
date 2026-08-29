use std::collections::HashMap;

/// Generic keyed in-memory store.
pub struct Repository<T> {
    items: HashMap<String, T>,
}

impl<T> Repository<T> {
    pub fn new() -> Self {
        Self {
            items: HashMap::new(),
        }
    }

    pub fn add(&mut self, id: &str, item: T) {
        self.items.insert(id.to_string(), item);
    }

    pub fn get(&self, id: &str) -> Option<&T> {
        self.items.get(id)
    }

    pub fn all(&self) -> Vec<&T> {
        self.items.values().collect()
    }
}

impl<T> Default for Repository<T> {
    fn default() -> Self {
        Self::new()
    }
}
