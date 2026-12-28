import { expect, test } from "nsh/test";
import { expandStatement, orient, searchStatement } from "./cypher";
import { cypherWrite, DemoSource } from "./demo";
import { BUILDS } from "./hawdbHelper";
import { boltConnectError } from "./memgraph";
import { nodeCaption, valueText } from "./model";
import { collectTyped, decodeTyped, httpBase, isBoltAddress, withProtocol } from "./neo4j";
import { parsePhrase, phraseOf, suggest, tokenize } from "./phrase";
import type { Schema } from "./source";

const schema: Schema = {
  labels: [{ name: "Person" }, { name: "Company" }, { name: "Project" }, { name: "City" }],
  relTypes: [{ name: "WORKS_AT" }, { name: "MAINTAINS" }, { name: "LIVES_IN" }, { name: "KNOWS" }],
  patterns: [
    { from: "Person", type: "WORKS_AT", to: "Company" },
    { from: "Person", type: "MAINTAINS", to: "Project" },
    { from: "Person", type: "LIVES_IN", to: "City" },
    { from: "Person", type: "KNOWS", to: "Person" },
  ],
};

test("Bolt connection guidance survives localized OS details", () => {
  const uri = "bolt://localhost:7687";
  const detail = "Couldn't reach localhost:7687: 由于目标计算机积极拒绝，无法连接。 (os error 10061)";
  expect(boltConnectError(new Error(detail), uri, "Memgraph")).toBe(
    `Couldn't reach localhost:7687. Check the address and that Memgraph is running. (${detail})`,
  );
  expect(boltConnectError(new Error(detail), uri, "PuppyGraph")).toContain("Check the address and that PuppyGraph is running.");
  expect(boltConnectError(new Error(detail), uri, "Neo4j")).toContain("Couldn't reach localhost:7687 over Bolt.");
  expect(boltConnectError(new Error("authentication failed"), uri, "Neo4j")).toBe("The user name or password is wrong.");
});

test("each supported desktop HawDB release archive has a pinned SHA-256", () => {
  for (const { sha256 } of Object.values(BUILDS)) {
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  }
});

test("tokenizes quoted words as one", () => {
  expect(tokenize(`Person "Sparrow DB"  WORKS_AT`)).toEqual(["Person", "Sparrow DB", "WORKS_AT"]);
});

test("SPARQL phrases keep the exact case of RDF identifiers", () => {
  const upper = "https://example.org/Person";
  const lower = "https://example.org/person";
  const rdfSchema: Schema = { labels: [{ name: upper }, { name: lower }], relTypes: [], patterns: [] };
  expect(parsePhrase(upper, rdfSchema, "SPARQL")).toEqual({ kind: "pattern", nodes: [{ label: upper }], rels: [] });
  expect(parsePhrase(lower, rdfSchema, "SPARQL")).toEqual({ kind: "pattern", nodes: [{ label: lower }], rels: [] });
  expect(suggest("https://example.org/Pers", rdfSchema, [], "SPARQL").map((item) => item.phrase).slice(0, 2)).toEqual([upper, lower]);
});

test("reads labels, types and words, in any case", () => {
  expect(parsePhrase("person works_at company", schema)).toEqual({
    kind: "pattern",
    nodes: [{ label: "Person" }, { label: "Company" }],
    rels: [{ type: "WORKS_AT" }],
  });
  expect(parsePhrase("Person Inês", schema)).toEqual({ kind: "pattern", nodes: [{ label: "Person", text: "Inês" }], rels: [] });
  expect(parsePhrase("MAINTAINS", schema)).toEqual({ kind: "pattern", nodes: [{}, {}], rels: [{ type: "MAINTAINS" }] });
  expect(parsePhrase("Person City", schema)).toEqual({ kind: "pattern", nodes: [{ label: "Person" }, { label: "City" }], rels: [{}] });
  expect(parsePhrase("lattice", schema)).toEqual({ kind: "text", term: "lattice" });
  expect(parsePhrase("match (n) return n", schema)).toEqual({ kind: "raw", statement: "match (n) return n" });
  expect(parsePhrase("CREATE (:Person {name: 'x'})", schema)?.kind).toBe("raw");
  expect(parsePhrase("explain match (n) return n", schema)?.kind).toBe("raw");
  expect(parsePhrase("Create", schema)?.kind).not.toBe("raw");
  expect(parsePhrase("   ", schema)).toBe(null);
});

test("a phrase reads back as itself", () => {
  for (const p of ["Person WORKS_AT Company", `Person "Inês Carvalho"`, "Project"]) {
    expect(phraseOf(parsePhrase(p, schema)!)).toBe(p);
  }
});

test("suggests completions and the patterns that continue a phrase", () => {
  const s = suggest("Pe", schema, [], "Cypher").map((x) => x.phrase);
  expect(s[0]).toBe("Person");
  const more = suggest("Person", schema, [], "Cypher").map((x) => x.phrase);
  expect(more).toContain("Person WORKS_AT Company");
  expect(more).toContain("Person LIVES_IN City");
  const empty = suggest("", schema, ["Project"], "Cypher").map((x) => x.phrase);
  expect(empty[0]).toBe("Project");
  expect(suggest("MATCH (n) RETURN n", schema, [], null)).toEqual([]);
});

test("builds Cypher that follows the schema's direction and keeps words in parameters", () => {
  const st = searchStatement(parsePhrase("Company WORKS_AT Person Inês", schema)!, 50, schema);
  expect(st.statement).toBe(
    "MATCH p = (n0:`Company`)<-[r0:`WORKS_AT`]-(n1:`Person`) WHERE any(k IN keys(n1) WHERE toLower(toStringOrNull(n1[k])) CONTAINS $t1) RETURN p LIMIT 50",
  );
  expect(st.parameters).toEqual({ t1: "inês" });
  expect(orient(schema, "Person", "KNOWS", "Person")).toBe("both");
  expect(searchStatement({ kind: "pattern", nodes: [{ label: "We`ird" }], rels: [] }, 10, schema).statement).toBe(
    "MATCH (n0:`We``ird`) RETURN n0 LIMIT 10",
  );
  expect(expandStatement(["a"], { type: "KNOWS", direction: "out", limit: 5 }).statement).toBe(
    "MATCH (n)-[r:`KNOWS`]->(m) WHERE elementId(n) IN $ids RETURN n, r, m LIMIT 5",
  );
});

test("maps database addresses to HTTP", () => {
  expect(httpBase("localhost:7474")).toBe("http://localhost:7474");
  expect(httpBase("neo4j+s://abc.databases.neo4j.io")).toBe("https://abc.databases.neo4j.io");
  expect(httpBase("bolt://db.internal:7687")).toBe("http://db.internal:7474");
  expect(httpBase("https://graph.example.com/browser/")).toBe("https://graph.example.com");
  expect(() => httpBase("ftp://x")).toThrow();
});

test("Bolt URIs go over Bolt on the desktops; http and bare addresses over HTTP", () => {
  for (const url of ["bolt://localhost:7687", "neo4j://db:7687", "bolt+s://x", "neo4j+s://abc.databases.neo4j.io", " NEO4J+SSC://x "]) {
    expect(isBoltAddress(url)).toBe(true);
  }
  for (const url of ["http://localhost:7474", "https://abc.databases.neo4j.io", "localhost:7687", "bolty://x"]) expect(isBoltAddress(url)).toBe(false);
});

test("the protocol switch moves an address between HTTP and Bolt, TLS kept", () => {
  expect(withProtocol("http://localhost:7474", "bolt")).toBe("bolt://localhost:7687");
  expect(withProtocol("localhost:7474", "bolt")).toBe("bolt://localhost:7687");
  expect(withProtocol("https://abc.databases.neo4j.io", "bolt")).toBe("neo4j+s://abc.databases.neo4j.io");
  expect(withProtocol("http://db:8080", "bolt")).toBe("bolt://db:8080");
  expect(withProtocol("bolt://db:7687", "http")).toBe("http://db:7474");
  expect(withProtocol("neo4j+s://abc.databases.neo4j.io", "http")).toBe("https://abc.databases.neo4j.io");
  expect(withProtocol("bolt://db:7687", "bolt")).toBe("bolt://db:7687");
  expect(withProtocol("", "bolt")).toBe("bolt://localhost:7687");
  expect(withProtocol("", "http")).toBe("http://localhost:7474");
});

test("Neo4j over Bolt matches nodes by their integer IDs, turned back from text", async () => {
  const { neighborhoodStatement, relationshipsAmongStatement } = await import("./cypher");
  expect(expandStatement(["0", "7"], { limit: 5 }, "neo4j-bolt").statement).toBe(
    "MATCH (n)-[r]-(m) WHERE id(n) IN [x IN $ids | toInteger(x)] RETURN n, r, m LIMIT 5",
  );
  expect(relationshipsAmongStatement(["0"], "neo4j-bolt").statement).toBe(
    "MATCH (a)-[r]->(b) WHERE id(a) IN [x IN $ids | toInteger(x)] AND id(b) IN [x IN $ids | toInteger(x)] RETURN r",
  );
  expect(neighborhoodStatement("3", "neo4j-bolt").statement).toContain("WHERE id(n) = toInteger($id) RETURN");
  // Words are matched as on Neo4j over HTTP.
  expect(searchStatement({ kind: "text", term: "Ada" }, 5, schema, "neo4j-bolt").statement).toBe(
    searchStatement({ kind: "text", term: "Ada" }, 5, schema, "neo4j").statement,
  );
});

test("decodes typed JSON, nodes inside paths and lists included", () => {
  expect(decodeTyped({ $type: "Integer", _value: "9007199254740993" })).toEqual({ type: "Integer", value: "9007199254740993" });
  expect(valueText(decodeTyped({ $type: "Date", _value: "2015-03-26" }))).toBe("2015-03-26");
  const node = (id: string, name: string) => ({
    $type: "Node",
    _value: { _element_id: id, _labels: ["Person"], _properties: { name: { $type: "String", _value: name } } },
  });
  const path = {
    $type: "Path",
    _value: [
      node("4:x:0", "Alice"),
      { $type: "Relationship", _value: { _element_id: "5:x:0", _start_node_element_id: "4:x:0", _end_node_element_id: "4:x:1", _type: "KNOWS", _properties: {} } },
      node("4:x:1", "Bob"),
    ],
  };
  const nodes = new Map();
  const rels = new Map();
  collectTyped({ $type: "List", _value: [path] }, nodes, rels);
  expect([...nodes.keys()]).toEqual(["4:x:0", "4:x:1"]);
  expect(rels.get("5:x:0").start).toBe("4:x:0");
  expect(nodeCaption(nodes.get("4:x:1"))).toBe("Bob");
});

test("the demo database runs Cypher with its own nodes and relationships, and only reads", async () => {
  const db = new DemoSource();
  expect(db.language).toBe("Cypher");
  const res = await db.search({ kind: "raw", statement: "MATCH (p:Person)-[r:WORKS_AT]->(c:Company) WHERE p.name = 'Inês Carvalho' RETURN p, r, c" }, 100);
  expect(res.nodes.map((n) => n.id).sort()).toEqual(["company:brightloom", "person:ines-carvalho"]);
  expect(res.rels.length).toBe(1);
  expect(res.rels[0].start).toBe("person:ines-carvalho");
  expect(res.table?.columns).toEqual(["p", "r", "c"]);
  // A relationship alone still comes with its ends' own ids.
  const only = await db.search({ kind: "raw", statement: "MATCH ()-[r:ACQUIRED]->() RETURN r" }, 100);
  expect(only.rels.length).toBe(2);
  expect(only.rels.every((r) => r.start.startsWith("company:"))).toBe(true);

  expect(cypherWrite("MATCH (n) RETURN n.created, 'SET'")).toBe(null);
  expect(cypherWrite("MATCH (n) // DELETE n\nRETURN n")).toBe(null);
  expect(cypherWrite("MATCH (n) DETACH DELETE n")).toBe("DETACH DELETE");
  // A comment's opening inside a string is text, and doesn't hide what follows it.
  expect(cypherWrite("MATCH (n) WHERE n.url <> 'http://x' SET n.name = 'y' RETURN n")).toBe("SET");
  expect(cypherWrite("MATCH (n) WHERE n.a <> '/*' DETACH DELETE n RETURN '*/'")).toBe("DETACH DELETE");
  expect(cypherWrite("MATCH (n) /* ' */ DELETE n // '")).toBe("DELETE");
  expect(cypherWrite("MATCH (n) RETURN n.set, n.`create`")).toBe(null);
  await expect(db.search({ kind: "raw", statement: "MERGE (n:Person {name: 'X'})" }, 10)).rejects.toThrow(/read-only, so MERGE/);
});

test("the demo database answers patterns, text and expansions", async () => {
  const db = new DemoSource();
  const s = await db.schema();
  expect(s.labels.map((l) => l.name)).toContain("Person");
  expect(s.patterns.some((p) => p.from === "Person" && p.type === "WORKS_AT" && p.to === "Company")).toBe(true);

  const works = await db.search(parsePhrase("Company WORKS_AT Person Inês", s)!, 100);
  expect(works.nodes.map((n) => valueText(n.properties.name)).sort()).toEqual(["Brightloom", "Inês Carvalho"]);
  expect(works.rels.map((r) => r.type)).toEqual(["WORKS_AT"]);

  const text = await db.search({ kind: "text", term: "sparrow" }, 100);
  expect(text.nodes.map((n) => valueText(n.properties.name))).toEqual(["Sparrow DB"]);

  const lattice = text.nodes[0].id;
  const out = await db.expand([lattice], { direction: "out", type: "DEPENDS_ON", limit: 10 });
  expect(out.nodes.map((n) => valueText(n.properties.name)).sort()).toEqual(["Lattice", "Sparrow DB"]);
  const hood = await db.neighborhood(lattice);
  expect(hood.find((e) => e.type === "WRITTEN_IN")?.direction).toBe("out");
  await expect(db.search({ kind: "raw", statement: "RETURN 1" }, 1)).rejects.toThrow();
});

// --- NebulaGraph ----------------------------------------------------------------------------------------

import {
  gatewayGraph,
  gatewayNode,
  ngqlAmong,
  ngqlExpand,
  ngqlNeighborhood,
  ngqlSearch,
  ngqlString,
  parseGateway,
  sessionCookie,
  splitHostPort,
  vidLiteral,
} from "./nebula";

const nebulaSchema: Schema = {
  labels: [{ name: "player" }, { name: "team" }],
  relTypes: [{ name: "serve" }, { name: "follow" }],
  patterns: [
    { from: "player", type: "serve", to: "team" },
    { from: "player", type: "follow", to: "player" },
  ],
};

test("builds nGQL that returns vertices and edges as columns", () => {
  expect(ngqlSearch(parsePhrase("team serve player Tim", nebulaSchema)!, 20, nebulaSchema)).toBe(
    'MATCH (n0:`team`)<-[r0:`serve`]-(n1:`player`) WHERE any(k IN keys(n1) WHERE toLower(toString(properties(n1)[k])) CONTAINS "tim") RETURN n0, r0, n1 LIMIT 20',
  );
  expect(ngqlSearch({ kind: "pattern", nodes: [{ label: "player" }], rels: [] }, 5, nebulaSchema)).toBe("MATCH (n0:`player`) RETURN n0 LIMIT 5");
  expect(ngqlExpand(["player100", 'x"y'], { type: "follow", direction: "out", limit: 9 }, "string")).toBe(
    'MATCH (n)-[r:`follow`]->(m) WHERE id(n) IN ["player100", "x\\"y"] RETURN n, r, m LIMIT 9',
  );
  expect(ngqlAmong(["1", "2"], "int")).toBe("MATCH (a)-[r]->(b) WHERE id(a) IN [1, 2] AND id(b) IN [1, 2] RETURN r");
  expect(ngqlNeighborhood("7", "int")).toContain("WHERE id(n) == 7 RETURN type(r) AS type, src(r) == id(n) AS outgoing");
  expect(() => vidLiteral("1 OR 1", "int")).toThrow();
  // a, a backslash, b, a quote, a line break → each escaped C-style inside double quotes
  expect(ngqlString('a\\b"\n')).toBe('"a\\\\b\\"\\n"');
  expect(parsePhrase("GO FROM 'player100' OVER follow", nebulaSchema, "nGQL")?.kind).toBe("raw");
});

test("a 64-bit vertex ID or property comes through the gateway's JSON exact", () => {
  const text = '{"code":0,"data":{"tables":[{"_verticesParsedList":[{"vid":-7391649757168799460,"tags":["t"],"properties":{"t":{"big":9007199254740993,"n":42,"f":-1.5e-3,"s":"id 9007199254740993 \\" 12345678901234567890"}}}],"_edgesParsedList":[{"srcID":-7391649757168799460,"dstID":9007199254740993,"edgeName":"e","rank":0,"properties":{}}]}]}}';
  const data = (parseGateway(text) as { data: Parameters<typeof gatewayGraph>[0] }).data;
  const g = gatewayGraph({ headers: [], tables: data.tables });
  expect(g.nodes[0].id).toBe("-7391649757168799460");
  expect(vidLiteral(g.nodes[0].id, "int")).toBe("-7391649757168799460");
  expect(g.nodes[0].properties.big).toEqual({ type: "Integer", value: "9007199254740993" });
  expect(g.nodes[0].properties.n).toEqual({ type: "Integer", value: "42" });
  expect(g.nodes[0].properties.f).toEqual({ type: "Float", value: -0.0015 });
  expect(valueText(g.nodes[0].properties.s)).toBe('id 9007199254740993 " 12345678901234567890');
  expect(g.rels[0]).toEqual({ id: "-7391649757168799460|e|0|9007199254740993", type: "e", start: "-7391649757168799460", end: "9007199254740993", properties: {} });
  expect(parseGateway('{"code":0,"data":[1,-2,3.25,true,null,"x"]}')).toEqual({ code: 0, data: [1, -2, 3.25, true, null, "x"] });
});

test("reads the gateway's vertices and edges", () => {
  const v = gatewayNode({ vid: "player100", tags: ["player", "coach"], properties: { player: { name: "Tim", age: 42 }, coach: { name: "T. D.", since: "NULL" } } });
  expect(v.labels).toEqual(["player", "coach"]);
  expect(valueText(v.properties["player.name"])).toBe("Tim");
  expect(valueText(v.properties["coach.name"])).toBe("T. D.");
  expect(v.properties.since).toEqual({ type: "Null" });
  expect(v.properties.age).toEqual({ type: "Integer", value: "42" });
  const g = gatewayGraph({
    headers: ["n", "r", "m"],
    tables: [
      {
        n: "(...)",
        _verticesParsedList: [{ vid: 1, tags: ["player"], properties: { player: { name: "A" } } }, { vid: 2, tags: ["team"], properties: { team: { name: "B" } } }],
        _edgesParsedList: [{ srcID: 1, dstID: 2, edgeName: "serve", rank: 0, properties: { start_year: 1997 } }],
      },
    ],
  });
  expect(g.nodes.map((n) => n.id)).toEqual(["1", "2"]);
  expect(g.rels[0]).toEqual({ id: "1|serve|0|2", type: "serve", start: "1", end: "2", properties: { start_year: { type: "Integer", value: "1997" } } });
});

test("reads the gateway's session cookie and graphd's address", () => {
  expect(sessionCookie("common-nsid=bec2e665; Path=/; HttpOnly, Secure=true; Path=/")).toBe("common-nsid=bec2e665");
  expect(sessionCookie(null)).toBe(null);
  expect(splitHostPort("graphd:9669")).toEqual(["graphd", 9669]);
  expect(splitHostPort("10.0.0.5")).toEqual(["10.0.0.5", 9669]);
});

// --- HawDB ----------------------------------------------------------------------------------------------

import { decodeHawDb, filterRows, hawCreateRels, hawExpand, hawName, hawSearch } from "./hawdb";
import type { NativeResult } from "./encoded";
import { collectGraph as tigerCollect, interpretText, readSchema, resultTable, splitVertexId, tigerBase, tigerName, tigerPattern, toRel } from "./tigergraph";
import { PuppyGraphSource, PUPPY_TEXT_SCAN, puppyAmong, puppyExpand, puppyNeighborhood, puppySearch, schemaPatterns } from "./puppygraph";

test("PuppyGraph hydrates Bolt references and uses graph IDs with name-ordered columns", async () => {
  const str = (value: string) => ({ type: "String", value });
  const node = (id: string, graphId: string) => ({ type: "Node", id, labels: ["person"], properties: { _id: str(graphId) } });
  const edge = { type: "Relationship", id: "11", start: "5", end: "6", relType: "knows", properties: { _id: str("knows[e1]") } };
  const result = (columns: string[], rows: unknown[][]) => JSON.stringify({ columns, rows });
  const source = await PuppyGraphSource.connect({ url: "localhost", user: "puppygraph", password: "test" }, {
    connect: async () => {},
    close() {},
    dispose() {},
    async query(statement, parameters) {
      if (statement.includes("properties(item)") && statement.startsWith("MATCH (item)")) {
        expect(JSON.parse(parameters).ids).toEqual(["person[v1]", "person[v2]"]);
        return result(["element", "props"], [
          [str("person[v1]"), { type: "Map", value: { name: str("Ada") } }],
          [str("person[v2]"), { type: "Map", value: { name: str("Grace") } }],
        ]);
      }
      if (statement.includes("properties(item)")) return result(["element", "props"], [[str("knows[e1]"), { type: "Map", value: {} }]]);
      if (statement.includes("AS count")) {
        expect(JSON.parse(parameters).id).toBe("person[v1]");
        return result(["count", "type"], statement.startsWith("MATCH (n)-[") ? [[{ type: "Integer", value: "1" }, str("knows")]] : []);
      }
      return result(["n0", "n1", "r0"], [[node("5", "person[v1]"), node("6", "person[v2]"), edge]]);
    },
  });
  try {
    const found = await source.search({ kind: "pattern", nodes: [{ label: "person", text: "ada" }, { label: "person" }], rels: [{ type: "knows", direction: "out" }] }, 5);
    expect(found.nodes.map((n) => [n.id, n.properties.name])).toEqual([["person[v1]", str("Ada")], ["person[v2]", str("Grace")]]);
    expect(found.rels.map((r) => [r.id, r.start, r.end])).toEqual([["knows[e1]", "person[v1]", "person[v2]"]]);
    expect(await source.neighborhood("person[v1]")).toEqual([{ type: "knows", direction: "out", count: 1 }]);
  } finally {
    source.close();
  }
});

test("builds HawDB's Cypher subset: columns for paths, plain names, text filtered by Petal", () => {
  const st = hawSearch(parsePhrase("Company WORKS_AT Person Inês", schema)!, 50, schema);
  expect(st.statement).toBe("MATCH (n0:Company)<-[r0:WORKS_AT]-(n1:Person) RETURN n0, r0, n1 LIMIT 20000");
  expect(st.text).toEqual([undefined, "Inês"]);
  expect(hawSearch({ kind: "pattern", nodes: [{ label: "Person" }], rels: [] }, 7, schema).statement).toBe("MATCH (n0:Person) RETURN n0 LIMIT 7");
  expect(hawExpand(["3", "x", "4"], { type: "KNOWS", direction: "in", limit: 5 })).toEqual({
    statement: "MATCH (n)<-[r:KNOWS]-(m) WHERE id(n) IN $ids RETURN n, r, m LIMIT 5",
    parameters: { ids: [3, 4] },
  });
  expect(() => hawName("We ird")).toThrow();
  expect(hawCreateRels("SPONSORS", "Company", "Project", ["since"])).toBe(
    "UNWIND $rows AS row MATCH (a:Company) WHERE a.key = row.from MATCH (b:Project) WHERE b.key = row.to CREATE (a)-[r:SPONSORS {since: row.p_since}]->(b)",
  );
});

test("reads HawDB rows and filters them by text", () => {
  const node = (id: string, name: string) => ({ type: "Node", id, labels: ["Person"], properties: { name: { type: "String", value: name } } });
  const res = decodeHawDb(
    JSON.stringify({
      columns: ["n0", "r0", "n1"],
      rows: [
        [node("1", "Acme"), { type: "Relationship", id: "9", start: "2", end: "1", relType: "WORKS_AT", properties: {} }, node("2", "Inês")],
        [node("1", "Acme"), { type: "Relationship", id: "8", start: "3", end: "1", relType: "WORKS_AT", properties: {} }, node("3", "Bo")],
      ],
    }),
  );
  expect(res.nodes.map((n) => n.id)).toEqual(["1", "2", "3"]);
  expect(res.rows[0][0]).toEqual({ type: "Text", kind: "Node", value: "(:Person)" });
  const kept = filterRows(res.cells, res.columns, [undefined, "inê"], 10);
  expect(kept.length).toBe(1);
});

// --- Memgraph ---------------------------------------------------------------------------------------------

import { boltUri } from "./memgraph";

test("maps Memgraph addresses to Bolt URIs and uses its dialect", () => {
  expect(boltUri("localhost")).toBe("bolt://localhost:7687");
  expect(boltUri("db.example.com:7688")).toBe("bolt://db.example.com:7688");
  expect(boltUri("neo4j+s://abc.memgraph.cloud")).toBe("bolt+s://abc.memgraph.cloud:7687");
  expect(() => boltUri("http://x")).toThrow();
  expect(searchStatement({ kind: "text", term: "Ada" }, 5, schema, "memgraph").statement).toBe(
    "MATCH (n) WHERE any(x IN values(n) WHERE toLower(toStringOrNull(x)) CONTAINS $term) RETURN n LIMIT 5",
  );
});

// --- Gremlin ----------------------------------------------------------------------------------------------

import {
  collectGraph,
  decodeGraphSON,
  gremlinAmong,
  gremlinEndpoint,
  gremlinExpand,
  gremlinSearch,
  gremlinString,
  idLiteral,
  looksLikeGremlin,
  newCollected,
} from "./gremlin";

const T = (v: string) => ({ "@type": "g:T", "@value": v });
const D = (v: string) => ({ "@type": "g:Direction", "@value": v });
const long = (n: number) => ({ "@type": "g:Int64", "@value": n });
const gmap = (...kv: unknown[]) => ({ "@type": "g:Map", "@value": kv });

test("builds Gremlin traversals that end in elementMap and keep ID types", () => {
  expect(gremlinSearch(parsePhrase("Person WORKS_AT Company", schema)!, 20, schema).script).toBe(
    "g.V().hasLabel('Person').as('n0').outE('WORKS_AT').as('r0').inV().hasLabel('Company').as('n1').limit(20).select('n0', 'r0', 'n1').by(elementMap())",
  );
  const text = gremlinSearch(parsePhrase("Person Inês", schema)!, 20, schema);
  expect(text.script).toBe("g.V().hasLabel('Person').limit(5000).elementMap()");
  expect(text.text).toEqual(["Inês"]);
  const literals = new Map([["4", "4L"], ["a'b", "'a\\'b'"]]);
  expect(gremlinExpand(["4"], { type: "KNOWS", direction: "in", limit: 9 }, literals)).toBe(
    "g.V(4L).as('n').inE('KNOWS').as('r').outV().as('m').limit(9).select('n', 'r', 'm').by(elementMap())",
  );
  expect(gremlinAmong(["4", "a'b"], literals)).toBe("g.V(4L, 'a\\'b').outE().where(inV().hasId(within(4L, 'a\\'b'))).elementMap()");
  // A quote and a backslash are both escaped: it's \ ok → 'it\'s \\ ok'.
  expect(gremlinString("it's \\ ok")).toBe("'it\\'s \\\\ ok'");
  expect(idLiteral(decodeGraphSON({ "@type": "g:UUID", "@value": "6f1e" }))).toBe("UUID.fromString('6f1e')");
  expect(looksLikeGremlin("g.V().limit(3)")).toBe(true);
  expect(looksLikeGremlin("Person KNOWS")).toBe(false);
  expect(parsePhrase("g.V().has('name', 'x')", schema, "Gremlin")?.kind).toBe("raw");
  expect(gremlinEndpoint("localhost")).toBe("ws://localhost:8182/gremlin");
  expect(gremlinEndpoint("https://db.cluster.neptune.amazonaws.com:8182")).toBe("https://db.cluster.neptune.amazonaws.com:8182/gremlin");
  expect(() => gremlinEndpoint("bolt://x")).toThrow();
});

test("reads GraphSON 3: elementMap vertices and edges, references, typed values", () => {
  const vertex = gmap(T("id"), long(1), T("label"), "Person", "name", "Ada", "age", { "@type": "g:Int32", "@value": 36 });
  const edge = gmap(T("id"), long(9), T("label"), "KNOWS", D("OUT"), gmap(T("id"), long(1), T("label"), "Person"), D("IN"), gmap(T("id"), long(2), T("label"), "Person"), "since", long(2019));
  const out = newCollected();
  collectGraph(decodeGraphSON({ "@type": "g:List", "@value": [gmap("n", vertex, "r", edge)] }), out);
  expect(out.nodes.get("1")).toEqual({ id: "1", labels: ["Person"], properties: { name: { type: "String", value: "Ada" }, age: { type: "Integer", value: "36" } } });
  expect(out.rels.get("9")).toEqual({ id: "9", type: "KNOWS", start: "1", end: "2", properties: { since: { type: "Integer", value: "2019" } } });
  expect([...out.vertexRefs.keys()]).toEqual(["2"]);
  expect(out.literals.get("2")).toBe("2L");

  const refs = newCollected();
  collectGraph(decodeGraphSON({ "@type": "g:Edge", "@value": { id: "e1", label: "KNOWS", outV: "a", inV: "b", outVLabel: "Person", inVLabel: "Person" } }), refs);
  expect(refs.rels.get("e1")?.start).toBe("a");
  expect([...refs.vertexRefs.keys()].sort()).toEqual(["a", "b"]);
});

// --- Amazon Neptune ---------------------------------------------------------------------------------------

import { IriNames } from "./iriNames";
import { analyticsOf, fromNeptune, joinSecret, neptuneBase, regionOf, shortenNames, signV4, splitSecret } from "./neptune";
import { neighborhoodStatement, relationshipsAmongStatement } from "./cypher";

test("signs requests as AWS's Signature Version 4 test suite has them", () => {
  const creds = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
  const now = new Date(Date.UTC(2015, 7, 30, 12, 36, 0));
  const sign = (method: string) => signV4({ method, url: "https://example.amazonaws.com/", headers: {}, body: "" }, creds, "us-east-1", "service", now);
  // get-vanilla and post-vanilla
  expect(sign("GET").Authorization).toBe(
    "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
  );
  expect(sign("POST").Authorization).toBe(
    "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b",
  );
  const temp = signV4({ method: "POST", url: "https://db.cluster-x.eu-west-1.neptune.amazonaws.com:8182/openCypher", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "query=RETURN%201" }, { ...creds, sessionToken: "tok" }, "eu-west-1", "neptune-db", now);
  expect(temp["X-Amz-Security-Token"]).toBe("tok");
  expect(temp["X-Amz-Date"]).toBe("20150830T123600Z");
  expect(temp.Authorization).toContain("/eu-west-1/neptune-db/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token, Signature=");
});

test("maps Neptune endpoints, Regions and credentials", () => {
  expect(neptuneBase("my-db.cluster-abc.us-east-1.neptune.amazonaws.com")).toBe("https://my-db.cluster-abc.us-east-1.neptune.amazonaws.com:8182");
  expect(neptuneBase("https://host:8183/openCypher")).toBe("https://host:8183");
  expect(() => neptuneBase("bolt://host")).toThrow();
  expect(regionOf("https://my-db.cluster-abc.ap-southeast-2.neptune.amazonaws.com:8182")).toBe("ap-southeast-2");
  expect(regionOf("https://my-db.cluster-abc.cn-north-1.neptune.amazonaws.com.cn:8182")).toBe("cn-north-1");
  expect(regionOf("https://localhost:8182")).toBe(null);
  expect(splitSecret(joinSecret("secret", "token"))).toEqual({ secret: "secret", sessionToken: "token" });
  expect(splitSecret(joinSecret("secret", ""))).toEqual({ secret: "secret", sessionToken: "" });
});

test("tells Neptune Analytics endpoints from Neptune Database's", () => {
  const host = "g-abc1234567.us-east-1.neptune-graph.amazonaws.com";
  expect(neptuneBase(host)).toBe(`https://${host}`);
  expect(neptuneBase(`https://${host}:443/queries`)).toBe(`https://${host}`);
  expect(() => neptuneBase(`http://${host}`)).toThrow();
  expect(analyticsOf(`https://${host}`)).toEqual({ graphId: "g-abc1234567", region: "us-east-1" });
  expect(analyticsOf("https://my-db.cluster-abc.us-east-1.neptune.amazonaws.com:8182")).toBe(null);
  expect(analyticsOf(`https://${host}.evil.com`)).toBe(null);
});

test("shortens IRIs to prefixed names, and writes them in full in a query", () => {
  const names = new IriNames();
  const concept = "http://www.w3.org/2004/02/skos/core#Concept";
  expect(names.short(concept)).toBe("skos:Concept");
  expect(names.full("skos:Concept")).toBe(concept);
  expect(names.short("https://example.com/x#Y")).toBe("https://example.com/x#Y");
  // A local part that isn't a plain name wouldn't read back.
  expect(names.short("https://schema.org/a/b")).toBe("https://schema.org/a/b");
  // Only backticked names change, not strings, comments or plain labels.
  expect(names.expand("MATCH (n:`skos:Concept`:Person {a: '`skos:Concept`'}) // `skos:Concept`\nRETURN n.`ex:x`")).toBe(
    `MATCH (n:\`${concept}\`:Person {a: '\`skos:Concept\`'}) // \`skos:Concept\`\nRETURN n.\`ex:x\``,
  );
  // A graph that has a label literally called `skos:Concept` keeps the two apart.
  names.note(["skos:Concept"]);
  expect(names.short(concept)).toBe(concept);
  expect(names.full("skos:Concept")).toBe("skos:Concept");
});

test("shortens the names in Neptune Analytics' results, and captions nodes with them", () => {
  const node = { "~id": "a", "~entityType": "node", "~labels": ["http://aws.amazon.com/neptune/memory/vocab#Project"], "~properties": { "http://purl.org/dc/terms/created": "2026", "http://www.w3.org/2000/01/rdf-schema#label": "payments" } };
  const res = fromNeptune(shortenNames({ results: [{ n: [node], "n.`http://purl.org/dc/terms/created`": "2026" }] }, new IriNames()));
  expect(res.fields).toEqual(["n", "n.`dcterms:created`"]);
  expect(res.nodes[0].labels).toEqual(["memory:Project"]);
  expect(Object.keys(res.nodes[0].properties)).toEqual(["dcterms:created", "rdfs:label"]);
  expect(nodeCaption(res.nodes[0])).toBe("payments");
});

test("writes Neptune's openCypher: id() for IDs, toString() in text filters", () => {
  expect(searchStatement({ kind: "text", term: "Ada" }, 5, schema, "neptune").statement).toBe(
    "MATCH (n) WHERE any(k IN keys(n) WHERE toLower(toString(properties(n)[k])) CONTAINS $term) RETURN n LIMIT 5",
  );
  expect(expandStatement(["a"], { type: "KNOWS", direction: "out", limit: 3 }, "neptune").statement).toBe(
    "MATCH (n)-[r:`KNOWS`]->(m) WHERE id(n) IN $ids RETURN n, r, m LIMIT 3",
  );
  expect(relationshipsAmongStatement(["a"], "neptune").statement).toBe("MATCH (a)-[r]->(b) WHERE id(a) IN $ids AND id(b) IN $ids RETURN r");
  expect(neighborhoodStatement("a", "neptune").statement).toContain("WHERE id(n) = $id");
  expect(expandStatement(["a"], { limit: 3 }).statement).toContain("elementId(n)");
});

test("reads Neptune's openCypher results: nodes, relationships and paths anywhere in a row", () => {
  const ada = { "~id": "1", "~entityType": "node", "~labels": ["Person"], "~properties": { name: "Ada", born: 1815 } };
  const acme = { "~id": "2", "~entityType": "node", "~labels": ["Company"], "~properties": {} };
  const works = { "~id": "e1", "~entityType": "relationship", "~start": "1", "~end": "2", "~type": "WORKS_AT", "~properties": { since: 1.5 } };
  const res = fromNeptune({ results: [{ p: [ada, works, acme], names: ["a", "b"], n: null }] });
  expect(res.fields).toEqual(["p", "names", "n"]);
  expect(res.rows[0][0]).toEqual({ type: "Text", kind: "Path", value: "path of 1" });
  expect(res.rows[0][1]).toEqual({ type: "List", value: [{ type: "String", value: "a" }, { type: "String", value: "b" }] });
  expect(res.nodes.map((n) => n.id)).toEqual(["1", "2"]);
  expect(res.nodes[0].properties.born).toEqual({ type: "Integer", value: "1815" });
  expect(res.rels).toEqual([{ id: "e1", type: "WORKS_AT", start: "1", end: "2", properties: { since: { type: "Float", value: 1.5 } } }]);
  expect(fromNeptune({ results: [{ n: ada }] }).rows[0][0]).toEqual({ type: "Text", kind: "Node", value: "(:Person)" });
  expect(fromNeptune({ results: [] })).toEqual({ fields: [], rows: [], nodes: [], rels: [] });
});

// ---------------------------------------------------------------------------------------------------------
// Expanding with filters: a neighbor's label and words one of its properties contains

test("expand filters by the neighbor's label and words, in every dialect", () => {
  const st = expandStatement(["a"], { type: "KNOWS", direction: "out", label: "Person", text: "Inês", limit: 5 });
  expect(st.statement).toBe(
    "MATCH (n)-[r:`KNOWS`]->(m:`Person`) WHERE elementId(n) IN $ids AND any(k IN keys(m) WHERE toLower(toStringOrNull(m[k])) CONTAINS $text) RETURN n, r, m LIMIT 5",
  );
  expect(st.parameters).toEqual({ ids: ["a"], text: "inês" });
  expect(expandStatement(["a"], { label: "Company", limit: 3 }, "neptune").statement).toBe(
    "MATCH (n)-[r]-(m:`Company`) WHERE id(n) IN $ids RETURN n, r, m LIMIT 3",
  );
  expect(expandStatement(["a"], { text: "x", limit: 3 }, "memgraph").statement).toContain("any(x IN values(m) WHERE toLower(toStringOrNull(x)) CONTAINS $text)");
  // Without filters the statements stay as they were.
  expect(expandStatement(["a"], { limit: 3 }).parameters).toEqual({ ids: ["a"] });

  expect(ngqlExpand(["p1"], { label: "team", text: 'Wa"rriors', limit: 9 }, "string")).toBe(
    'MATCH (n)-[r]-(m:`team`) WHERE id(n) IN ["p1"] AND any(k IN keys(m) WHERE toLower(toString(properties(m)[k])) CONTAINS "wa\\"rriors") RETURN n, r, m LIMIT 9',
  );

  const literals = new Map([["4", "4L"]]);
  expect(gremlinExpand(["4"], { direction: "out", label: "Company", limit: 9 }, literals)).toBe(
    "g.V(4L).as('n').outE().as('r').inV().hasLabel('Company').as('m').limit(9).select('n', 'r', 'm').by(elementMap())",
  );
  // Words are checked by Petal, so the traversal reads candidates.
  expect(gremlinExpand(["4"], { text: "acme", limit: 9 }, literals)).toContain(".limit(5000)");

  expect(hawExpand(["3"], { label: "Company", limit: 5 }).statement).toBe("MATCH (n)-[r]-(m:Company) WHERE id(n) IN $ids RETURN n, r, m LIMIT 5");
  const haw = hawExpand(["3"], { type: "WORKS_AT", direction: "out", text: "Acme", limit: 5 });
  expect(haw.statement).toBe("MATCH (n0)-[r0:WORKS_AT]->(n1) WHERE id(n0) IN $ids RETURN n0, r0, n1 LIMIT 20000");
  expect(haw.text).toEqual([undefined, "Acme"]);
  expect(() => hawExpand(["3"], { label: "We ird", limit: 5 })).toThrow();
});

test("the demo database expands by the neighbor's label and words", async () => {
  const db = new DemoSource();
  const [sparrow] = (await db.search({ kind: "text", term: "Sparrow DB" }, 1)).nodes;
  const others = (r: { nodes: { id: string; labels: string[]; properties: Record<string, unknown> }[] }) => r.nodes.filter((n) => n.id !== sparrow.id);

  const all = others(await db.expand([sparrow.id], { limit: 100 }));
  const people = others(await db.expand([sparrow.id], { label: "Person", limit: 100 }));
  expect(people.length > 0).toBe(true);
  expect(people.length < all.length).toBe(true);
  expect(people.every((n) => n.labels.includes("Person"))).toBe(true);

  const kaisa = others(await db.expand([sparrow.id], { text: "kaisa", limit: 100 }));
  expect(kaisa.map((n) => nodeCaption(n as never))).toEqual(["Kaisa Tamm"]);
  expect((await db.expand([sparrow.id], { label: "Person", text: "no such words", limit: 100 })).rows).toBe(0);
  expect(others(await db.expand([sparrow.id], { label: "Person", limit: 1 })).length).toBe(1);
});

test("PuppyGraph's statements keep to its openCypher: elementId(), no startNode(), text checked by Petal", () => {
  const st = puppySearch(parsePhrase("Company WORKS_AT Person Inês", schema)!, 50, schema);
  expect(st.statement).toBe(`MATCH (n0:\`Company\`)<-[r0:\`WORKS_AT\`]-(n1:\`Person\`) RETURN n0, r0, n1 LIMIT ${PUPPY_TEXT_SCAN}`);
  expect(st.text).toEqual([undefined, "Inês"]);
  expect(puppySearch({ kind: "pattern", nodes: [{ label: "Person" }], rels: [] }, 7, schema)).toEqual({
    statement: "MATCH (n0:`Person`) RETURN n0 LIMIT 7",
    parameters: {},
    text: undefined,
  });
  expect(puppySearch({ kind: "text", term: "ada" }, 7, schema).text).toEqual(["ada"]);

  expect(puppyExpand(["person[v1]"], { type: "KNOWS", direction: "out", limit: 10 })).toEqual({
    statement: "MATCH (n0)-[r0:`KNOWS`]->(n1) WHERE elementId(n0) IN $ids RETURN n0, r0, n1 LIMIT 10",
    parameters: { ids: ["person[v1]"] },
  });
  const filtered = puppyExpand(["person[v1]"], { label: "Company", text: "acme", limit: 10 });
  expect(filtered.statement).toBe(`MATCH (n0)-[r0]-(n1:\`Company\`) WHERE elementId(n0) IN $ids RETURN n0, r0, n1 LIMIT ${PUPPY_TEXT_SCAN}`);
  expect(filtered.text).toEqual([undefined, "acme"]);

  expect(puppyAmong(["a[1]", "b[2]"]).statement).toBe("MATCH (a)-[r]->(b) WHERE elementId(a) IN $ids AND elementId(b) IN $ids RETURN r");
  const hood = puppyNeighborhood("person[v1]", "in");
  expect(hood.statement).toBe("MATCH (n)<-[r]-() WHERE elementId(n) = $id RETURN type(r) AS type, count(*) AS count");
  expect(hood.statement).not.toMatch(/startNode/);

  // db.schema.visualization(): a node per label, relationships between them.
  const viz: NativeResult = {
    columns: ["nodes", "relationships"],
    rows: [],
    cells: [],
    nodes: [
      { id: "-1", labels: ["person"], properties: {} },
      { id: "-2", labels: [], properties: { name: { type: "String", value: "software" } } },
    ],
    rels: [
      { id: "-3", type: "created", start: "-1", end: "-2", properties: {} },
      { id: "-4", type: "knows", start: "-1", end: "-1", properties: {} },
      { id: "-5", type: "knows", start: "-1", end: "-1", properties: {} },
    ],
  };
  expect(schemaPatterns(viz)).toEqual([
    { from: "person", type: "created", to: "software" },
    { from: "person", type: "knows", to: "person" },
  ]);
  expect(boltUri("puppy.example.com", "PuppyGraph")).toBe("bolt://puppy.example.com:7687");
  expect(() => boltUri("http://puppy:8081", "PuppyGraph")).toThrow(/PuppyGraph over Bolt/);
});

test("TigerGraph: addresses, its schema with reverse edges, vertex IDs per type, and openCypher patterns", () => {
  expect(tigerBase("localhost")).toBe("http://localhost:14240");
  expect(tigerBase("https://abc.i.tgcloud.io/")).toBe("https://abc.i.tgcloud.io");
  expect(tigerBase("abc.i.tgcloud.io")).toBe("https://abc.i.tgcloud.io");
  expect(() => tigerBase("bolt://x")).toThrow(/http/);
  expect(splitVertexId("Person:a:b")).toEqual({ type: "Person", id: "a:b" });

  const read = readSchema({
    VertexTypes: [
      { Name: "Person", Attributes: [{ AttributeName: "name", AttributeType: { Name: "STRING" } }, { AttributeName: "age", AttributeType: { Name: "INT" } }] },
      { Name: "Company", Attributes: [{ AttributeName: "name", AttributeType: { Name: "STRING" } }] },
    ],
    EdgeTypes: [
      { Name: "WORKS_AT", FromVertexTypeName: "Person", ToVertexTypeName: "Company", IsDirected: true, Config: { REVERSE_EDGE: "WORKS_AT_REV" } },
      { Name: "WORKS_AT_REV", FromVertexTypeName: "Company", ToVertexTypeName: "Person", IsDirected: true, Config: {} },
      { Name: "KNOWS", FromVertexTypeName: "Person", ToVertexTypeName: "Person", IsDirected: false, Config: {} },
    ],
  });
  expect(read.schema.relTypes.map((t) => t.name)).toEqual(["WORKS_AT", "KNOWS"]);
  expect(read.schema.patterns).toEqual([
    { from: "Person", type: "WORKS_AT", to: "Company" },
    { from: "Person", type: "KNOWS", to: "Person" },
  ]);
  expect(read.textAttributes.get("Person")).toEqual(["name"]);

  // A reverse edge is the edge it reverses; an undirected edge is the same from either end.
  const rev = toRel({ e_type: "WORKS_AT_REV", from_type: "Company", from_id: "c1", to_type: "Person", to_id: "p1", directed: true }, read.edgeTypes);
  expect([rev.type, rev.start, rev.end]).toEqual(["WORKS_AT", "Person:p1", "Company:c1"]);
  const k1 = toRel({ e_type: "KNOWS", from_type: "Person", from_id: "p2", to_type: "Person", to_id: "p1", directed: false }, read.edgeTypes);
  const k2 = toRel({ e_type: "KNOWS", from_type: "Person", from_id: "p1", to_type: "Person", to_id: "p2", directed: false }, read.edgeTypes);
  expect(k1.id).toBe(k2.id);

  const results = [{ n0: { v_id: "p1", v_type: "Person", attributes: { name: "Ada" } }, r0: { e_type: "WORKS_AT", from_type: "Person", from_id: "p1", to_type: "Company", to_id: "c1", directed: true, attributes: {} }, n1: { v_id: "c1", v_type: "Company", attributes: { name: "Acme" } } }];
  const g = tigerCollect(results, read.edgeTypes);
  expect(g.nodes.map((n) => n.id)).toEqual(["Person:p1", "Company:c1"]);
  expect(g.rels.map((r) => r.id)).toEqual(["WORKS_AT:Person:p1>Company:c1"]);
  expect(resultTable(results).columns).toEqual(["n0", "r0", "n1"]);
  // PRINT's shape: one object holding the rows.
  expect(resultTable([{ result: [{ name: "Ada", n: 1 }, { name: "Bob", n: 2 }] }]).rows.length).toBe(2);

  const spec = parsePhrase("Person Ada WORKS_AT Company", read.schema)!;
  expect(spec.kind).toBe("pattern");
  expect(tigerPattern(spec as Extract<typeof spec, { kind: "pattern" }>, 25, read)).toBe(
    'MATCH (n0:Person)-[r0:WORKS_AT]->(n1:Company) WHERE (toLower(n0.name) CONTAINS "ada") RETURN n0, r0, n1 LIMIT 25',
  );
  expect(tigerPattern({ kind: "pattern", nodes: [{ label: "Person" }, { label: "Person" }], rels: [{ type: "KNOWS" }] }, 5, read)).toBe(
    "MATCH (n0:Person)-[r0:KNOWS]-(n1:Person) RETURN n0, r0, n1 LIMIT 5",
  );
  expect(() => tigerPattern({ kind: "pattern", nodes: [{ text: "ada" }, { label: "Company" }], rels: [{}] }, 5, read)).toThrow(/need a category/);
  expect(() => tigerName("a b")).toThrow();
  expect(interpretText("MATCH (n) RETURN n LIMIT 3;", "social")).toBe("INTERPRET OPENCYPHER QUERY () FOR GRAPH social {\nMATCH (n) RETURN n LIMIT 3\n}");
  expect(interpretText("INTERPRET QUERY () { PRINT 1; }", "social")).toBe("INTERPRET QUERY () { PRINT 1; }");
});

// --- ArcadeDB ---------------------------------------------------------------------------------------------

import { arcadeBase, arcadeTypes, decodeArcade } from "./arcadedb";

test("maps ArcadeDB addresses to its HTTP API", () => {
  expect(arcadeBase(" db.example.com ")).toBe("http://db.example.com:2480");
  expect(arcadeBase("localhost:2481/")).toBe("http://localhost:2481");
  expect(arcadeBase("https://db.example.com/studio")).toBe("https://db.example.com");
  expect(() => arcadeBase("bolt://localhost")).toThrow("over HTTP");
});

test("reads ArcadeDB's records, paths and rows that are a record themselves", () => {
  const ada = { "@rid": "#1:0", "@type": "Admin~Person", "@cat": "v", name: "Ada", tags: ["x"] };
  const acme = { "@rid": "#4:0", "@type": "Company", "@cat": "v", name: "Acme" };
  const works = { "@rid": "#7:0", "@type": "WORKS_AT", "@cat": "e", "@out": "#1:0", "@in": "#4:0", since: 2020 };
  const path = decodeArcade([{ p: { _type: "path", nodes: [ada, acme], relationships: [works], length: 1 }, n: null }, { n: 1 }]);
  expect(path.columns).toEqual(["p", "n"]);
  expect(path.nodes.map((n) => n.labels)).toEqual([["Admin", "Person"], ["Company"]]);
  expect(path.nodes[0].properties).toEqual({ name: { type: "String", value: "Ada" }, tags: { type: "List", value: [{ type: "String", value: "x" }] } });
  expect(path.rels).toEqual([{ id: "#7:0", type: "WORKS_AT", start: "#1:0", end: "#4:0", properties: { since: { type: "Integer", value: "2020" } } }]);
  expect(path.rows[1]).toEqual([{ type: "Null" }, { type: "Integer", value: "1" }]);
  const alone = decodeArcade([acme, works]);
  expect(alone.columns).toEqual(["result"]);
  expect([alone.nodes.length, alone.rels.length]).toEqual([1, 1]);
});

test("counts an ArcadeDB type with the types that extend it", () => {
  const type = (name: string, records: number, parentTypes: string[] = [], kind = "vertex") => ({ name, type: kind, records, parentTypes });
  expect(arcadeTypes([type("Admin", 0), type("Admin~Person", 1, ["Admin", "Person"]), type("Person", 2), type("KNOWS", 3, [], "edge"), type("Log", 9, [], "document")])).toEqual({
    labels: [{ name: "Person", count: 3 }, { name: "Admin", count: 1 }],
    relTypes: [{ name: "KNOWS", count: 3 }],
  });
});

// --- FalkorDB ---------------------------------------------------------------------------------------------

import { decodeCompact, falkorAddress, withParameters } from "./falkordb";

test("reads FalkorDB addresses", () => {
  expect(falkorAddress("localhost")).toEqual({ host: "localhost", port: 6379, tls: false });
  expect(falkorAddress("rediss://db.example.com:7000/")).toEqual({ host: "db.example.com", port: 7000, tls: true });
  expect(falkorAddress("falkor://[::1]:6380")).toEqual({ host: "[::1]", port: 6380, tls: false });
  expect(() => falkorAddress("http://localhost:3000")).toThrow("Redis protocol");
  expect(() => falkorAddress("falkor://ada:secret@localhost")).toThrow("their own fields");
});

test("sends FalkorDB its parameters as literals and its IDs as id()", () => {
  const st = searchStatement({ kind: "text", term: `a"b\\` }, 5, schema, "falkordb");
  expect(withParameters(st)).toBe(
    'CYPHER term="a\\"b\\\\" MATCH (n) WHERE any(k IN keys(n) WHERE toLower(toStringOrNull(n[k])) CONTAINS $term) RETURN n LIMIT 5',
  );
  expect(expandStatement(["1"], { limit: 3 }, "falkordb").statement).toContain("WHERE id(n) IN $ids");
  expect(withParameters({ statement: "RETURN 1", parameters: { ids: [1, 2] } })).toBe("CYPHER ids=[1, 2] RETURN 1");
});

test("decodes FalkorDB's compact replies", () => {
  const names = { labels: ["Person"], types: ["KNOWS"], keys: ["name", "age"] };
  const node = (id: number) => [8, [id, [0], [[0, 2, "Ada"], [1, 3, "9223372036854775807"]]]];
  const rel = [7, [5, 0, 1, 2, []]];
  const header = ["p", "ok", "m", "d", "at", "t", "u", "x", "where"].map((c) => [1, c]);
  const row = [[9, [[6, [node(1), node(2)]], [6, [rel]]]], [4, "true"], [10, ["a", [5, "1.5"]]], [14, -4861728000], [13, 1797987723], [15, 3723], [16, 93600], [1, null], [11, ["1.5", "2"]]];
  const res = decodeCompact([header, [row], []], names);
  expect(res.nodes.map((n) => n.id)).toEqual(["1", "2"]);
  expect(res.nodes[0].properties.age).toEqual({ type: "Integer", value: "9223372036854775807" });
  expect(res.rels).toEqual([{ id: "5", type: "KNOWS", start: "1", end: "2", properties: {} }]);
  expect(res.rows[0].slice(1)).toEqual([
    { type: "Boolean", value: true },
    { type: "Map", value: { a: { type: "Float", value: 1.5 } } },
    { type: "Text", kind: "Date", value: "1815-12-10" },
    { type: "Text", kind: "LocalDateTime", value: "2026-12-23T01:02:03" },
    { type: "Text", kind: "LocalTime", value: "01:02:03" },
    { type: "Text", kind: "Duration", value: "P1DT2H" },
    { type: "Null" },
    { type: "Text", kind: "Point", value: "POINT(2 1.5)" },
  ]);
  expect(decodeCompact([["Nodes created: 1"]], names).columns).toEqual([]);
  expect(() => decodeCompact([[[1, "n"]], [[[8, [1, [3], []]]]], []], names)).toThrow();
});
