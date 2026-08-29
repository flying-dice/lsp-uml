import { MediaItem } from "./media";

export enum LoanStatus {
  Active = "active",
  Overdue = "overdue",
  Returned = "returned",
}

export class Loan {
  constructor(
    public readonly item: MediaItem,
    public readonly memberId: string,
    public readonly dueDate: Date,
    public status: LoanStatus = LoanStatus.Active,
  ) {}

  isOverdue(today: Date): boolean {
    return this.status === LoanStatus.Active && today > this.dueDate;
  }
}
