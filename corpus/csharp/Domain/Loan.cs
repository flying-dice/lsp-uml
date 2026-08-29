namespace LspUml.Corpus.Domain;

public enum LoanStatus
{
    Active,
    Overdue,
    Returned,
}

/// <summary>A single lending of one media item to one member.</summary>
public class Loan
{
    public Loan(MediaItem item, string memberId, DateOnly dueDate)
    {
        Item = item;
        MemberId = memberId;
        DueDate = dueDate;
        Status = LoanStatus.Active;
    }

    public MediaItem Item { get; }

    public string MemberId { get; }

    public DateOnly DueDate { get; }

    public LoanStatus Status { get; set; }

    public bool IsOverdue(DateOnly today) => Status == LoanStatus.Active && today > DueDate;
}
