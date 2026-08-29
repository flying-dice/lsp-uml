using LspUml.Corpus.Domain;

namespace LspUml.Corpus.Services;

/// <summary>Delivers notifications by email.</summary>
public class EmailNotifier : INotifier
{
    private readonly string _fromAddress;

    public EmailNotifier(string fromAddress)
    {
        _fromAddress = fromAddress;
    }

    public void Notify(Member recipient, string message)
    {
        Console.WriteLine($"[email from {_fromAddress}] to {recipient.Email}: {message}");
    }
}
