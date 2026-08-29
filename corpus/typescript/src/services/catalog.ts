import { MediaItem } from "../domain/media";
import { Repository } from "./repository";

export class Catalog {
  private readonly items = new Repository<MediaItem>();

  addItem(item: MediaItem): void {
    this.items.add(item.id, item);
  }

  find(id: string): MediaItem | undefined {
    return this.items.get(id);
  }
}
