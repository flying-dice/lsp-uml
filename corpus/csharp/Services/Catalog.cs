using LspUml.Corpus.Domain;

namespace LspUml.Corpus.Services;

/// <summary>Indexes the library's media items.</summary>
public class Catalog
{
    private readonly Repository<MediaItem> _items = new();

    public void AddItem(MediaItem item) => _items.Add(item.Id, item);

    public MediaItem? Find(string id) => _items.Get(id);
}
