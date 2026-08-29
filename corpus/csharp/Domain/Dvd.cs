namespace LspUml.Corpus.Domain;

public class Dvd : MediaItem
{
    public Dvd(string id, string title, int year, string director, int runtimeMinutes)
        : base(id, title, year)
    {
        Director = director;
        RuntimeMinutes = runtimeMinutes;
    }

    public string Director { get; }

    public int RuntimeMinutes { get; }

    public override int LoanPeriodDays() => 7;
}
