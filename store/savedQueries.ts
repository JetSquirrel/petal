/**
 * Saved queries: the queries and search phrases a person keeps under a name, per database, as a database
 * client's query library does. The history forgets after `NOTEBOOK_LIMIT` runs; these stay until deleted.
 */
import { signal, Storage } from "nsh";

export interface SavedQuery {
  id: number;
  name: string;
  text: string;
  savedAt: number;
}

/** The most queries kept for one database. */
export const SAVED_QUERY_LIMIT = 200;
const KEY_PREFIX = "saved-queries:";

/** What Storage held, without the entries that aren't a named query. */
export function readSavedQueries(raw: string | null): Omit<SavedQuery, "id">[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter((e) => typeof e?.name === "string" && e.name.trim() && typeof e.text === "string" && e.text.trim())
      .map((e) => ({ name: e.name.trim(), text: e.text, savedAt: typeof e.savedAt === "number" && Number.isFinite(e.savedAt) ? e.savedAt : 0 }));
  } catch {
    return [];
  }
}

export function createSavedQueries() {
  /** By name, as a library lists them. */
  const list = signal<SavedQuery[]>([]);
  let storageKey: string | null = null;
  let loads = 0;
  let nextId = 1;

  const byName = (a: SavedQuery, b: SavedQuery) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

  function keep(next: SavedQuery[]) {
    list.set([...next].sort(byName));
    if (storageKey) Storage.setItem(storageKey, JSON.stringify(list().map(({ name, text, savedAt }) => ({ name, text, savedAt })))).catch(() => {});
  }

  /** Loads the queries saved for a database (`source.key`). */
  async function load(sourceKey: string) {
    const load = ++loads;
    storageKey = null;
    list.set([]);
    const raw = await Storage.getItem(KEY_PREFIX + sourceKey).catch(() => null);
    if (load !== loads) return;
    storageKey = KEY_PREFIX + sourceKey;
    list.set(
      readSavedQueries(raw)
        .slice(0, SAVED_QUERY_LIMIT)
        .map((q) => ({ ...q, id: nextId++ }))
        .sort(byName),
    );
  }

  /** Saves `text` under `name`, in place of the query of that name. Resolves with null, or what is wrong. */
  function save(name: string, text: string): string | null {
    const n = name.trim();
    if (!n) return "Give the query a name.";
    if (!text.trim()) return "There is no query to save.";
    const same = list().find((q) => q.name.toLowerCase() === n.toLowerCase());
    if (!same && list().length >= SAVED_QUERY_LIMIT) return `A database keeps ${SAVED_QUERY_LIMIT} saved queries at most. Delete one first.`;
    const entry: SavedQuery = { id: same?.id ?? nextId++, name: n, text: text.trim(), savedAt: Date.now() };
    keep([...list().filter((q) => q.id !== entry.id), entry]);
    return null;
  }

  function remove(id: number) {
    keep(list().filter((q) => q.id !== id));
  }

  const named = (name: string) => list().find((q) => q.name.toLowerCase() === name.trim().toLowerCase());

  return { list, load, save, remove, named };
}

export type SavedQueries = ReturnType<typeof createSavedQueries>;
