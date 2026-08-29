using LspUml.Corpus.Domain;

namespace LspUml.Corpus.Services;

/// <summary>Checks items out to members.</summary>
public class LendingService
{
    private readonly Catalog _catalog;
    private readonly INotifier _notifier;

    public LendingService(Catalog catalog, INotifier notifier)
    {
        _catalog = catalog;
        _notifier = notifier;
    }

    public Loan? Checkout(Member member, string itemId, DateOnly today)
    {
        var item = _catalog.Find(itemId);
        if (item is null)
        {
            return null;
        }

        var loan = new Loan(item, member.Id, today.AddDays(item.LoanPeriodDays()));
        member.AddLoan(loan);
        _notifier.Notify(member, $"Checked out {item.Describe()}");
        return loan;
    }

    /// <summary>Recursive: 0.50 per overdue day.</summary>
    public decimal OverdueFine(int daysOverdue) =>
        daysOverdue <= 0 ? 0m : 0.5m + OverdueFine(daysOverdue - 1);
}
