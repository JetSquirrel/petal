/**
 * ArcadeDB over its HTTP API (`/api/v1`), with its own openCypher engine. The statements are `cypher.ts`'s as
 * Neo4j gets them: ArcadeDB has `elementId()` (a record ID such as `#1:0`), `toStringOrNull()` and `n[k]`.
 *
 * Its answers are plain JSON. A record is an object with `@rid`, `@type` and `@cat` (`v` or `e`), and a row
 * whose only column is a record comes as the record itself, without the column's name. A node with several
 * labels has a type made of them, joined by `~`.
 */
import { expandStatement, neighborhoodStatement, relationshipsAmongStatement, searchStatement, type Statement } from "./cypher";
import { graphOf, plainRows, type Encoded, type NativeResult } from "./encoded";
import { neighborhoodOf } from "./memgraph";
import { fromPlain, type DbRel, type GraphResult } from "./model";
import { EMPTY_SCHEMA, SourceError, type ExpandOptions, type GraphSource, type NeighborhoodEntry, type Schema, type SearchSpec } from "./source";

export interface ArcadeDbConnection {
  /** `http://host:2480`, or `https://…`. */
  url: string;
  user: string;
  password: string;
  database: string;
}

const TIMEOUT_MS = 60_000;

/** The server's base URL: `http://` and port 2480 added when they are missing. */
export function arcadeBase(input: string): string {
  const text = input.trim();
  if (!text) throw new SourceError("Enter the database's address.");
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(text)?.[1].toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") throw new SourceError(`Petal reaches ArcadeDB over HTTP: use an http:// or https:// address, not ${scheme}://.`);
  let url: URL;
  try {
    url = new URL(scheme ? text : `http://${text}`);
  } catch {
    throw new SourceError(`${text} isn't an address Petal can read. Use http://host:2480.`);
  }
  const port = url.port || (scheme ? "" : "2480");
  return `${url.protocol}//${url.hostname}${port ? `:${port}` : ""}`;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/** A value of ArcadeDB's JSON in Petal's encoding: records become nodes and relationships, a path a list of them. */
function encode(v: unknown): Encoded {
  if (Array.isArray(v)) return { type: "List", value: v.map(encode) } as Encoded;
  if (!isObject(v)) return fromPlain(v);
  if (v._type === "path" && Array.isArray(v.nodes) && Array.isArray(v.relationships)) return encode([...v.nodes, ...v.relationships]);
  const properties: Record<string, Encoded> = {};
  const record = typeof v["@rid"] === "string";
  for (const [k, x] of Object.entries(v)) if (!record || !k.startsWith("@")) properties[k] = encode(x);
  if (!record) return { type: "Map", value: properties } as Encoded;
  const id = String(v["@rid"]);
  const type = String(v["@type"] ?? "");
  if (v["@cat"] === "e") return { type: "Relationship", id, relType: type, start: String(v["@out"]), end: String(v["@in"]), properties };
  return { type: "Node", id, labels: type.split("~").filter(Boolean), properties };
}

/** Reads the `result` of ArcadeDB's answer. */
export function decodeArcade(result: unknown): NativeResult {
  const rows = (Array.isArray(result) ? result : []).map((row): Json => (isObject(row) && row["@rid"] === undefined ? row : { result: row }));
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cells = rows.map((row) => columns.map((c) => encode(row[c])));
  return { columns, cells, rows: plainRows(cells), ...graphOf(cells) };
}

/**
 * Labels and relationship types with their counts, from `schema:types`. A type's `records` leaves out those
 * of the types that extend it, which a query by its name also finds, so they are added.
 */
export function arcadeTypes(result: unknown): Pick<Schema, "labels" | "relTypes"> {
  const types = (Array.isArray(result) ? result : []).filter(isObject);
  const parents = new Map(types.map((t) => [String(t.name), Array.isArray(t.parentTypes) ? t.parentTypes.map(String) : []]));
  const counts = new Map<string, number>();
  for (const t of types) {
    const above = new Set<string>();
    const climb = (name: string) => {
      if (above.has(name)) return;
      above.add(name);
      parents.get(name)?.forEach(climb);
    };
    climb(String(t.name));
    for (const name of above) counts.set(name, (counts.get(name) ?? 0) + (Number(t.records) || 0));
  }
  const of = (kind: string) =>
    types
      .filter((t) => t.type === kind && !String(t.name).includes("~"))
      .map((t) => ({ name: String(t.name), count: counts.get(String(t.name)) ?? 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { labels: of("vertex"), relTypes: of("edge") };
}

export class ArcadeDbSource implements GraphSource {
  readonly kind = "arcadedb" as const;
  readonly language = "Cypher" as const;
  readonly label: string;
  readonly key: string;
  private schemaCache: Schema = EMPTY_SCHEMA;

  private constructor(private readonly base: string, private readonly conn: ArcadeDbConnection) {
    this.label = `${new URL(base).host}/${conn.database}`;
    this.key = `arcadedb:${base}/${conn.database}`;
  }

  static async connect(conn: ArcadeDbConnection): Promise<ArcadeDbSource> {
    const source = new ArcadeDbSource(arcadeBase(conn.url), { ...conn, database: conn.database.trim() });
    const found = (await source.request("databases")).result;
    const databases = Array.isArray(found) ? found.map(String) : [];
    const { database } = source.conn;
    if (!database || !databases.includes(database)) {
      const list = databases.length ? `The databases ${conn.user || "this user"} can open: ${databases.join(", ")}.` : `${conn.user || "This user"} can't open any database on this server.`;
      throw new SourceError(`${database ? `There is no database ${database}.` : "Enter the database to open."} ${list}`, "DATABASE");
    }
    const { languages } = await source.request("server?mode=basic");
    if (Array.isArray(languages) && !languages.includes("opencypher")) {
      throw new SourceError("This ArcadeDB server has no openCypher engine, which Petal needs. Update ArcadeDB.", "VERSION");
    }
    return source;
  }

  private async request(path: string, body?: unknown): Promise<Json> {
    const host = new URL(this.base).host;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.conn.user) headers.Authorization = `Basic ${Buffer.from(`${this.conn.user}:${this.conn.password}`, "utf8").toString("base64")}`;
    if (body) headers["Content-Type"] = "application/json";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${this.base}/api/v1/${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: controller.signal });
      const text = await res.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        // Not ArcadeDB's API: told below.
      }
      if (res.status === 401 || res.status === 403) throw new SourceError("The user name or password is wrong, or the user may not do this.", "AUTH");
      if (!isObject(json)) throw new SourceError(`No ArcadeDB HTTP API at ${host} (it answered ${res.status}).`, `HTTP_${res.status}`);
      if (!res.ok) throw new SourceError(arcadeError(json), `HTTP_${res.status}`);
      return json;
    } catch (e) {
      if (e instanceof SourceError) throw e;
      if (controller.signal.aborted) throw new SourceError(`${host} didn't answer within ${TIMEOUT_MS / 1000} seconds.`, "TIMEOUT");
      throw new SourceError(`Couldn't reach ${host}. Check the address and that ArcadeDB is running.`, "NETWORK");
    } finally {
      clearTimeout(timer);
    }
  }

  /** `query` refuses statements that write; `command` runs any, which only what the person wrote needs. */
  private async run(st: Statement, endpoint: "query" | "command" = "query", language = "opencypher"): Promise<unknown> {
    const path = `${endpoint}/${encodeURIComponent(this.conn.database)}`;
    return (await this.request(path, { language, command: st.statement, params: st.parameters })).result;
  }

  private async cypher(st: Statement, endpoint?: "query" | "command"): Promise<NativeResult> {
    return decodeArcade(await this.run(st, endpoint));
  }

  async schema(): Promise<Schema> {
    const [types, sample] = await Promise.all([
      this.run({ statement: "select from schema:types", parameters: {} }, "query", "sql"),
      this.run({ statement: "MATCH (a)-[r]->(b) WITH a, r, b LIMIT 5000 RETURN DISTINCT labels(a) AS f, type(r) AS t, labels(b) AS e", parameters: {} }),
    ]);
    const patterns = new Map<string, Schema["patterns"][number]>();
    for (const row of (Array.isArray(sample) ? sample : []) as { f: string[]; t: string; e: string[] }[]) {
      for (const from of row.f) for (const to of row.e) patterns.set(JSON.stringify([from, row.t, to]), { from, type: row.t, to });
    }
    this.schemaCache = { ...arcadeTypes(types), patterns: [...patterns.values()] };
    return this.schemaCache;
  }

  async search(spec: SearchSpec, limit: number): Promise<GraphResult> {
    const res = await this.cypher(searchStatement(spec, limit, this.schemaCache), spec.kind === "raw" ? "command" : "query");
    return { nodes: res.nodes, rels: res.rels, rows: res.cells.length, table: { columns: res.columns, rows: res.rows } };
  }

  async expand(ids: string[], options: ExpandOptions): Promise<GraphResult> {
    const res = await this.cypher(expandStatement(ids, options));
    return { nodes: res.nodes, rels: res.rels, rows: res.cells.length };
  }

  async relationshipsAmong(ids: string[]): Promise<DbRel[]> {
    if (!ids.length) return [];
    return (await this.cypher(relationshipsAmongStatement(ids))).rels;
  }

  async neighborhood(id: string): Promise<NeighborhoodEntry[]> {
    return neighborhoodOf(await this.cypher(neighborhoodStatement(id)));
  }
}

/** What went wrong, from an error's `detail`, without the Java exception's name after it. */
function arcadeError(json: Json): string {
  const text = String(json.detail || json.error || "The query failed.").replace(/ -> [A-Za-z.]*Exception\b.*$/s, "").trim();
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}
