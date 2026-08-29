package services

import (
	"time"

	"lspuml.dev/corpus/domain"
)

// LendingService checks items out to members.
type LendingService struct {
	catalog  *Catalog
	notifier domain.Notifier
}

func NewLendingService(catalog *Catalog, notifier domain.Notifier) *LendingService {
	return &LendingService{catalog: catalog, notifier: notifier}
}

func (s *LendingService) Checkout(member *domain.Member, itemID string, today time.Time) (domain.Loan, bool) {
	item, ok := s.catalog.Find(itemID)
	if !ok {
		return domain.Loan{}, false
	}
	loan := domain.Loan{
		Item:     item,
		MemberID: member.ID,
		DueDate:  today.AddDate(0, 0, item.LoanPeriodDays()),
		Status:   domain.LoanActive,
	}
	member.AddLoan(loan)
	s.notifier.Notify(member, "Checked out "+item.Describe())
	return loan, true
}

// OverdueFine is recursive: 0.50 per overdue day.
func (s *LendingService) OverdueFine(daysOverdue int) float64 {
	if daysOverdue <= 0 {
		return 0
	}
	return 0.5 + s.OverdueFine(daysOverdue-1)
}
