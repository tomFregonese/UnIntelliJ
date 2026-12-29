/** One place that received letters. It starts with the text known then, selected if it is only the last search. */
export interface TypedPart {
  readonly initial: string;
  readonly selected: boolean;
  value: string;
}

/** One text typed in several places in turn, each taking over from the one before. */
export class TypedText {
  /** Those that received something, in that order. */
  private readonly parts: TypedPart[] = [];

  constructor(private readonly before: string) {}

  /** A new place, showing the text so far. */
  part(): TypedPart {
    return { initial: this.text, selected: !this.any, value: this.text };
  }

  change(part: TypedPart, value: string): void {
    part.value = value;
    if (!this.parts.includes(part)) {
      this.parts.push(part);
    }
  }

  /** A letter typed where there is no field. */
  type(letter: string): void {
    const part = this.part();
    this.change(part, part.selected ? letter : part.initial + letter);
  }

  get any(): boolean {
    return this.parts.length > 0;
  }

  get text(): string {
    return this.parts.reduce((text, { initial, selected, value }, i) => {
      if (i === 0) {
        return value;
      }
      // Letters may have come elsewhere since this place was made: only what it adds counts.
      return selected ? text + value : value.startsWith(initial) ? text + value.slice(initial.length) : value;
    }, this.before);
  }
}
