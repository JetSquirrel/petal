/**
 * The connection manager, the way a database client has one: saved connections on the left, and on the right
 * either a driver to start a new one with or the chosen connection's settings, with Test, Save and Connect.
 * Drivers: Neo4j over its HTTP API or Bolt, Memgraph and PuppyGraph over Bolt, TigerGraph over HTTP, Amazon Neptune over openCypher (signed with SigV4 when it
 * uses IAM), NebulaGraph through its HTTP gateway, a Gremlin server (JanusGraph, HugeGraph, Neptune, TinkerPop),
 * SPARQL query endpoints, ArcadeDB over HTTP, FalkorDB over the Redis protocol, and HawDB on this computer. Passwords and AWS secrets are kept only while the app runs.
 */
import { Image, signal, Scroll, Text, View } from "nsh";
import type { ImageAsset } from "nsh";
import { Dialog } from "nsh/base";
import neo4jLogo from "../assets/databases/neo4j.png";
import memgraphLogo from "../assets/databases/memgraph.png";
import puppygraphLogo from "../assets/databases/puppygraph.svg";
import tigergraphLogo from "../assets/databases/tigergraph.png";
import neptuneLogo from "../assets/databases/neptune.png";
import nebulaLogo from "../assets/databases/nebula.svg";
import gremlinLogo from "../assets/databases/gremlin.png";
import arcadedbLogo from "../assets/databases/arcadedb.png";
import falkordbLogo from "../assets/databases/falkordb.png";
import hawdbLogo from "../assets/databases/hawdb.svg";
import { DOWNLOAD_MB, missingMessage, type HawDbState } from "../graph/hawdbHelper";
import { boltAvailable, isBoltAddress, withProtocol, type Neo4jProtocol } from "../graph/neo4j";
import { analyticsOf, joinSecret, splitSecret } from "../graph/neptune";
import { useStore } from "../store/app";
import { addressOf, defaultSettings, toForm, type ConnectionSettings, type DriverKind, type SavedConnection } from "../store/connections";
import { Button, Field, Icon, IconButton, Row, SectionTitle, Segmented, Separator, Switch, TextField } from "../ui";

interface FieldSpec {
  key: string;
  label: string;
  /** Text under the field; a function of the form's values when it depends on them. */
  description?: string | ((value: (key: string) => string) => string);
  testID: string;
  autoComplete?: "username" | "url";
  mono?: boolean;
}

interface Driver {
  kind: DriverKind;
  name: string;
  logo?: ImageAsset;
  blurb: string;
  group: "server" | "embedded";
  /** Its fields, a row at a time. */
  rows: FieldSpec[][];
  password: boolean;
  /** AWS credentials in place of a password: a secret access key and a session token (Neptune). */
  awsSecret?: boolean;
}

const DRIVERS: Driver[] = [
  {
    kind: "neo4j",
    name: "Neo4j",
    logo: neo4jLogo,
    blurb: "Neo4j 5 or later, including Aura, over its HTTP API or Bolt.",
    group: "server",
    password: true,
    rows: [
      [
        {
          key: "url",
          label: "Address",
          description: (value) =>
            isBoltAddress(value("url")) && boltAvailable()
              ? "bolt://host:7687, or neo4j+s://… for TLS and Aura"
              : "http://host:7474, or https://…databases.neo4j.io for Aura",
          testID: "connect-url",
          autoComplete: "url",
        },
      ],
      [
        { key: "user", label: "User", testID: "connect-user", autoComplete: "username" },
        { key: "database", label: "Database", testID: "connect-database" },
      ],
    ],
  },
  {
    kind: "memgraph",
    name: "Memgraph",
    logo: memgraphLogo,
    blurb: "Memgraph over Bolt, its binary protocol.",
    group: "server",
    password: true,
    rows: [
      [{ key: "url", label: "Address", description: "bolt://host:7687, or bolt+s:// for TLS (Memgraph Cloud)", testID: "connect-bolt-url", autoComplete: "url" }],
      [
        { key: "user", label: "User", description: "Empty when authentication is off", testID: "connect-bolt-user", autoComplete: "username" },
        { key: "database", label: "Database", description: "Empty for the default", testID: "connect-bolt-database" },
      ],
    ],
  },
  {
    kind: "puppygraph",
    name: "PuppyGraph",
    logo: puppygraphLogo,
    blurb: "PuppyGraph's openCypher over Bolt: your tables and lakes as a graph.",
    group: "server",
    password: true,
    rows: [
      [{ key: "url", label: "Address", description: "bolt://host:7687", testID: "connect-puppy-url", autoComplete: "url" }],
      [{ key: "user", label: "User", description: "The user PuppyGraph was started with", testID: "connect-puppy-user", autoComplete: "username" }],
    ],
  },
  {
    kind: "tigergraph",
    name: "TigerGraph",
    logo: tigergraphLogo,
    blurb: "TigerGraph 3.9 or later, or TigerGraph Cloud, over its GSQL server's HTTP API.",
    group: "server",
    password: true,
    rows: [
      [{ key: "url", label: "Address", description: "http://host:14240, or https://…i.tgcloud.io", testID: "connect-tiger-url", autoComplete: "url" }],
      [
        { key: "user", label: "User", testID: "connect-tiger-user", autoComplete: "username" },
        { key: "graph", label: "Graph", testID: "connect-tiger-graph" },
      ],
    ],
  },
  {
    kind: "neptune",
    name: "Amazon Neptune",
    logo: neptuneLogo,
    blurb: "Neptune Database and Neptune Analytics, over openCypher.",
    group: "server",
    password: true,
    awsSecret: true,
    rows: [
      [
        {
          key: "url",
          label: "Endpoint",
          description: (value) =>
            analyticsOf(value("url").trim())
              ? "A Neptune Analytics graph. Outside its VPC it needs public connectivity."
              : "https://…neptune.amazonaws.com:8182 for a cluster, reached only inside its VPC, or https://g-….neptune-graph.amazonaws.com for Neptune Analytics",
          testID: "connect-neptune-url",
          autoComplete: "url",
        },
      ],
      [
        { key: "accessKeyId", label: "Access key ID", description: (value) => (analyticsOf(value("url").trim()) ? "Always needed by Neptune Analytics" : "Empty when IAM authentication is off"), testID: "connect-neptune-key" },
        { key: "region", label: "Region", description: "Empty to read it from the endpoint", testID: "connect-neptune-region" },
      ],
    ],
  },
  {
    kind: "nebula",
    name: "NebulaGraph",
    logo: nebulaLogo,
    blurb: "NebulaGraph 3.5 or later, through nebula-http-gateway.",
    group: "server",
    password: true,
    rows: [
      [{ key: "gateway", label: "Gateway", description: "Where nebula-http-gateway listens: http://host:8080", testID: "connect-gateway", autoComplete: "url" }],
      [
        { key: "graphd", label: "graphd", description: "As the gateway reaches it", testID: "connect-graphd" },
        { key: "space", label: "Space", testID: "connect-space" },
      ],
      [{ key: "user", label: "User", testID: "connect-nebula-user", autoComplete: "username" }],
    ],
  },
  {
    kind: "gremlin",
    name: "Gremlin",
    logo: gremlinLogo,
    blurb: "Any Gremlin server: TinkerPop, JanusGraph, HugeGraph, Amazon Neptune.",
    group: "server",
    password: true,
    rows: [
      [
        {
          key: "url",
          label: "Address",
          description: "ws://host:8182/gremlin or wss://; https://…:8182/gremlin for HTTP (Neptune)",
          testID: "connect-gremlin-url",
          autoComplete: "url",
        },
      ],
      [
        { key: "user", label: "User", description: "Empty when authentication is off", testID: "connect-gremlin-user", autoComplete: "username" },
        { key: "traversal", label: "Traversal source", description: "g, or the server's name for it", testID: "connect-traversal" },
      ],
    ],
  },
  {
    kind: "sparql",
    name: "SPARQL",
    blurb: "Any SPARQL 1.1 query endpoint: Apache Jena Fuseki, Oxigraph and other RDF databases.",
    group: "server",
    password: true,
    rows: [
      [{ key: "url", label: "Query endpoint", description: "The full URL, such as http://localhost:3030/dataset/query", testID: "connect-sparql-url", autoComplete: "url" }],
      [{ key: "user", label: "User", description: "Optional HTTP Basic authentication", testID: "connect-sparql-user", autoComplete: "username" }],
    ],
  },
  {
    kind: "arcadedb",
    name: "ArcadeDB",
    logo: arcadedbLogo,
    blurb: "ArcadeDB's openCypher, over its HTTP API.",
    group: "server",
    password: true,
    rows: [
      [{ key: "url", label: "Address", description: "http://host:2480, or https://…", testID: "connect-arcade-url", autoComplete: "url" }],
      [
        { key: "user", label: "User", testID: "connect-arcade-user", autoComplete: "username" },
        { key: "database", label: "Database", testID: "connect-arcade-database" },
      ],
    ],
  },
  {
    kind: "falkordb",
    name: "FalkorDB",
    logo: falkordbLogo,
    blurb: "FalkorDB's openCypher, over the Redis protocol.",
    group: "server",
    password: true,
    rows: [
      [{ key: "url", label: "Address", description: "falkor://host:6379, or falkors:// for TLS", testID: "connect-falkor-url", autoComplete: "url" }],
      [
        { key: "user", label: "User", description: "Empty for the default user", testID: "connect-falkor-user", autoComplete: "username" },
        { key: "graph", label: "Graph", testID: "connect-falkor-graph" },
      ],
    ],
  },
  {
    kind: "hawdb",
    name: "HawDB",
    logo: hawdbLogo,
    blurb: "An embedded database in a folder on this computer, opened by Petal itself.",
    group: "embedded",
    password: false,
    rows: [
      [
        {
          key: "path",
          label: "Folder",
          description: "Created when it is missing; empty for a database in memory. Only one app can have it open at a time.",
          testID: "connect-path",
          mono: true,
        },
      ],
    ],
  },
];

const PROTOCOLS: { value: Neo4jProtocol; label: string }[] = [
  { value: "http", label: "HTTP" },
  { value: "bolt", label: "Bolt" },
];

const PROTOCOL_HINT: Record<Neo4jProtocol, string> = {
  http: "The HTTP API, on port 7474 unless the server says otherwise.",
  bolt: "Neo4j's binary protocol, on port 7687: for a server whose HTTP port is closed.",
};

const driverOf = (kind: DriverKind) => DRIVERS.find((d) => d.kind === kind)!;

function defaultHawDbPath(): string {
  const dir = typeof process !== "undefined" ? process.dataDir : null;
  return dir ? `${dir.replace(/[\\/]+$/, "")}/petal.hawdb` : "";
}

/** What a saved connection is called: its name, or its address. */
function titleOf(c: SavedConnection): string {
  return c.name || addressOf(c.settings);
}

export function ConnectDialog() {
  const store = useStore();
  return (
    <Dialog
      open={store.connectOpen()}
      onOpenChange={(e) => store.connectOpen.set(e.open)}
      accessibilityLabel="Connections"
      animation="fade"
      backdropClass="bg-scrim"
      class="m-auto flex-row overflow-hidden rounded-xl border border-border bg-popover shadow-xl"
      style={{ width: 820, maxWidth: "94%", height: 560, maxHeight: "90%" }}
      testID="connect-dialog"
    >
      <ConnectionManager />
    </Dialog>
  );
}

type Pane = { mode: "pick" } | { mode: "edit"; id: string | null; kind: DriverKind; nonce: number };

function ConnectionManager() {
  const store = useStore();
  let nonce = 0;
  const editing = (c: SavedConnection): Pane => ({ mode: "edit", id: c.id, kind: c.settings.kind, nonce: ++nonce });
  const first = store.connections().find((c) => c.id === store.activeConnection()) ?? store.connections()[0];
  const pane = signal<Pane>(first ? editing(first) : { mode: "pick" });
  const selectedId = () => {
    const p = pane();
    return p.mode === "edit" ? p.id : null;
  };

  return (
    <>
      <View class="w-64 border-r border-border bg-sidebar">
        <View class="h-14 flex-row items-center justify-between px-3">
          <Text class="text-sm font-semibold text-foreground">Connections</Text>
          <IconButton
            size="sm"
            icon="plus"
            label="New connection"
            selected={pane().mode === "pick" || selectedId() === null}
            onPress={() => pane.set({ mode: "pick" })}
            testID="new-connection"
          />
        </View>
        <Scroll class="flex-1">
          <View class="gap-0.5 px-2 pb-2">
            <If when={store.connections().length === 0}>
              <Text class="px-2 py-1 text-xs text-muted-foreground">No saved connections yet. Pick a database on the right to add one.</Text>
            </If>
            <Each of={store.connections()} key={(c) => c.id}>
              {(c) => (
                <Row selected={selectedId() === c().id} onPress={() => pane.set(editing(c()))} testID={`saved-${c().id}`} accessibilityLabel={titleOf(c())}>
                  <DriverMark kind={c().settings.kind} />
                  <View class="flex-1 gap-0.5 py-1.5">
                    <Text class="text-sm text-foreground line-clamp-1">{titleOf(c())}</Text>
                    <Text class="text-xs text-muted-foreground line-clamp-1">
                      {c().name ? `${driverOf(c().settings.kind).name}, ${addressOf(c().settings)}` : driverOf(c().settings.kind).name}
                    </Text>
                  </View>
                  <If when={store.activeConnection() === c().id && store.connection() === "ready"}>
                    <View class="h-2 w-2 rounded-full bg-success" accessibilityLabel="In use" />
                  </If>
                </Row>
              )}
            </Each>
          </View>
        </Scroll>
        <Separator />
        <View class="p-2">
          <Row
            selected={store.source().kind === "demo"}
            onPress={() => {
              store.connectOpen.set(false);
              if (store.source().kind !== "demo") store.useDemo();
            }}
            testID="use-demo"
            accessibilityLabel="Use the demo graph"
          >
            <View class="h-7 w-7 items-center justify-center rounded-md bg-accent">
              <Icon name="sliders" size={14} tone="accent-foreground" />
            </View>
            <View class="flex-1 gap-0.5 py-1.5">
              <Text class="text-sm text-foreground">Demo graph</Text>
              <Text class="text-xs text-muted-foreground">Built in, no database needed</Text>
            </View>
          </Row>
        </View>
      </View>

      <View class="flex-1">
        <If
          when={pane().mode === "edit"}
          else={<DriverPicker onPick={(kind) => pane.set({ mode: "edit", id: null, kind, nonce: ++nonce })} />}
        >
          {/* Keyed on the pane, so each connection gets a fresh editor. */}
          <Each of={[pane()]} key={(p) => (p.mode === "edit" ? `${p.id}:${p.nonce}` : "pick")}>
            {(p) => {
              const edit = p() as Extract<Pane, { mode: "edit" }>;
              return (
                <ConnectionEditor
                  saved={store.connections().find((c) => c.id === edit.id)}
                  kind={edit.kind}
                  onSaved={(c) => pane.set(editing(c))}
                  onDeleted={() => {
                    const next = store.connections()[0];
                    pane.set(next ? editing(next) : { mode: "pick" });
                  }}
                />
              );
            }}
          </Each>
        </If>
      </View>
    </>
  );
}

function DriverMark(props: { kind: DriverKind; large?: boolean }) {
  const logo = () => driverOf(props.kind).logo;
  const size = () => props.large ? 25 : 16;
  return (
    <View
      class={`${props.large ? "size-10 rounded-lg" : "size-7 rounded-md"} shrink-0 items-center justify-center border border-border ${logo() ? "bg-white" : "bg-secondary"}`}
      accessibilityElementsHidden
    >
      <If when={logo()} else={<Icon name="graph" size={size()} tone="muted-foreground" />}>
        {(src) => <Image src={src()} style={{ width: size(), height: size(), objectFit: "contain" }} />}
      </If>
    </View>
  );
}

function PaneHeader(props: { title: string; detail: string; kind?: DriverKind }) {
  const store = useStore();
  return (
    <View class="flex-row items-start gap-3 px-5 pb-4 pt-4">
      <If when={props.kind}>{(k) => <DriverMark kind={k()} large />}</If>
      <View class="flex-1 gap-0.5">
        <Text class="text-base font-semibold text-popover-foreground line-clamp-1">{props.title}</Text>
        <Text class="text-sm text-muted-foreground">{props.detail}</Text>
      </View>
      <IconButton size="sm" icon="x" label="Close" onPress={() => store.connectOpen.set(false)} />
    </View>
  );
}

function DriverPicker(props: { onPick: (kind: DriverKind) => void }) {
  const groups = [
    { title: "Servers", drivers: DRIVERS.filter((d) => d.group === "server") },
    { title: "On this computer", drivers: DRIVERS.filter((d) => d.group === "embedded") },
  ];
  return (
    <>
      <PaneHeader title="New connection" detail="Choose the database to connect to." />
      <Scroll class="flex-1">
        <View class="gap-5 px-5 pb-5">
          <Each of={groups}>
            {(g) => (
              <View class="gap-2">
                <SectionTitle title={g().title} />
                <View class="flex-row flex-wrap gap-2">
                  <Each of={g().drivers} key={(d) => d.kind}>
                    {(d) => (
                      <Row class="items-start border border-border p-3" onPress={() => props.onPick(d().kind)} testID={`driver-${d().kind}`} accessibilityLabel={d().name}>
                        <View class="flex-row items-start gap-3" style={{ width: 222 }}>
                          <DriverMark kind={d().kind} large />
                          <View class="flex-1 gap-0.5">
                            <Text class="text-sm font-medium text-foreground">{d().name}</Text>
                            <Text class="text-xs text-muted-foreground">{d().blurb}</Text>
                          </View>
                        </View>
                      </Row>
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </>
  );
}

/** HawDB isn't on this computer yet: what it takes, and the button that downloads it. */
function HawDbDownload(props: { onError: (message: string) => void }) {
  const store = useStore();
  const state = () => store.hawDb();
  const download = async () => {
    const error = await store.installHawDb();
    if (error) props.onError(error);
  };
  return (
    <View class="gap-2 rounded-md border border-border p-3" testID="hawdb-download">
      <Text class="text-xs text-muted-foreground">
        {state() === "missing" || state() === "downloading"
          ? `HawDB isn't on this computer yet. Petal downloads it once (about ${DOWNLOAD_MB} MB) from Petal's releases on GitHub, checks it, and keeps it with its data.`
          : missingMessage(state() as HawDbState)}
      </Text>
      <If when={state() === "missing" || state() === "downloading"}>
        <View class="flex-row">
          <Button
            size="sm"
            variant="outline"
            icon="download"
            label={state() === "downloading" ? "Downloading HawDB…" : "Download HawDB"}
            disabled={state() === "downloading"}
            onPress={download}
            testID="hawdb-download-start"
          />
        </View>
      </If>
    </View>
  );
}

function ConnectionEditor(props: { saved?: SavedConnection; kind: DriverKind; onSaved: (c: SavedConnection) => void; onDeleted: () => void }) {
  const store = useStore();
  const driver = driverOf(props.kind);
  /** The connection as it was when the editor opened: Delete takes it out of the list before the pane moves on. */
  const savedAtOpen = props.saved;
  const isNew = !savedAtOpen;
  const draft = signal<ConnectionSettings>(savedAtOpen?.settings ?? defaultSettings(props.kind, defaultHawDbPath()));
  const name = signal(savedAtOpen?.name ?? "");
  const password = signal(savedAtOpen ? store.passwordOf(savedAtOpen.id) : "");
  const loadDemo = signal(false);
  const working = signal<"test" | "connect" | null>(null);
  const status = signal<{ ok: boolean; message: string } | null>(null);

  const value = (key: string) => (draft() as unknown as Record<string, string>)[key] ?? "";
  const setValue = (key: string, v: string) => {
    draft.set({ ...draft(), [key]: v } as ConnectionSettings);
    status.set(null);
  };
  const form = () => toForm(draft(), password(), loadDemo());
  /** Neo4j's protocol, as its address says. */
  const protocol = (): Neo4jProtocol => (isBoltAddress(value("url")) ? "bolt" : "http");
  const describe = (f: FieldSpec) => (typeof f.description === "function" ? f.description(value) : f.description);
  const inUse = () => !!savedAtOpen && store.activeConnection() === savedAtOpen.id && store.connection() === "ready";

  const test = async () => {
    if (working()) return;
    working.set("test");
    status.set(null);
    status.set(await store.testConnection(form()));
    working.set(null);
  };
  const save = () => {
    const saved = store.saveConnection({ id: savedAtOpen?.id, name: name(), settings: draft() }, driver.password ? password() : undefined);
    store.notify(`Saved ${titleOf(saved)}.`);
    props.onSaved(saved);
  };
  const connect = async () => {
    if (working()) return;
    working.set("connect");
    status.set(null);
    const message = await store.connect(form(), { id: savedAtOpen?.id, name: name() });
    working.set(null);
    if (message) status.set({ ok: false, message });
    else store.connectOpen.set(false);
  };

  return (
    <>
      <PaneHeader
        kind={props.kind}
        title={isNew ? `New ${driver.name} connection` : titleOf(savedAtOpen!)}
        detail={inUse() ? `In use now. ${driver.blurb}` : driver.blurb}
      />
      <Scroll class="flex-1">
        <View class="gap-3 px-5 pb-4">
          <Field label="Name" description="How it shows in the list. Empty to use its address.">
            <TextField
              value={name()}
              onChange={name.set}
              onSubmit={connect}
              placeholder={addressOf(draft())}
              testID="connect-name"
              accessibilityLabel="Name"
            />
          </Field>
          <Separator class="my-1" />
          <If when={props.kind === "neo4j" && boltAvailable()}>
            <Field label="Protocol" description={protocol() === "bolt" ? PROTOCOL_HINT.bolt : PROTOCOL_HINT.http}>
              <View class="flex-row">
                <Segmented
                  label="Protocol"
                  class="w-56"
                  value={protocol()}
                  options={PROTOCOLS}
                  onChange={(p) => setValue("url", withProtocol(value("url"), p))}
                  testID="connect-protocol"
                />
              </View>
            </Field>
          </If>
          <Each of={driver.rows}>
            {(row) => (
              <View class="flex-row gap-3">
                <Each of={row()} key={(f) => f.key}>
                  {(f) => (
                    <Field label={f().label} description={describe(f())} class="flex-1">
                      <TextField
                        value={value(f().key)}
                        onChange={(v) => setValue(f().key, v)}
                        onSubmit={connect}
                        verbatim
                        mono={f().mono}
                        autoComplete={f().autoComplete}
                        testID={f().testID}
                        accessibilityLabel={f().label}
                      />
                    </Field>
                  )}
                </Each>
              </View>
            )}
          </Each>
          <If when={driver.awsSecret}>
            <View class="flex-row gap-3">
              <Field label="Secret access key" description="Kept only while Petal runs, never saved." class="flex-1">
                <TextField
                  value={splitSecret(password()).secret}
                  onChange={(v) => {
                    password.set(joinSecret(v, splitSecret(password()).sessionToken));
                    status.set(null);
                  }}
                  onSubmit={connect}
                  masked
                  verbatim
                  testID="connect-password"
                  accessibilityLabel="Secret access key"
                />
              </Field>
              <Field label="Session token" description="For temporary credentials only." class="flex-1">
                <TextField
                  value={splitSecret(password()).sessionToken}
                  onChange={(v) => {
                    password.set(joinSecret(splitSecret(password()).secret, v));
                    status.set(null);
                  }}
                  onSubmit={connect}
                  masked
                  verbatim
                  testID="connect-session-token"
                  accessibilityLabel="Session token"
                />
              </Field>
            </View>
          </If>
          <If when={driver.password && !driver.awsSecret}>
            <Field label="Password" description="Kept only while Petal runs, never saved.">
              <TextField
                value={password()}
                onChange={(v) => {
                  password.set(v);
                  status.set(null);
                }}
                onSubmit={connect}
                masked
                autoComplete="current-password"
                testID="connect-password"
                accessibilityLabel="Password"
              />
            </Field>
          </If>
          <If when={props.kind === "hawdb" && store.hawDb() !== "ready"}>
            <HawDbDownload onError={(message) => status.set({ ok: false, message })} />
          </If>
          <If when={props.kind === "hawdb"}>
            <Switch label="Load the demo graph into a new, empty database" checked={loadDemo()} onChange={loadDemo.set} testID="connect-load-demo" />
          </If>
          <If when={status()}>
            {(s) => (
              <View
                class={`flex-row items-start gap-2 rounded-md p-2.5 ${s().ok ? "bg-success/10" : "bg-destructive/10"}`}
                testID={s().ok ? "connect-ok" : "connect-error"}
              >
                <Icon name={s().ok ? "check" : "alert"} size={14} tone={s().ok ? "success" : "destructive"} />
                <Text class={`flex-1 text-xs ${s().ok ? "text-success" : "text-destructive"}`}>{s().message}</Text>
              </View>
            )}
          </If>
        </View>
      </Scroll>
      <View class="flex-row items-center justify-between gap-2 border-t border-border px-5 py-3">
        <If when={savedAtOpen} else={<View />}>
          {(saved) => (
            <Button
              variant="ghost"
              icon="trash"
              label="Delete"
              onPress={() => {
                store.deleteConnection(saved().id);
                store.notify(`Deleted ${titleOf(saved())}.`);
                props.onDeleted();
              }}
              testID="connect-delete"
            />
          )}
        </If>
        <View class="flex-row gap-2">
          <Button variant="outline" label={working() === "test" ? "Testing…" : "Test"} disabled={!!working()} onPress={test} testID="connect-test" />
          <Button variant="outline" label="Save" disabled={!!working()} onPress={save} testID="connect-save" />
          <Button
            variant="primary"
            label={working() === "connect" ? "Connecting…" : props.kind === "hawdb" ? "Open" : "Connect"}
            disabled={!!working()}
            onPress={connect}
            testID="connect-submit"
          />
        </View>
      </View>
    </>
  );
}
