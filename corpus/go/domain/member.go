package domain

// Member is a registered borrower holding zero or more loans.
type Member struct {
	ID    string
	Name  string
	Email string
	loans []Loan
}

func NewMember(id, name, email string) *Member {
	return &Member{ID: id, Name: name, Email: email}
}

func (m *Member) AddLoan(loan Loan) {
	m.loans = append(m.loans, loan)
}

func (m *Member) ActiveLoans() []Loan {
	var active []Loan
	for _, loan := range m.loans {
		if loan.Status == LoanActive {
			active = append(active, loan)
		}
	}
	return active
}
