/**
 * The properties a label's nodes (or a relationship type's relationships) carry, read from a sample of them:
 * graph databases rarely declare property keys, so the data model's properties are what the data shows.
 */
import type { Value } from "../graph/model";

export interface PropertyInfo {
  key: string;
  /** The value types seen under the key, most common first: `String`, `Integer`, `Date`, `List`. */
  kinds: string[];
  /** How many of the sampled elements have the key (with a value that isn't null). */
  seen: number;
}

export interface PropertySample {
  /** How many nodes or relationships were read. */
  sampled: number;
  properties: PropertyInfo[];
}

/** How many elements a sample reads. */
export const PROPERTY_SAMPLE = 50;

const kindName = (v: Value) => (v.type === "Text" ? v.kind : v.type);

/** The keys of `elements`, those most of them have first, then by name. */
export function summarizeProperties(elements: { properties: Record<string, Value> }[]): PropertySample {
  const byKey = new Map<string, { seen: number; kinds: Map<string, number> }>();
  for (const e of elements) {
    for (const [key, value] of Object.entries(e.properties)) {
      if (value.type === "Null") continue;
      let entry = byKey.get(key);
      if (!entry) byKey.set(key, (entry = { seen: 0, kinds: new Map() }));
      entry.seen++;
      const kind = kindName(value);
      entry.kinds.set(kind, (entry.kinds.get(kind) ?? 0) + 1);
    }
  }
  const properties = [...byKey].map(([key, e]) => ({
    key,
    seen: e.seen,
    kinds: [...e.kinds].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([kind]) => kind),
  }));
  properties.sort((a, b) => b.seen - a.seen || a.key.localeCompare(b.key));
  return { sampled: elements.length, properties };
}

/** "all 50", "12 of 50": how many of the sample have a key. */
export function coverage(info: PropertyInfo, sampled: number): string {
  return info.seen >= sampled ? `all ${sampled}` : `${info.seen} of ${sampled}`;
}
