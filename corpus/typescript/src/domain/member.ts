import { Loan, LoanStatus } from "./loan";

export class Member {
  private readonly loans: Loan[] = [];

  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly email: string,
  ) {}

  addLoan(loan: Loan): void {
    this.loans.push(loan);
  }

  activeLoans(): Loan[] {
    return this.loans.filter((loan) => loan.status === LoanStatus.Active);
  }
}
