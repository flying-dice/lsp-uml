// Package services holds the application services around the lending domain.
package services

// Repository is a generic keyed in-memory store.
type Repository[T any] struct {
	items map[string]T
}

func NewRepository[T any]() *Repository[T] {
	return &Repository[T]{items: make(map[string]T)}
}

func (r *Repository[T]) Add(id string, item T) {
	r.items[id] = item
}

func (r *Repository[T]) Get(id string) (T, bool) {
	item, ok := r.items[id]
	return item, ok
}

func (r *Repository[T]) All() []T {
	all := make([]T, 0, len(r.items))
	for _, item := range r.items {
		all = append(all, item)
	}
	return all
}
