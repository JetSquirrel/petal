/**
 * FalkorDB over the Redis protocol, through Petal's Rust crate (`RespClient` of `petal/native`): TSX can't
 * open a TCP socket.
 *
 * Results are asked for in FalkorDB's compact form, the one that keeps each value's type. It names labels,
 * relationship types and property keys by number, so Petal keeps the three lists and reads them again when
 * a number isn't in them. Petal's own questions go through `GRAPH.RO_QUERY`: `GRAPH.QUERY` creates a graph
 * that isn't there.
 */
import { RespClient } from "petal/native";
import { expandStatement, neighborhoodStatement, relationshipsAmongStatement, searchStatement, type Statement } from "./cypher";
import { graphOf, plainRows, type Encoded, type NativeResult } from "./encoded";
import { neighborhoodOf, scannedSchema } from "./memgraph";
import type { DbRel, GraphResult } from "./model";
import { EMPTY_SCHEMA, SourceError, type ExpandOptions, type GraphSource, type NeighborhoodEntry, type Schema, type SearchSpec } from "./source";

export interface FalkorDbConnection {
  /** `falkor://host:6379` or `redis://…`; `falkors://…` or `rediss://…` for TLS. */
  url: string;
  user: string;
  password: string;
  graph: string;
}

/** Where a FalkorDB address points. */
export function falkorAddress(input: string): { host: string; port: number; tls: boolean } {
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\[[^\]]+\]|[^:/?#@\s]+)(?::(\d{1,5}))?\/?$/i.exec(input.trim());
  if (!input.trim()) throw new SourceError("Enter the database's address.");
  const scheme = (m?.[1] ?? "falkor").toLowerCase();
  if (m && !["falkor", "falkors", "redis", "rediss"].includes(scheme)) {
    throw new SourceError(`Petal reaches FalkorDB over the Redis protocol: use a falkor:// or redis:// address, not ${scheme}://.`);
  }
  const port = Number(m?.[3] ?? 6379);
  if (!m || port < 1 || port > 65535) throw new SourceError("Petal can't read this address. Use falkor://host:6379, with the user and password in their own fields.");
  return { host: m[2], port, tls: scheme === "falkors" || scheme === "rediss" };
}

/** A parameter as a Cypher literal: FalkorDB takes parameters as text before the query. */
function literal(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(literal).join(", ")}]`;
  if (typeof v === "string") return `"${v.replace(/[\\"]/g, "\\$&")}"`;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "null";
}

export function withParameters(st: Statement): string {
  const names = Object.keys(st.parameters);
  return names.length ? `CYPHER ${names.map((k) => `${k}=${literal(st.parameters[k])}`).join(" ")} ${st.statement}` : st.statement;
}

/** The names the compact form refers to by number. */
export interface FalkorNames {
  labels: string[];
  types: string[];
  keys: string[];
}

class UnknownName extends Error {}

const iso = (seconds: unknown) => {
  const date = new Date(Number(seconds) * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace(/(\.000)?Z$/, "");
};
const text = (kind: string, value: string): Encoded => ({ type: "Text", kind, value });
const float = (v: unknown): Encoded => ({ type: "Float", value: Number(/^[+-]?(inf|nan)/i.test(String(v)) ? String(v).replace(/^([+-]?)inf.*$/i, "$1Infinity") : v) });

function duration(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  let rest = Math.abs(seconds);
  const part = (size: number) => {
    const n = Math.floor(rest / size);
    rest -= n * size;
    return n;
  };
  const [d, h, m] = [part(86_400), part(3_600), part(60)];
  const time = `${h ? `${h}H` : ""}${m ? `${m}M` : ""}${rest ? `${rest}S` : ""}`;
  return d || time ? `${sign}P${d ? `${d}D` : ""}${time ? `T${time}` : ""}` : "PT0S";
}

/** Reads a compact reply: `[header, rows, statistics]`, or only the statistics when the query returns nothing. */
export function decodeCompact(reply: unknown, names: FalkorNames): NativeResult {
  const [header, body] = Array.isArray(reply) && reply.length >= 3 ? (reply as [unknown[][], unknown[][][]]) : [[], []];
  const nameOf = (list: string[], i: unknown) => {
    const name = list[Number(i)];
    if (name === undefined) throw new UnknownName();
    return name;
  };
  const props = (list: unknown[][]) => Object.fromEntries(list.map(([key, type, value]) => [nameOf(names.keys, key), decode(type, value)]));
  const decode = (type: unknown, v: any): Encoded => {
    switch (Number(type)) {
      case 1:
        return { type: "Null" };
      case 2:
        return { type: "String", value: String(v) };
      case 3:
        return { type: "Integer", value: String(v) };
      case 4:
        return { type: "Boolean", value: v === "true" };
      case 5:
        return float(v);
      case 6:
        return { type: "List", value: v.map(([t, x]: [unknown, unknown]) => decode(t, x)) };
      case 7: {
        const [id, relType, start, end, properties] = v;
        return { type: "Relationship", id: String(id), relType: nameOf(names.types, relType), start: String(start), end: String(end), properties: props(properties) };
      }
      case 8: {
        const [id, labels, properties] = v;
        return { type: "Node", id: String(id), labels: labels.map((l: unknown) => nameOf(names.labels, l)), properties: props(properties) };
      }
      case 9: // a path: its nodes, then its relationships, each a list
        return { type: "List", value: v.flatMap(([, items]: [unknown, [unknown, unknown][]]) => items.map(([t, x]) => decode(t, x))) };
      case 10: {
        const out: Record<string, Encoded> = {};
        for (let i = 0; i + 1 < v.length; i += 2) out[String(v[i])] = decode(v[i + 1][0], v[i + 1][1]);
        return { type: "Map", value: out } as Encoded;
      }
      case 11:
        return text("Point", `POINT(${Number(v[1])} ${Number(v[0])})`);
      case 12:
        return { type: "List", value: v.map(float) };
      case 13:
        return text("LocalDateTime", iso(v) ?? String(v));
      case 14:
        return text("Date", iso(v)?.split("T")[0] ?? String(v));
      case 15:
        return text("LocalTime", iso(v)?.split("T")[1] ?? String(v));
      case 16:
        return text("Duration", duration(Number(v)));
      default:
        return text("Unknown", typeof v === "string" ? v : JSON.stringify(v));
    }
  };
  const columns = header.map((h) => String(h[1]));
  const cells = body.map((row) => row.map(([type, value]) => decode(type, value)));
  return { columns, cells, rows: plainRows(cells), ...graphOf(cells) };
}

/** Node IDs are integers in FalkorDB, and text in Petal. */
const withIntegerIds = (st: Statement): Statement => {
  const { id, ids, ...rest } = st.parameters;
  return { statement: st.statement, parameters: { ...rest, ...(ids ? { ids: (ids as string[]).map(Number) } : {}), ...(id !== undefined ? { id: Number(id) } : {}) } };
};

export class FalkorDbSource implements GraphSource {
  readonly kind = "falkordb" as const;
  readonly language = "Cypher" as const;
  readonly label: string;
  readonly key: string;
  private client: RespClient | null;
  private schemaCache: Schema = EMPTY_SCHEMA;
  private names: FalkorNames = { labels: [], types: [], keys: [] };

  private constructor(client: RespClient, host: string, private readonly graph: string) {
    this.client = client;
    this.label = `${host}/${graph}`;
    this.key = `falkordb:${host}/${graph}`;
  }

  static async connect(conn: FalkorDbConnection): Promise<FalkorDbSource> {
    const { host, port, tls } = falkorAddress(conn.url);
    const client = new RespClient();
    try {
      try {
        await client.connect(host, port, tls, conn.user, conn.password);
      } catch (e) {
        throw new SourceError(connectError(e, `${host}:${port}`), "RESP_CONNECT");
      }
      const graph = conn.graph.trim();
      let graphs: string[];
      try {
        graphs = JSON.parse(await client.command(JSON.stringify(["GRAPH.LIST"])));
      } catch (e) {
        const message = messageOf(e);
        throw new SourceError(/unknown command/i.test(message) ? `${host}:${port} is a Redis server without FalkorDB.` : message, "RESP_QUERY");
      }
      if (!graph || !graphs.includes(graph)) {
        const list = graphs.length ? `The graphs on this server: ${graphs.join(", ")}.` : "This server has no graphs yet.";
        throw new SourceError(`${graph ? `There is no graph ${graph}.` : "Enter the graph to open."} ${list}`, "GRAPH");
      }
      return new FalkorDbSource(client, `${host}:${port}`, graph);
    } catch (e) {
      client.dispose();
      throw e;
    }
  }

  close() {
    try {
      this.client?.close();
      this.client?.dispose();
    } catch {
      // already gone
    }
    this.client = null;
  }

  private async command(args: string[]): Promise<unknown> {
    if (!this.client) throw new SourceError("The connection is closed.", "CLOSED");
    try {
      return JSON.parse(await this.client.command(JSON.stringify(args)));
    } catch (e) {
      throw new SourceError(messageOf(e), "RESP_QUERY");
    }
  }

  private async readNames() {
    const list = async (procedure: string) => {
      const reply = (await this.command(["GRAPH.RO_QUERY", this.graph, `CALL ${procedure}()`])) as [unknown, unknown[][]];
      return reply[1].map((row) => String(row[0]));
    };
    const [labels, types, keys] = await Promise.all([list("db.labels"), list("db.relationshipTypes"), list("db.propertyKeys")]);
    this.names = { labels, types, keys };
  }

  private async run(st: Statement, command = "GRAPH.RO_QUERY"): Promise<NativeResult> {
    const reply = await this.command([command, this.graph, withParameters(st), "--compact"]);
    try {
      return decodeCompact(reply, this.names);
    } catch (e) {
      if (!(e instanceof UnknownName)) throw e;
    }
    await this.readNames();
    try {
      return decodeCompact(reply, this.names);
    } catch (e) {
      if (e instanceof UnknownName) throw new SourceError("The graph changed while Petal was reading it. Run the query again.", "RESP_QUERY");
      throw e;
    }
  }

  async schema(): Promise<Schema> {
    // The numbers mean something else once a graph is deleted and made again: start over with each schema.
    await this.readNames();
    this.schemaCache = await scannedSchema((statement) => this.run({ statement, parameters: {} }));
    return this.schemaCache;
  }

  async search(spec: SearchSpec, limit: number): Promise<GraphResult> {
    const res = await this.run(searchStatement(spec, limit, this.schemaCache, "falkordb"), spec.kind === "raw" ? "GRAPH.QUERY" : undefined);
    return { nodes: res.nodes, rels: res.rels, rows: res.cells.length, table: { columns: res.columns, rows: res.rows } };
  }

  async expand(ids: string[], options: ExpandOptions): Promise<GraphResult> {
    const res = await this.run(withIntegerIds(expandStatement(ids, options, "falkordb")));
    return { nodes: res.nodes, rels: res.rels, rows: res.cells.length };
  }

  async relationshipsAmong(ids: string[]): Promise<DbRel[]> {
    if (!ids.length) return [];
    return (await this.run(withIntegerIds(relationshipsAmongStatement(ids, "falkordb")))).rels;
  }

  async neighborhood(id: string): Promise<NeighborhoodEntry[]> {
    return neighborhoodOf(await this.run(withIntegerIds(neighborhoodStatement(id, "falkordb"))));
  }
}

function messageOf(e: unknown): string {
  const msg = (e instanceof Error ? e.message : String(e)).trim();
  return msg.length > 400 ? `${msg.slice(0, 400)}…` : msg;
}

function connectError(e: unknown, host: string): string {
  const msg = messageOf(e);
  if (/desktop version/i.test(msg)) return msg;
  if (/WRONGPASS|NOAUTH|invalid password|invalid username/i.test(msg)) return "The user name or password is wrong.";
  if (/^Couldn't reach |didn't answer/.test(msg)) return `Couldn't reach ${host}. Check the address and that FalkorDB is running. (${msg})`;
  return `Couldn't connect to ${host}: ${msg}`;
}
