// Package domain holds the core lending model.
package domain

import "fmt"

// MediaItem is the behaviour shared by all lendable items.
// Go has no inheritance: concrete items embed ItemDetails and satisfy this interface.
type MediaItem interface {
	ID() string
	Title() string
	LoanPeriodDays() int
	Describe() string
}

// ItemDetails carries the state common to every media item.
type ItemDetails struct {
	ItemID    string
	ItemTitle string
	Year      int
}

func (d ItemDetails) ID() string {
	return d.ItemID
}

func (d ItemDetails) Title() string {
	return d.ItemTitle
}

func (d ItemDetails) Describe() string {
	return fmt.Sprintf("%s (%d)", d.ItemTitle, d.Year)
}

// Book is a lendable book.
type Book struct {
	ItemDetails
	Author string
	Pages  int
}

func (b Book) LoanPeriodDays() int {
	return 21
}

// Describe shadows ItemDetails.Describe — the corpus stand-in for an override.
func (b Book) Describe() string {
	return fmt.Sprintf("%s by %s", b.ItemDetails.Describe(), b.Author)
}

// Dvd is a lendable DVD.
type Dvd struct {
	ItemDetails
	Director       string
	RuntimeMinutes int
}

func (d Dvd) LoanPeriodDays() int {
	return 7
}
