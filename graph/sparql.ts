import { orient } from "./cypher";
import { EMPTY_RESULT, type DbNode, type DbRel, type GraphResult, type Value } from "./model";
import { EMPTY_SCHEMA, SourceError, type ExpandOptions, type GraphSource, type NeighborhoodEntry, type NodeStep, type Schema, type SearchSpec } from "./source";

export interface SparqlConnection {
  url: string;
  user: string;
  password: string;
}

interface Term {
  type: "uri" | "bnode" | "literal" | "typed-literal";
  value: string;
  datatype?: string;
  "xml:lang"?: string;
}

type Binding = Record<string, Term | undefined>;

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const XSD = "http://www.w3.org/2001/XMLSchema#";
const TYPE = `${RDF}type`;
const SCHEMA_NAMES = 500;
const SCHEMA_SAMPLE = 2000;
const TIMEOUT_MS = 30_000;
const URI_ID = "iri:";
const NULL: Value = { type: "Null" };
const string = (value: string): Value => ({ type: "String", value });
let nextBlankScope = 0;

export function rdfName(iri: string): string {
  const slashOrFragment = iri.split(/[\/#]/).filter(Boolean);
  return slashOrFragment.length > 1 ? slashOrFragment[slashOrFragment.length - 1] : iri.split(":").pop() || iri;
}

/** Skip the SPARQL prologue before detecting the query form. */
export function sparqlForm(text: string): string {
  const prologue = /^(?:\s+|#[^\r\n]*|(?:BASE|PREFIX\s+[^\s:]*:)\s*<[^>]*>)+/i;
  return /^([a-z]+)\b(?![:/])/.exec(text.replace(prologue, "").trimStart().toLowerCase())?.[1] ?? "";
}

export function looksLikeSparql(text: string): boolean {
  const form = sparqlForm(text);
  if (/^(select|ask|construct|describe|insert|delete|load|clear|create|drop|copy|move|add|with)$/.test(form)) return true;
  return /^\s*(PREFIX|BASE)\s/i.test(text);
}

const isIri = (term: Term | undefined): term is Term & { type: "uri" } => term?.type === "uri";

function iriRef(iri: string): string {
  if (!/^[a-z][a-z0-9+.-]*:/i.test(iri) || /[<>"{}|^`\\\u0000-\u0020]/.test(iri)) {
    throw new SourceError(`Invalid RDF IRI: ${iri}`);
  }
  return `<${iri}>`;
}

function termValue(term: Term): Value {
  if (term.type === "uri") return { type: "Text", kind: "IRI", value: term.value };
  if (term.type === "bnode") return { type: "Text", kind: "Blank node", value: `_:${term.value}` };
  if (term["xml:lang"]) return { type: "Text", kind: `Language · ${term["xml:lang"]}`, value: term.value };
  const kind = term.datatype?.startsWith(XSD) ? term.datatype.slice(XSD.length) : term.datatype;
  if (kind === "boolean" && /^(true|false|0|1)$/.test(term.value)) return { type: "Boolean", value: term.value === "true" || term.value === "1" };
  if (kind === "integer" && /^[+-]?\d+$/.test(term.value)) return { type: "Integer", value: term.value };
  return kind && kind !== "string" ? { type: "Text", kind, value: term.value } : string(term.value);
}

function endpointOf(input: string): URL {
  try {
    const url = new URL(input.trim());
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password && !url.hash) return url;
  } catch {
    // The connection dialog provides separate fields for credentials.
  }
  throw new SourceError("Enter a SPARQL endpoint starting with http:// or https://. Use the separate fields for credentials.");
}

function graphFrom(bindings: Binding[], read: (row: Binding, addNode: (term?: Term, label?: string) => DbNode | undefined, addTriple: (s?: Term, p?: Term, o?: Term) => void) => void) {
  const nodes = new Map<string, DbNode>();
  const rels = new Map<string, DbRel>();
  const blankScope = ++nextBlankScope;
  const idOf = (term: Term) => {
    if (term.type === "uri") return `${URI_ID}${term.value}`;
    if (term.type === "bnode") return `blank:${blankScope}:${term.value}`;
    return `literal:${JSON.stringify([term.value, term["xml:lang"] ? RDF + "langString" : term.datatype ?? XSD + "string", term["xml:lang"]?.toLowerCase() ?? ""])}`;
  };
  const addNode = (term?: Term, label?: string) => {
    if (!term) return;
    const id = idOf(term);
    let node = nodes.get(id);
    if (!node) {
      const properties: Record<string, Value> = term.type === "uri"
        ? { name: string(rdfName(term.value)), iri: termValue(term) }
        : { name: string(term.value), value: termValue(term) };
      node = { id, labels: [], properties };
      nodes.set(id, node);
    }
    if (label && !node.labels.includes(label)) node.labels.push(label);
    return node;
  };
  const addTriple = (subject?: Term, predicate?: Term, object?: Term) => {
    if (!subject || (subject.type !== "uri" && subject.type !== "bnode") || !isIri(predicate) || !object) return;
    const start = addNode(subject, predicate.value === TYPE && isIri(object) ? object.value : undefined)!.id;
    const end = addNode(object)!.id;
    const type = predicate.value;
    const id = JSON.stringify([start, type, end]);
    rels.set(id, { id, type, start, end, properties: {} });
  };
  for (const binding of bindings) read(binding, addNode, addTriple);
  return { nodes: [...nodes.values()], rels: [...rels.values()], rows: bindings.length };
}

function textFilter(variable: string, value: string, suffix: number | string): string {
  const text = JSON.stringify(value);
  const prop = `?value${suffix}`;
  return `FILTER(CONTAINS(LCASE(STR(${variable})), ${text}) || EXISTS { ${variable} ?key${suffix} ${prop} . FILTER(isLiteral(${prop}) && CONTAINS(LCASE(STR(${prop})), ${text})) })`;
}

function nodeFilters(variable: string, step: NodeStep, suffix: number | string): string[] {
  const clauses: string[] = [];
  if (step.label) clauses.push(`${variable} a ${iriRef(step.label)} .`);
  if (step.text) clauses.push(textFilter(variable, step.text.toLowerCase(), suffix));
  return clauses;
}

const queryLimit = (limit: number) => Math.max(1, Math.min(10_000, Math.floor(limit) || 1));
const tripleResult = (rows: Binding[]) => graphFrom(rows, (row, _addNode, addTriple) => addTriple(row.s, row.p, row.o));

export class SparqlSource implements GraphSource {
  readonly kind = "sparql" as const;
  readonly language = "SPARQL" as const;
  readonly label: string;
  readonly key: string;
  private currentSchema = EMPTY_SCHEMA;

  static connect(connection: SparqlConnection): SparqlSource {
    return new SparqlSource(endpointOf(connection.url), connection);
  }

  private constructor(private readonly endpoint: URL, private readonly conn: SparqlConnection) {
    this.label = `${endpoint.host}${endpoint.pathname}`;
    this.key = JSON.stringify([this.kind, endpoint.href, conn.user]);
  }

  private async request(query: string): Promise<{ columns: string[]; bindings: Binding[]; boolean?: boolean }> {
    const headers: Record<string, string> = { Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" };
    if (this.conn.user) headers.Authorization = `Basic ${Buffer.from(`${this.conn.user}:${this.conn.password}`, "utf8").toString("base64")}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let data: { head?: { vars?: unknown }; results?: { bindings?: unknown }; boolean?: unknown };
    try {
      const response = await fetch(this.endpoint.href, { method: "POST", headers, body: `query=${encodeURIComponent(query)}`, signal: controller.signal });
      if (response.status === 401 || response.status === 403) throw new SourceError("The endpoint refused access. Check the credentials and query permissions.", "AUTH");
      if (!response.ok) {
        const detail = (await response.text()).trim().slice(0, 300);
        throw new SourceError(`The SPARQL endpoint answered ${response.status}${detail ? `: ${detail}` : "."}`, `HTTP_${response.status}`);
      }
      try {
        data = await response.json();
      } catch {
        throw new SourceError("The endpoint did not return SPARQL JSON results.", "SPARQL_RESULT");
      }
    } catch (error) {
      if (controller.signal.aborted) throw new SourceError("The SPARQL query timed out.", "TIMEOUT");
      if (error instanceof SourceError) throw error;
      throw new SourceError(`Could not reach the SPARQL endpoint at ${this.label}.`, "NETWORK");
    } finally {
      clearTimeout(timeout);
    }
    if (typeof data?.boolean === "boolean") return { columns: ["boolean"], bindings: [], boolean: data.boolean };
    const columns = data?.head?.vars;
    const bindings = data?.results?.bindings;
    if (!Array.isArray(columns) || !columns.every((c) => typeof c === "string") || !Array.isArray(bindings)) {
      throw new SourceError("The endpoint did not return SPARQL JSON results.", "SPARQL_RESULT");
    }
    return { columns, bindings: bindings.map(decodeBinding) };
  }

  async schema(): Promise<Schema> {
    const names = async (query: string) => (await this.request(query)).bindings.flatMap(({ name }) => isIri(name) ? [{ name: name.value }] : []);
    const [labels, relTypes, paths] = await Promise.all([
      names(`SELECT DISTINCT ?name WHERE { ?s a ?name . FILTER(isIRI(?name)) } LIMIT ${SCHEMA_NAMES}`),
      names(`SELECT DISTINCT ?name WHERE { ?s ?name ?o } LIMIT ${SCHEMA_NAMES}`),
      this.request(`SELECT DISTINCT ?from ?p ?to WHERE {
        { SELECT ?s ?p ?o WHERE { ?s ?p ?o . FILTER(?p != <${TYPE}> && isIRI(?o)) } LIMIT ${SCHEMA_SAMPLE} }
        ?s a ?from . ?o a ?to . FILTER(isIRI(?from) && isIRI(?to))
      } LIMIT ${SCHEMA_SAMPLE}`),
    ]);
    this.currentSchema = {
      labels,
      relTypes,
      patterns: paths.bindings.flatMap(({ from, p, to }) => isIri(from) && isIri(p) && isIri(to) ? [{ from: from.value, type: p.value, to: to.value }] : []),
    };
    return this.currentSchema;
  }

  async search(spec: SearchSpec, limit: number): Promise<GraphResult> {
    if (spec.kind === "raw") {
      if (!/^(select|ask)$/.test(sparqlForm(spec.statement))) throw new SourceError("Use a SPARQL SELECT or ASK query on this connection.");
      const { columns, bindings, boolean } = await this.request(spec.statement);
      if (boolean !== undefined) return { ...EMPTY_RESULT, rows: 1, table: { columns, rows: [[{ type: "Boolean", value: boolean }]] } };
      const graph = ["s", "p", "o"].every((name) => columns.includes(name)) ? tripleResult(bindings) : { ...EMPTY_RESULT, rows: bindings.length };
      const rows = bindings.map((row) => columns.map((name) => {
        const value = row[name];
        return value ? termValue(value) : NULL;
      }));
      return { ...graph, table: { columns, rows } };
    }
    const nodes = spec.kind === "text" ? [{ text: spec.term }] : spec.nodes;
    const rels = spec.kind === "text" ? [] : spec.rels;
    if (!nodes.length) return EMPTY_RESULT;
    const fields = nodes.map((_, i) => `?n${i}`);
    const clauses = nodes.flatMap((step, i) => nodeFilters(fields[i], step, i));
    if (!rels.length && !nodes[0].label) {
      clauses.unshift("{ ?n0 ?predicate ?object } UNION { ?subject ?predicate ?n0 . FILTER(isIRI(?n0)) }");
    }
    const projections = [...fields];
    const directions = rels.map((rel, i) => rel.direction ?? orient(this.currentSchema, nodes[i].label, rel.type, nodes[i + 1].label));
    rels.forEach((rel, i) => {
      const a = fields[i];
      const b = fields[i + 1];
      const p = `?p${i}`;
      projections.push(p);
      if (rel.type) clauses.push(`VALUES ${p} { ${iriRef(rel.type)} }`);
      if (directions[i] === "out") clauses.push(`${a} ${p} ${b} .`);
      else if (directions[i] === "in") clauses.push(`${b} ${p} ${a} .`);
      else {
        // A type-only search needs each triple once. Other steps may constrain either end.
        if (nodes.length === 2 && !nodes.some((node) => node.label || node.text)) clauses.push(`${a} ${p} ${b} .`);
        else {
          projections.push(`?reverse${i}`);
          clauses.push(`{ ${a} ${p} ${b} } UNION { ${b} ${p} ${a} . BIND(true AS ?reverse${i}) }`);
        }
      }
    });
    const { bindings } = await this.request(`SELECT DISTINCT ${projections.join(" ")} WHERE { ${clauses.join("\n")} } LIMIT ${queryLimit(limit)}`);
    return graphFrom(bindings, (row, addNode, addTriple) => {
      nodes.forEach((step, i) => addNode(row[`n${i}`], step.label));
      rels.forEach((_, i) => {
        const a = row[`n${i}`];
        const b = row[`n${i + 1}`];
        const reverse = directions[i] === "in" || row[`reverse${i}`] !== undefined;
        addTriple(reverse ? b : a, row[`p${i}`], reverse ? a : b);
      });
    });
  }

  private values(ids: string[]): string {
    return [...new Set(ids)].filter((id) => id.startsWith(URI_ID)).map((id) => iriRef(id.slice(URI_ID.length))).join(" ");
  }

  async expand(ids: string[], options: ExpandOptions): Promise<GraphResult> {
    const values = this.values(ids);
    if (!values) return EMPTY_RESULT;
    const branch = (anchor: "s" | "o", other: "s" | "o") =>
      `{ VALUES ?${anchor} { ${values} } ?s ?p ?o . ${nodeFilters(`?${other}`, options, other).join(" ")} }`;
    const branches: string[] = [];
    if (options.direction !== "in") branches.push(branch("s", "o"));
    if (options.direction !== "out") branches.push(branch("o", "s"));
    const predicate = options.type ? `VALUES ?p { ${iriRef(options.type)} }` : "";
    const { bindings } = await this.request(`SELECT DISTINCT ?s ?p ?o WHERE { ${predicate} ${branches.join(" UNION ")} } LIMIT ${queryLimit(options.limit)}`);
    return tripleResult(bindings);
  }

  async relationshipsAmong(ids: string[]): Promise<DbRel[]> {
    if (ids.length > 200) return [];
    const values = this.values(ids);
    if (!values) return [];
    const { bindings } = await this.request(`SELECT ?s ?p ?o WHERE { VALUES ?s { ${values} } VALUES ?o { ${values} } ?s ?p ?o } LIMIT 1000`);
    return tripleResult(bindings).rels;
  }

  async neighborhood(id: string): Promise<NeighborhoodEntry[]> {
    const term = this.values([id]);
    if (!term) return [];
    const { bindings } = await this.request(`SELECT ?p ?direction (COUNT(*) AS ?count) WHERE {
      { ${term} ?p ?other . BIND("out" AS ?direction) } UNION { ?other ?p ${term} . BIND("in" AS ?direction) }
    } GROUP BY ?p ?direction`);
    return bindings.flatMap(({ p, direction, count }) => {
      const way = direction?.value;
      const n = Number(count?.value);
      return isIri(p) && (way === "in" || way === "out") && Number.isFinite(n) ? [{ type: p.value, direction: way, count: n }] : [];
    });
  }
}

function decodeBinding(value: unknown): Binding {
  const binding: Binding = Object.create(null);
  if (!value || typeof value !== "object") return binding;
  for (const [name, term] of Object.entries(value)) {
    if (!term || typeof term !== "object" || typeof term.value !== "string") continue;
    if (term.type !== "uri" && term.type !== "bnode" && term.type !== "literal" && term.type !== "typed-literal") continue;
    binding[name] = {
      type: term.type,
      value: term.value,
      datatype: typeof term.datatype === "string" ? term.datatype : undefined,
      "xml:lang": typeof term["xml:lang"] === "string" ? term["xml:lang"] : undefined,
    };
  }
  return binding;
}
