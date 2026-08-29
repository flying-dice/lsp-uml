import { Loan } from "../domain/loan";
import { Member } from "../domain/member";
import { Notifier } from "../domain/notifier";
import { Catalog } from "./catalog";

export class LendingService {
  constructor(
    private readonly catalog: Catalog,
    private readonly notifier: Notifier,
  ) {}

  checkout(member: Member, itemId: string, today: Date): Loan | undefined {
    const item = this.catalog.find(itemId);
    if (item === undefined) {
      return undefined;
    }
    const dueDate = new Date(today);
    dueDate.setDate(dueDate.getDate() + item.loanPeriodDays());
    const loan = new Loan(item, member.id, dueDate);
    member.addLoan(loan);
    this.notifier.notify(member, `Checked out ${item.describe()}`);
    return loan;
  }

  /** Recursive: 0.50 per overdue day. */
  overdueFine(daysOverdue: number): number {
    if (daysOverdue <= 0) {
      return 0;
    }
    return 0.5 + this.overdueFine(daysOverdue - 1);
  }
}
