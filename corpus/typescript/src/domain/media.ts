/** Media items: abstract base plus concrete Book and Dvd. */

export abstract class MediaItem {
  constructor(
    public readonly id: string,
    public readonly title: string,
    public readonly year: number,
  ) {}

  /** How many days this item may be borrowed for. */
  abstract loanPeriodDays(): number;

  describe(): string {
    return `${this.title} (${this.year})`;
  }
}

export class Book extends MediaItem {
  constructor(
    id: string,
    title: string,
    year: number,
    public readonly author: string,
    public readonly pages: number,
  ) {
    super(id, title, year);
  }

  loanPeriodDays(): number {
    return 21;
  }

  override describe(): string {
    return `${super.describe()} by ${this.author}`;
  }
}

export class Dvd extends MediaItem {
  constructor(
    id: string,
    title: string,
    year: number,
    public readonly director: string,
    public readonly runtimeMinutes: number,
  ) {
    super(id, title, year);
  }

  loanPeriodDays(): number {
    return 7;
  }
}
