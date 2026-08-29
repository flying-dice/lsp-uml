namespace LspUml.Corpus.Domain;

/// <summary>A lendable item held by the library.</summary>
public abstract class MediaItem
{
    protected MediaItem(string id, string title, int year)
    {
        Id = id;
        Title = title;
        Year = year;
    }

    public string Id { get; }

    public string Title { get; }

    public int Year { get; }

    /// <summary>How many days this item may be borrowed for.</summary>
    public abstract int LoanPeriodDays();

    public virtual string Describe() => $"{Title} ({Year})";
}
