package domain

import "time"

// LoanStatus is the lifecycle state of a Loan.
type LoanStatus int

const (
	LoanActive LoanStatus = iota
	LoanOverdue
	LoanReturned
)

func (s LoanStatus) String() string {
	switch s {
	case LoanActive:
		return "active"
	case LoanOverdue:
		return "overdue"
	case LoanReturned:
		return "returned"
	default:
		return "unknown"
	}
}

// Loan is a single lending of one media item to one member.
type Loan struct {
	Item     MediaItem
	MemberID string
	DueDate  time.Time
	Status   LoanStatus
}

func (l Loan) IsOverdue(today time.Time) bool {
	return l.Status == LoanActive && today.After(l.DueDate)
}
