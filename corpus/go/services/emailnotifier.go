package services

import (
	"fmt"

	"lspuml.dev/corpus/domain"
)

// EmailNotifier delivers notifications by email.
type EmailNotifier struct {
	FromAddress string
}

var _ domain.Notifier = (*EmailNotifier)(nil)

func (n *EmailNotifier) Notify(recipient *domain.Member, message string) {
	fmt.Printf("[email from %s] to %s: %s\n", n.FromAddress, recipient.Email, message)
}
