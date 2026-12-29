# Petal

**Explore your graph, one connection at a time.**

Petal is a graph database IDE for **Neo4j**, **Memgraph**, **PuppyGraph**, **TigerGraph**, **Amazon Neptune**,
**NebulaGraph**, **ArcadeDB**, **FalkorDB**, Gremlin servers, **HawDB**, and **SPARQL** endpoints. It is a [Native Shell (NSH)](https://nsh.dev) app written in TSX, with
a small Rust crate, and it draws the graph with [nsh-graph](https://github.com/NativeShellCloud/nsh-graph). It runs as a native app on
Windows, macOS and Linux, and on the web (without HawDB, Memgraph, PuppyGraph and FalkorDB, which need the desktop apps). On the desktops HawDB is a separate program that Petal downloads the first
time you use it, so it isn't part of the app's download.

You search with phrases instead of queries, bring in neighbors one double-click at a time, and set how each category
looks. When you do want queries, the notebook keeps each one with its result as a graph, a table and raw rows. An
assistant such as Claude Code can work with you over MCP. It starts on a built-in demo graph, so it works before you
connect a database.

## Run it

```sh
nsh run                 # this desktop
nsh run --target web    # in a browser
nsh test                # headless tests
nsh check               # type check (builds the Rust crate first)
cargo test              # the Rust crate: Bolt, HawDB and the MCP endpoint
cargo build --release --manifest-path hawdb-helper/Cargo.toml   # HawDB for `nsh run` and `nsh test`
cargo test --manifest-path hawdb-helper/Cargo.toml -- --ignored --nocapture   # print which Cypher forms HawDB accepts
```

nsh-graph is an nshm from crates.io (`nsh.json` → `"dependencies"`, pinned in `nsh.lock`; `nsh update nsh-graph`
updates it). So is [nsh-ui](https://ui.nsh.dev), which draws the controls in `ui/`; `theme.json` sets its tokens. The Rust crate (`Cargo.toml`, `src/`) is declared in `nsh.json` (`"rust": "."`). Development builds run
the HawDB helper built from this checkout (`hawdb-helper/target/release`), so build it once before `nsh run` or
`nsh test`. That takes a few minutes. Petal needs nsh 0.11 or later (`nsh upgrade stable`).

`nsh.json` grants what Petal uses: the network to any host (it connects to the databases you give it), the
clipboard, the menu bar and status bar, the file picker, and files in its data folder (saved scenes) and in
Downloads (exports).

## Releases

[Petal 0.3.0](https://github.com/NativeShellCloud/petal/releases/tag/v0.3.0) has Windows installers (`.exe`), macOS disk
images (`.dmg`), and Debian and Ubuntu packages (`.deb`) for x86-64 and ARM64. The release also includes portable
archives, a static web bundle, and SHA-256 checksum files. The macOS apps use ad hoc signing. The Linux builds
target Ubuntu 24.04 with GTK 4 and WebKitGTK 6.0. `.github/workflows/release.yml` builds them all when a
`v<version>` tag is pushed, and drafts the release.

## What it does

- **Search phrases.** As you type, Petal suggests readings of the phrase, built from the database's schema:
  | Phrase | Finds |
  |---|---|
  | `Person` | every Person |
  | `Person Inês` | People with any property containing "Inês" |
  | `Person WORKS_AT Company` | people and the companies they work at, following the direction the schema has |
  | `Project DEPENDS_ON` | projects and what they depend on |
  | `"Sparrow DB"` | any node with a property containing the words |
  | `MATCH (n:Person) RETURN n LIMIT 25` | the database's own query language, run as written: Cypher on Neo4j, HawDB and the demo graph (read-only, run by HawDB in memory; not on the web), nGQL (`MATCH`, `GO`, `LOOKUP`, `FETCH`, …) on NebulaGraph |

  Labels (NebulaGraph's tags) and types match in any case, and quotes keep words together. Up and Down move through
  the suggestions, Enter runs one, and Escape closes the list. Recent searches come back when the field is empty.
- **Scene.** Results are added to the scene along with the relationships between them and the nodes already there.
  Double-click a node, or use the inspector, to expand it: all its neighbors at once, or one relationship type and
  direction at a time, with counts. Dismiss a node, focus on it (dismiss everything else), pin it, or clear the scene.
  Select several nodes with Shift-, Ctrl- or ⌘-click or a Shift-drag box, or all of them from Scene → Select all
  nodes; the inspector and the context menu then expand, focus, pin or dismiss them together, and dragging one moves
  them all. Every change can be undone. Right-click opens a context menu on the desktop.
- **Expand with filters.** Under a node's relationships in the inspector (and under a selection of several),
  **Expand with filters** brings in only some neighbors: across one relationship type and direction, with one label
  (the choices are the labels the schema says can be there), with a property containing some words, and how many at
  most. Databases that can't filter by words in a query (Gremlin servers and HawDB) read up to 5,000 or 20,000
  candidates and Petal filters them.
- **Table.** The table button in the toolbar (Ctrl/⌘ + J) shows the scene as a table under the canvas: its nodes
  (caption, labels, how many relationships each has in the scene, whether it's shown, ID) or its relationships (type,
  from, to). Filter it by any words, which match its columns and the properties, and sort it by a column. Clicking a
  row selects that node or relationship on the canvas. **CSV** and **JSON** write the rows the table shows, with
  every property, to a file in your Downloads folder (on the web, to the clipboard). The CSV has a column per
  property key.
- **Saved scenes.** The bookmark button in the toolbar saves the scene under a name, with its layout and pins, and
  lists the scenes saved for this database, to open (undo goes back) or delete. Each is a file in Petal's data
  folder (`scenes/<database>/`), up to 8 MB; the web build keeps them in its storage, up to 1.5 MB each. **Export
  file** writes the scene to Downloads as JSON (`petal-scene/1`), and **Open file…** opens one, so you can pass a
  scene to someone connected to the same database; **Copy scene** and **Paste scene** do the same through the
  clipboard. A saved scene keeps its nodes' properties as they were when it was saved. **Export image (PNG)** writes
  the whole scene as the canvas draws it to Downloads (desktop apps).
- **Sidebar.** **Overview** lists the database's labels and relationship types, with counts where available. Select
  an item to add its matches to the scene. **History** keeps each database's queries and can copy them or open them
  in a new Notebook tab for editing. **Styles** controls node colors, sizes and captions, and the visibility of
  nodes and relationships. Hidden nodes keep their places and pins, so they come back where they were. Petal remembers
  the styles for each database.
- **Inspector.** Labels, typed properties (Integer, Float, Date, List and so on), the node's ID, and copying the
  properties as JSON.
- **Editing data.** On Neo4j and the demo graph, the pencil beside **Properties** turns editing on for this
  connection. Then a text, number or boolean property can be edited (keeping its type, or as another you pick), a
  property added or removed, and the node or relationship deleted after you confirm; a node goes with all its
  relationships. Each edit is written to the database when you save it, and can't be undone from Petal. Lists,
  maps and dates are shown but not edited. Edits to the demo graph last until Petal restarts, and Cypher on the
  demo graph still reads the original. The Neo4j statements are tested as text, not yet against a server.
- **Layouts.** Force, tree (hierarchical), circle and grid. Use pan, zoom and fit on the canvas, and toggle the
  relationship-type labels.
- **Schema.** Open the Schema workspace (Ctrl/⌘ + 3 on desktop) to view the graph's labels, relationship types and
  known patterns. Filter the catalog by name, select an item to see its patterns, and open matching data in Explore.
  A selected label or type also lists its **properties** with their value types and how many of a sample of 50
  nodes or relationships have each; the notebook's completion offers those keys too.
  Refresh schema reloads the catalog and the notebook's schema completions while keeping the scene. Some drivers
  discover patterns by sampling the data.
- **Notebook.** Open Notebook (Ctrl/⌘ + 2) to run a query or search phrase with **Run** or Ctrl/⌘ + Enter. Use **+**
  for a query tab with its own draft and results. **All runs** shows results from every tab. Each result can be
  viewed as a **Graph**, a **Table**, or **Raw** JSON and added to the scene. Use the frame's controls to edit, rerun,
  fold, or close it. The notebook holds up to 50 frames. Petal remembers each database's frame queries and brings them back folded on the next
  connection. The demo graph accepts search phrases and read-only Cypher.
  The bookmark in the editor's header **saves the query** under a name for this database; saved queries are in the
  sidebar's History tab under **Saved**, to open in a new tab, copy or delete. The download button on a result
  writes **every row it returned as CSV or JSON** to Downloads (on the web, to the clipboard).
  **Save** (Ctrl/⌘ + S) writes the notebook to a file in Downloads (`petal-notebook/1` JSON: each frame's query,
  author and view, one per line block so it diffs well, plus the kind of database it was written for). **Open…**
  (Ctrl/⌘ + Shift + O) replaces the frames with a file's queries, folded and not run, to run against the database
  you're connected to. On the web, Save copies the file's JSON to the clipboard.
- **Assistants (MCP).** Petal can run an MCP server, so Claude Code or another MCP client can read the schema, run
  queries, look at your scene, and add to it and to your notebook. See [Assistants (MCP)](#assistants-mcp).
- **Keyboard.** Ctrl/⌘ + K to search, + B to toggle the sidebar, + Z to undo, + 0 to fit, + O to connect,
  + 1, + 2 and + 3 for Explore, Notebook and Schema, + J to toggle the table, + Enter to run in the notebook, + S and
  + Shift + O to save and open a notebook file, + plus and + minus to zoom, + Shift + Backspace to clear the scene.

## Connecting

The database button at the top right (Ctrl/⌘ + O) opens the connection manager. It works the way a database
client does: saved connections are listed on the left, and you can keep as many as you like, of any database.

- **New connection** (+) shows the databases Petal can open: servers (Neo4j, Memgraph, PuppyGraph, TigerGraph, Amazon Neptune, NebulaGraph, ArcadeDB, FalkorDB, any Gremlin
  server, SPARQL endpoints) and HawDB, which runs on this computer. Pick one to fill in its settings.
- **Test** opens the database, reads its schema, reports what it found and closes it again, without leaving the
  graph you're exploring.
- **Save** keeps the connection, under a name if you give it one. **Connect** saves it too, and switches to it.
- **Delete** removes a saved connection. **Demo graph** at the bottom goes back to the built-in graph.

Passwords are never saved. Petal keeps one only while it runs, so reconnecting in the same session doesn't ask for
it again. Connections from Petal 0.2, which kept one per database kind, become saved connections the first time
the new version starts.

### SPARQL

Enter the full SPARQL 1.1 query endpoint URL, for example `http://localhost:3030/dataset/query`, and optional HTTP
Basic credentials. The server must accept form-encoded query POST requests and return SPARQL Results JSON. Petal was
tested with Oxigraph (`http://localhost:7878/query`) and Apache Jena Fuseki (`http://localhost:3030/dataset/query`, or
`/dataset/sparql` when the dataset is set up without the first).

- Run `SELECT` and `ASK` in the notebook. Results are available as a table and as JSON. To draw triples, project
  `?s`, `?p`, and `?o`, for example `SELECT ?s ?p ?o WHERE { ?s ?p ?o } LIMIT 25`.
- The Schema workspace reads up to 500 class names and 500 predicate names from the endpoint's default dataset.
  The diagram uses a sample of triples between typed resources. Browse via the catalog or expand IRI nodes on the
  graph. Literal and blank nodes appear in query results. Blank node identifiers are local to each response.
- This driver uses the query endpoint. It supports reads through HTTP Basic or an unauthenticated endpoint.
  Browser access requires the endpoint to allow cross-origin requests when served from a different origin.

### Neo4j

Petal talks to Neo4j over HTTP, with no driver or proxy, or over Bolt when the address is a Bolt URI:

- The **Query API** (`/db/{name}/query/v2`, Neo4j 5.19 and later, and Aura), with typed JSON results.
- The **transactional endpoint** (`/db/{name}/tx/commit`) on earlier 5.x servers, which Petal finds through the
  server's discovery document.
- **Bolt** (`bolt://host:7687`, `neo4j://…`, and their `+s` and `+ssc` forms) on the desktops, through the same
  client as Memgraph, so a server whose HTTP port is closed still works. That client speaks Bolt 4.4, so nodes
  have their integer IDs there and Petal matches them with `id()`; a Bolt address keeps its own perspective and
  saved scenes. `neo4j://` connects to the one server it names, without cluster routing. The web build has no
  Bolt and turns Bolt URIs into HTTP addresses: `neo4j+s://host` into `https://host`, `bolt://host:7687` into
  `http://host:7474`.

The address can be `http://host:7474`, `https://xxxx.databases.neo4j.io`, or a Bolt URI. Petal needs Neo4j 5 or
later, because it uses `elementId()` and `toStringOrNull()`.

### Memgraph

Petal talks to Memgraph over Bolt, the only protocol it speaks, so it needs the desktop apps. Give Petal:

- **Address**: `bolt://host:7687`, or `bolt+s://…` for TLS (Memgraph Cloud). Petal adds `bolt://` and `:7687` if
  they're missing.
- **User** and **Password**: empty when authentication is off.
- **Database**: empty for the default one.

Memgraph keeps no count store, so Petal counts labels and relationship types by scanning the database when it reads the
schema. Which labels a type joins comes from a sample of the relationships.

### ArcadeDB

Petal talks to ArcadeDB over its HTTP API, with ArcadeDB's own openCypher engine. Give Petal:

- **Address**: `http://host:2480`, or `https://…`. Petal adds `http://` and `:2480` if they're missing.
- **User** and **Password**: a user of the server.
- **Database**: the database to open. If it's empty or wrong, the error lists the ones the user can open.

Counts come from the server's schema, so they need no scan; which labels a type joins comes from a sample of 5,000
relationships. A type counts the records of the types that extend it, since a query by its name finds those too.
ArcadeDB sends values as plain JSON, so dates show as text, integers past 2^53 lose digits, and a query that returns one
column of nodes shows it as `result`. Its server doesn't answer cross-origin requests, so the web build can't reach it.
Tested with ArcadeDB 27.1.1-SNAPSHOT.

### FalkorDB

Petal talks to FalkorDB over the Redis protocol, so it needs the desktop apps. Give Petal:

- **Address**: `falkor://host:6379` or `redis://…`, and `falkors://…` or `rediss://…` for TLS. Petal adds the scheme and
  port if they're missing. TLS checks the server's certificate against the ones this computer trusts.
- **User** and **Password**: the user can stay empty for the default one, and both when authentication is off.
- **Graph**: the graph to open. If it's empty or wrong, the error lists the graphs on the server.

Petal's own reads use `GRAPH.RO_QUERY`; a query you write runs with `GRAPH.QUERY`, so it can change the graph. Labels and
relationship types are counted by scanning the graph when Petal reads the schema. Tested with FalkorDB's module version
6.4.0.

### Gremlin servers

The Gremlin driver reaches Apache TinkerPop's Gremlin Server and the databases that speak its protocol, such as
JanusGraph, Apache HugeGraph and Amazon Neptune. Give Petal:

- **Address**: `ws://host:8182/gremlin` or `wss://…` for WebSocket, which Gremlin Server speaks by default, or
  `https://…:8182/gremlin` for HTTP (Neptune, or Gremlin Server with its HTTP channelizer).
- **User** and **Password**: empty when authentication is off.
- **Traversal source**: `g`, or the server's name for it (`__g_hugegraph` on HugeGraph).

The schema is read from up to 200,000 vertices and 200,000 edges; past that, counts are left out. Which labels an edge
joins comes from a sample of 2,000 edges. Text search reads up to 5,000 candidates and Petal filters them, so a label in
the phrase helps. Petal stops waiting for a traversal after a minute.

### NebulaGraph

graphd speaks Thrift over TCP, a binary protocol, so Petal goes through
[nebula-http-gateway](https://github.com/vesoft-inc/nebula-http-gateway), the HTTP gateway that NebulaGraph Studio
uses. Run it next to graphd, then give Petal:

- **Gateway**: where the gateway listens, such as `http://localhost:8080`.
- **graphd**: graphd's address *as the gateway reaches it*, such as `graphd:9669`.
- **Space**: the graph space to explore. If it's left empty or wrong, the error lists the spaces that exist.

Petal signs in with `/api/db/connect`, keeps the gateway's `common-nsid` session cookie, and sends each statement as
`USE <space>; …` to `/api/db/exec`. Tags are categories, and edge types are relationship types. A vertex is its VID
(INT64 or string, as `DESCRIBE SPACE` says), and an edge is its source, type, rank and destination.

Some details of how Petal works with NebulaGraph:

- **Returned columns.** The gateway reports vertices and edges only when they are top-level columns, not inside
  paths or lists. So every statement Petal sends returns them as columns (`RETURN n0, r0, n1`), and a raw nGQL query
  should do the same to put its results in the scene.
- **Category counts.** Counts come from `SHOW STATS`, which reports the space's last `SUBMIT JOB STATS`. Run that job
  to see counts.
- **Schema patterns.** NebulaGraph doesn't record which tags an edge type joins, so Petal samples 25 edges of each
  type.
- **Version.** Pattern and text searches scan with `MATCH`, which needs NebulaGraph 3.5 or later.
- **Words you type.** nGQL over the gateway has no parameters, so typed words are escaped into string literals, and
  VIDs are checked against the space's VID type.

### Amazon Neptune

Petal talks to Neptune Database over its openCypher HTTPS endpoint (`POST /openCypher`, engine 1.1.1 and later), so
search, expansion, the notebook and the MCP tools all run openCypher. Give Petal:

- **Endpoint**: the cluster's (or an instance's) endpoint, such as
  `https://my-db.cluster-xxxx.us-east-1.neptune.amazonaws.com:8182`. Petal adds `https://` and `:8182` if they're
  missing.
- **Access key ID**, **Secret access key** and, for temporary credentials, a **Session token**, when the cluster has
  IAM database authentication on. Petal signs each request with Signature Version 4 (service `neptune-db`). Leave the
  key empty when IAM authentication is off. The secret and token are kept only while Petal runs, like passwords.
- **Region**: empty to read it from the endpoint's name.

Neptune answers only inside its VPC, so connect from a machine there, over a VPN, or through an SSH tunnel. With IAM
on, the signed `Host` has to be the cluster's name, so tunnel to it under that name (a hosts-file entry) rather than
`localhost`. Neptune keeps no count store and has no `db.labels()`, so the schema is read from up to 200,000 nodes
and relationships; past that, counts are left out. Integers past 2^53 lose precision, because Neptune returns plain
JSON numbers. To use Gremlin on Neptune instead, the Gremlin driver reaches it over `https://…:8182/gremlin`, without
IAM signing.

#### Neptune Analytics

The same connection opens a Neptune Analytics graph: give Petal its endpoint,
`https://g-xxxxxxxxxx.us-east-1.neptune-graph.amazonaws.com`. Petal then queries it with `POST /queries` and signs for
the service `neptune-graph`.

- **Access key.** Always needed, with the `neptune-graph:ReadDataViaQuery` permission (and `WriteDataViaQuery` or
  `DeleteDataViaQuery` for queries that write).
- **Network.** A graph with public connectivity can be reached from anywhere. Otherwise connect from its VPC.
- **IRIs.** RDF data, and the graphs of [NeptuneMemory](https://github.com/aws/neptune-memory), name labels,
  relationship types and properties with IRIs. Petal shows those of well-known vocabularies in short, such as
  `skos:Concept` or `memory:Episode`. In a query, write the short name in backticks (``MATCH (n:`memory:Episode`)``)
  and Petal sends the IRI; the full IRI works too. The prefixes are in `graph/iriNames.ts`.

### PuppyGraph

[PuppyGraph](https://www.puppygraph.com) queries relational tables and data lakes as a graph, with no copy into a
graph database. Petal speaks openCypher to it over Bolt, the same protocol it uses for Memgraph. Give Petal:

- **Address**: `bolt://host:7687`. Petal adds `bolt://` and `:7687` if they're missing.
- **User** and **Password**: the ones PuppyGraph was started with (`puppygraph` in PuppyGraph's examples).

PuppyGraph's openCypher is a subset, and Petal's statements stay inside what its documentation lists:

- **IDs and properties.** Petal uses graph IDs such as `person[v1]` for lookups. When Bolt returns entity
  references, Petal reads their properties in batches with `elementId()` and `properties()`.
- **Schema.** The schema is declared rather than inferred. Labels and types come from `db.labels()` and
  `db.relationshipTypes()`, and which labels a type joins comes from `db.schema.visualization()`. Counts are one
  `count(*)` per label and type; if counting fails, the schema shows without counts.
- **Relationship counts.** `startNode()` doesn't work on matched relationships, so the inspector counts outgoing and
  incoming relationships separately.
- **Text search.** Text search reads up to 5,000 candidates and Petal checks their properties itself, because
  PuppyGraph doesn't document `toLower()` or `any()`. Words past those candidates aren't found, so a label in the
  phrase (`Person Ada`) helps.

For about a minute after PuppyGraph starts, Petal reports that its Cypher engine is still starting. Connection,
schema counts, text filtering, and adjacency expansion were tested locally against PuppyGraph 1.21.0 backed by
PostgreSQL 15.

### TigerGraph

Petal talks to TigerGraph over its GSQL server's HTTP API: port 14240 on TigerGraph 4, which also serves REST++
under `/restpp`, or `https://…i.tgcloud.io` on TigerGraph Cloud. Give Petal:

- **Address**: `http://host:14240`. Petal adds `http://` and `:14240` if they're missing; a `tgcloud.io` address
  gets `https://` instead.
- **User** and **Password**: a TigerGraph user with read access to the graph. Petal signs in with Basic
  authentication. If REST++ asks for a token, Petal requests one from the GSQL server (`POST /gsql/v1/tokens`)
  with the same user.
- **Graph**: the graph to explore. If it's wrong, the error lists the graphs that exist.

How Petal works with TigerGraph:

- **Schema.** The schema is the graph's declared one (`/gsql/v1/schema/graphs/{graph}`, or
  `/gsqlserver/gsql/schema` on TigerGraph 3). Counts come from REST++'s `stat_vertex_number` and
  `stat_edge_number`. A directed edge type's reverse type (`REVERSE_EDGE`) isn't shown as a type of its own: Petal
  reads incoming edges through it.
- **IDs.** A vertex ID is unique only within its type, so Petal's ID is `type:id`. An edge is identified by its type
  and its two ends.
- **Exploring.** Categories and words read vertices through REST++, and Petal checks their attributes itself.
  Neighbors are a vertex's edges (up to 2,000, read once a session) and the vertices at their other ends.
- **Queries.** Patterns and notebook queries are openCypher, run as interpreted queries
  (`INTERPRET OPENCYPHER QUERY () FOR GRAPH g { … }`). A query that starts with `INTERPRET` runs as written, so GSQL
  works too. Interpreted queries take no parameters, so typed words go into the query as escaped literals, and a
  word in a pattern needs a category before it (`Person Ada WORKS_AT Company`) so that Petal knows which string
  attributes to search.

Petal's connection, schema counts, relationship browsing, and notebook queries were tested locally against
TigerGraph Community 4.2.5. When an interpreted result contains an edge and scalar vertex IDs, Petal reads its
endpoints through REST++. Scalar-only query results remain available in the table and Raw views.

### HawDB

[HawDB](https://hawdb.ai) is an embedded database with no server. Petal opens a database folder on this computer
through its Rust crate (`src/hawdb.rs`, imported in TSX as `petal/native`). Enter a folder:
HawDB creates the database there if it's missing, and an empty folder field opens an in-memory database. Turn on
**Load the demo graph** to fill a new, empty database with Petal's demo graph. Only one process can open a folder at
a time, so Petal closes it when you switch to another database.

HawDB is about 36 MB of compiled code, more than the rest of Petal, so the desktop builds don't include it. Like the
drivers DBeaver fetches, it comes on first use:

- **The helper.** `hawdb-helper/` builds `petal-hawdb`, a small program around HawDB. Petal's Rust crate starts one
  for each open database and exchanges JSON lines with it over its standard input and output; there is no network
  port. The helper ends when its input closes, so it never keeps a folder locked after Petal quits or crashes.
- **The download.** The first time you open a HawDB connection (or run Cypher on the demo graph), the HawDB pane
  offers **Download HawDB**. Petal fetches the build for this computer from this repository's GitHub releases
  (`hawdb-helper-v<version>`), checks it against the SHA-256 pinned in `graph/hawdbHelper.ts`, and keeps it in its
  data folder under `hawdb/<version>/`. After that it works offline. A download that doesn't match is not kept.
- **Phones** link HawDB in (`petal-hawdb` as a library), since iOS and Android don't run downloaded programs.
- **Releasing a helper.** Bump `hawdb-helper/Cargo.toml`'s version and push the tag `hawdb-helper-v<version>`. The
  `hawdb-helper` workflow builds it for Windows (x64, arm64), macOS (arm64, x64) and Linux (x64, arm64) and attaches
  the gzipped programs and `SHA256SUMS` to a release. Then `hawdb-helper/pin.sh <version>` writes the version and
  checksums into `graph/hawdbHelper.ts`. Until a build's checksum is pinned, Petal won't download it.

HawDB runs a subset of openCypher, and Petal's statements stay inside it. Each form below was checked against the
engine (`hawdb-helper/src/probes.rs`):

- Paths can't be returned, so patterns return their nodes and relationships as columns.
- There are no schema procedures, so labels, types and patterns are counted with `labels()` and `type()`. This
  scans the database each time you open it.
- Names can't be backticked, so Petal can only query labels and types made of letters, digits and `_`. It says so
  when one isn't.
- There is no `keys()` or `any()`, so for text search Petal reads up to 20,000 candidates and filters them itself.
- A node gets one label per `CREATE`, so the demo graph in HawDB keeps each node's first label.

HawDB isn't available in the web build, and on the web opening a database explains why it can't.

## Assistants (MCP)

The plug button in the header (or File → Connect an assistant) opens Petal's MCP settings. Turn on **Run the MCP
server**, and Petal listens at `http://127.0.0.1:7470/mcp` (the port can be changed). It speaks MCP's Streamable HTTP
transport and answers each request with JSON. Add it to Claude Code with the command the dialog shows:

```sh
claude mcp add --transport http petal http://127.0.0.1:7470/mcp --header "Authorization: Bearer <token>"
```

The dialog also shows the same setup as JSON, for a project's `.mcp.json`, Cursor, and other clients that connect to
a URL. The tools work on whatever database Petal is connected to at the moment:

| Tool | Does |
|---|---|
| `get_schema` | the database's kind and query language, its labels and relationship types with counts, and which labels each type joins |
| `run_query` | runs a query in the database's own language and returns its columns and rows (at most 200), plus the nodes and relationships in them |
| `search` | finds nodes with a search phrase, the same phrases the search field takes |
| `expand` | the neighbors of nodes, optionally of one relationship type and direction, with one label, or with a property containing some words |
| `get_scene` | the nodes and relationships in your scene, and the ones you selected |
| `add_to_notebook` | runs a query or phrase in a new notebook frame, marked *Assistant*, and returns what it found |

`run_query`, `search` and `expand` take `show: true` to bring what they found into your scene. The dialog lists the
calls assistants made lately.

How Petal keeps the server safe:

- **It listens on 127.0.0.1 only**, and is off until you turn it on. Petal remembers whether it was on.
- **Every request needs the token.** Petal makes a random one the first time, shows it in the dialog, and can make a
  new one, which disconnects clients set up with the old one.
- **Web pages can't call it.** A request whose `Origin` isn't this computer, or whose `Host` isn't `localhost` or
  `127.0.0.1` (DNS rebinding), is refused.
- **Queries that write are refused** unless you turn on **Allow queries that write**: Cypher's `CREATE`, `MERGE`,
  `INSERT`, `SET`, `DELETE`, `REMOVE`, `DROP`, `LOAD CSV` and the like, and procedures that aren't known to only read;
  nGQL's `INSERT`, `UPDATE`, `DELETE` and the rest; Gremlin's `addV`, `addE`, `mergeV`, `mergeE`, `property` and `drop`,
  and the graph's own `addVertex`, `addEdge` and `remove`; and anything but `SELECT`, `ASK`, `CONSTRUCT` and `DESCRIBE`
  in SPARQL. Petal finds them by reading keywords (outside strings, quoted names and comments), so this stops mistakes,
  not a client set on writing. For that, connect as a database user that can only read.

The server needs sockets, so it is in the desktop apps, not the web build.

## How it is built

```
App.tsx               the shell: header, perspective panel, scene or notebook, inspector; the menu bar
nsh.json, theme.json  the app's settings and design tokens (light and dark)
Cargo.toml, src/      the Rust crate, `petal/native` in TSX: `HawDb` and `HawDbHelper` (hawdb.rs), `BoltClient`
                      (bolt.rs), `RespClient` (resp.rs, the Redis protocol) and `McpServer` (mcp.rs, the MCP server's HTTP endpoint on 127.0.0.1)
hawdb-helper/         `petal-hawdb`, the HawDB program the desktops download (a workspace of its own), and
                      pin.sh; .github/workflows/hawdb-helper.yml releases it, and release.yml releases Petal
ui/                   Petal's own styled components (Button, IconButton, TextField, Segmented, Popover, Icon, …)
components/           the screens' parts: SearchBar, PerspectivePanel, Scene, SceneTable, ScenesMenu, Inspector,
                      Notebook, QueryHistory, SchemaWorkspace, ConnectDialog, McpDialog, Header
store/                state and actions: app.ts (search, expand, saved scenes), connections.ts (saved
                      connections), scene.ts (contents
                      and undo), perspective.ts (category styles), sceneGraph.ts (what the canvas draws),
                      sceneTable.ts (the table's rows, filter, sort, CSV and JSON), files.ts (exports, the file
                      picker, the data folder), savedScenes.ts (saved scenes
                      and their JSON), notebook.ts (frames), notebookFile.ts (notebook files), mcp.ts (the MCP server's settings and its request loop)
mcp/                  MCP with no UI: protocol.ts (JSON-RPC over Streamable HTTP, the token and origin checks) and
                      tools.ts (the tools, and the check for queries that write)
graph/                data access, with no UI: model.ts, source.ts (the GraphSource interface), phrase.ts (search
                      phrases and suggestions), queryLang.ts (the notebook editor's tokens and completions), and one module per database: neo4j.ts and cypher.ts, neptune.ts (openCypher
                      over HTTPS and SigV4) with iriNames.ts (short names for IRIs), memgraph.ts and puppygraph.ts (Bolt), tigergraph.ts (GSQL server and REST++), nebula.ts
                      (gateway client and nGQL), gremlin.ts (Gremlin servers), sparql.ts (SPARQL endpoints), arcadedb.ts (HTTP), falkordb.ts (the Redis protocol), hawdb.ts (HawDB's
                      Cypher subset) with hawdbHelper.ts (finding and downloading `petal-hawdb`) and encoded.ts (its rows),
                      demo.ts and demoData.ts
```

The UI never writes queries. Every question goes through `GraphSource` (`search`, `expand`, `relationshipsAmong`,
`neighborhood`, `schema`), and each database answers it in its own dialect. Label and type names are always
quoted, or checked where the dialect can't quote them. Typed words are passed as parameters on Neo4j, escaped into
literals on NebulaGraph and FalkorDB, and matched by Petal on HawDB. The notebook and the MCP tools go through `GraphSource`
too. A query runs as `search({ kind: "raw" })`, whose result carries the rows (`GraphResult.table`) as well as the
graph.

The MCP server is split between Rust and TSX, because TSX can't listen on a socket. `McpServer` accepts connections,
reads each HTTP request and hands it to TSX (`next()`). TSX answers (`respond()`) with what `mcp/protocol.ts`
decides. A request TSX doesn't answer within two minutes gets a 504.

## Tests

`graph/graph.test.ts` covers phrase parsing and suggestions; the Cypher, nGQL, HawDB, PuppyGraph and TigerGraph statements; address mapping;
decoding of Neo4j's typed JSON, the gateway's rows and HawDB's rows; and the demo database. `appTests.tsx` drives the
app itself, once as a Windows app (`App.test.tsx`) and once as a macOS app (`AppMac.test.tsx`). It covers searching, the suggestion list, undo, hiding categories, selecting and expanding a node, and a
narrow window. It connects to a Neo4j server and a NebulaGraph gateway that the test plays, including wrong
passwords. It also opens a real HawDB (the helper built from this checkout), loads the demo graph into it, and
explores it. In notebook mode it runs
phrases and Cypher into frames, switches views, reruns, folds, closes and remembers frames, and adds a result to the
scene. It turns the MCP server on and off.

`store/` has tests of its own: the scene table and its CSV and JSON, saved scenes, notebook files, and styles kept per
database. `graph/queryLang.test.ts` covers the notebook editor's colors and completions.

`mcp/mcp.test.ts` covers the MCP protocol (initialize, tools, notifications, batches, errors), the token, origin and
host checks, the write check across Cypher, nGQL and Gremlin, and each tool on the demo graph. `src/mcp_tests.rs`
sends real HTTP to the endpoint: bodies in pieces, malformed and oversized requests, stopping, and a port in use.

## Limits

- Selecting several nodes takes Shift-, Ctrl- or ⌘-click, or a Shift-drag box, so it needs a keyboard. There is no
  lasso yet, and on a touch screen one node is selected at a time.
- A scene holds at most 10,000 nodes. The force layout runs in Rust, loads large scenes in slices so the window stays
  responsive, and settles 10,000 nodes in a few seconds; past a few thousand, the tree, circle or grid layout is
  quicker still.
- Text search scans every node's properties and doesn't use full-text indexes, so it will be slow on large databases.
- Petal needs Neo4j 5 or later.
- The MCP server answers each request with JSON and has no event stream, so it doesn't send progress or
  notifications. It speaks HTTP/1.1, one request per connection.
- The notebook keeps queries, not results, between sessions, and a frame's table shows nodes inside rows as their
  labels. The graph view and the tool results carry their properties.
- Context menus and the menu bar are desktop features. On the web and on touch screens, the inspector and toolbar
  do the same things.
