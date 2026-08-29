package services

import "lspuml.dev/corpus/domain"

// Catalog indexes the library's media items.
type Catalog struct {
	items *Repository[domain.MediaItem]
}

func NewCatalog() *Catalog {
	return &Catalog{items: NewRepository[domain.MediaItem]()}
}

func (c *Catalog) AddItem(item domain.MediaItem) {
	c.items.Add(item.ID(), item)
}

func (c *Catalog) Find(id string) (domain.MediaItem, bool) {
	return c.items.Get(id)
}
