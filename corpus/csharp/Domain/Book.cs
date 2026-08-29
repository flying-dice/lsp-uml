namespace LspUml.Corpus.Domain;

public class Book : MediaItem
{
    public Book(string id, string title, int year, string author, int pages)
        : base(id, title, year)
    {
        Author = author;
        Pages = pages;
    }

    public string Author { get; }

    public int Pages { get; }

    public override int LoanPeriodDays() => 21;

    public override string Describe() => $"{base.Describe()} by {Author}";
}
