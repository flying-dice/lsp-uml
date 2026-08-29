namespace LspUml.Corpus.Domain;

/// <summary>A registered borrower holding zero or more loans.</summary>
public class Member
{
    private readonly List<Loan> _loans = new();

    public Member(string id, string name, string email)
    {
        Id = id;
        Name = name;
        Email = email;
    }

    public string Id { get; }

    public string Name { get; }

    public string Email { get; }

    public IReadOnlyList<Loan> Loans => _loans;

    public void AddLoan(Loan loan) => _loans.Add(loan);

    public List<Loan> ActiveLoans() => _loans.Where(loan => loan.Status == LoanStatus.Active).ToList();
}
