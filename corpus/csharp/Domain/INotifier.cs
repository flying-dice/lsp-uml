namespace LspUml.Corpus.Domain;

/// <summary>Delivers messages to members. Implemented in the Services namespace.</summary>
public interface INotifier
{
    void Notify(Member recipient, string message);
}
