/** Rows of the ItemVariationStore that anchors and kerning share; GDEF carries it. */
import { encodeItemVariationStore, regionKey, variationIndex } from "./item-variations.js";
import type { RegionDelta } from "./model.js";

/** Equal rows are stored once. */
export class VariationRows {
  private readonly rows: RegionDelta[][] = [];
  private readonly known = new Map<string, number>();

  constructor(private readonly axes: string[]) {}

  /** The VariationIndex of a row with these deltas. */
  add(deltas: RegionDelta[]): number {
    const key = JSON.stringify(deltas.map(({ support, delta }) => [regionKey(support, this.axes), delta]));
    const index = this.known.get(key) ?? this.rows.push(deltas) - 1;
    this.known.set(key, index);
    return variationIndex(index);
  }

  get isEmpty(): boolean {
    return this.rows.length === 0;
  }

  encode(): Uint8Array {
    return encodeItemVariationStore(this.rows, this.axes);
  }
}
