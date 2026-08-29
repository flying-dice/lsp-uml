namespace LspUml.Corpus.Services;

/// <summary>Generic keyed in-memory store.</summary>
public class Repository<T>
{
    private readonly Dictionary<string, T> _items = new();

    public void Add(string id, T item) => _items[id] = item;

    public T? Get(string id) => _items.TryGetValue(id, out var item) ? item : default;

    public IReadOnlyCollection<T> All() => _items.Values;
}
