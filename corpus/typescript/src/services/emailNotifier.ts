import { Member } from "../domain/member";
import { Notifier } from "../domain/notifier";

export class EmailNotifier implements Notifier {
  constructor(private readonly fromAddress: string) {}

  notify(recipient: Member, message: string): void {
    console.log(`[email from ${this.fromAddress}] to ${recipient.email}: ${message}`);
  }
}
