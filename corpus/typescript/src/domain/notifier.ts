import { Member } from "./member";

/** Delivers messages to members. Implemented in services/emailNotifier. */
export interface Notifier {
  notify(recipient: Member, message: string): void;
}
