package domain

// Notifier delivers messages to members. Implemented in the services package.
type Notifier interface {
	Notify(recipient *Member, message string)
}
