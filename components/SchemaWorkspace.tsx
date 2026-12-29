import { colorScheme, computed, effect, resource, Scroll, signal, Text, View } from "nsh";
import { createGraphController, GraphView, type GraphData } from "nsh-graph";
import type { SchemaPattern, SearchSpec } from "../graph/source";
import { rdfName } from "../graph/sparql";
import { useStore } from "../store/app";
import { paletteColor } from "../store/perspective";
import { coverage } from "../store/schemaProperties";
import { Button, Icon, IconButton, Row, SectionTitle, Segmented, Spinner, Swatch, TextField } from "../ui";

type Catalog = "label" | "relationship";
type Selection = { kind: Catalog; name: string };

const patternKey = (p: SchemaPattern) => JSON.stringify([p.from, p.type, p.to]);

export function SchemaWorkspace() {
  const store = useStore();
  const graph = createGraphController();
  const filter = signal("");
  const catalog = signal<Catalog>("label");
  const selection = signal<Selection | null>(null);
  const rdf = () => store.source().language === "SPARQL";
  const labelsTitle = () => (rdf() ? "Classes" : "Labels");
  const typesTitle = () => (rdf() ? "Predicates" : "Edge types");
  const patterns = computed(() => [...new Map(store.schema().patterns.map((p) => [patternKey(p), p])).values()]);
  const labels = computed(() => [...new Set([...store.schema().labels.map((l) => l.name), ...patterns().flatMap((p) => [p.from, p.to])])]);
  const types = computed(() => [...new Set([...store.schema().relTypes.map((t) => t.name), ...patterns().map((p) => p.type)])]);
  const entries = computed(() => {
    const isLabel = catalog() === "label";
    const counts = new Map((isLabel ? store.schema().labels : store.schema().relTypes).map((entry) => [entry.name, entry.count]));
    const term = filter().trim().toLowerCase();
    return (isLabel ? labels() : types()).filter((name) => name.toLowerCase().includes(term)).map((name) => ({ name, count: counts.get(name) }));
  });
  const color = (name: string) => paletteColor(store.perspective.style(name).color, colorScheme());
  const data = computed<GraphData<string, SchemaPattern>>(() => ({
    nodes: labels().map((name) => ({ id: name, data: name, caption: schemaCaption(name, rdf()), color: color(name), size: 22 })),
    edges: patterns().map((p) => ({ id: patternKey(p), from: p.from, to: p.to, caption: schemaCaption(p.type, rdf()), data: p })),
  }));
  const details = computed(() => {
    const selected = selection();
    if (!selected || !(selected.kind === "label" ? labels() : types()).includes(selected.name)) return null;
    const { kind, name } = selected;
    const links = patterns().filter((p) => (kind === "label" ? p.from === name || p.to === name : p.type === name));
    return { kind, name, links };
  });

  effect(() => {
    store.source();
    filter.set("");
    catalog.set("label");
    graph.clearSelection();
    selection.set(null);
  });

  function browse(spec: SearchSpec) {
    store.setMode("explore");
    void store.search(spec);
  }

  function select(kind: Catalog, name: string) {
    if (kind === "label") graph.select(name);
    else {
      const edge = patterns().find((p) => p.type === name);
      if (edge) graph.selectEdge(patternKey(edge));
      else graph.clearSelection();
    }
    selection.set({ kind, name });
  }

  return (
    <View class="min-w-0 flex-1 bg-background" testID="schema-workspace">
      <View class="min-h-16 flex-row items-center justify-between gap-3 border-b border-border px-4 py-2">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-base font-semibold text-foreground">Schema</Text>
          <Text class="text-xs text-muted-foreground tabular-nums">
            {`${labels().length} ${labelsTitle().toLowerCase()}, ${types().length} ${rdf() ? "predicates" : "relationship types"}, ${patterns().length} patterns`}
          </Text>
        </View>
        <Button
          size="sm"
          variant="outline"
          icon="relayout"
          label={store.schemaRefreshing() ? "Refreshing…" : "Refresh schema"}
          disabled={store.connection() === "connecting" || store.schemaRefreshing()}
          onPress={() => store.refreshSchema()}
          testID="schema-refresh"
        />
      </View>
      <If when={store.schemaRefreshError() ?? store.connectionError()}>
        {(error) => (
          <View class="flex-row items-center gap-2 border-b border-border px-4 py-2">
            <Icon name="alert" size={14} tone="destructive" />
            <Text class="flex-1 text-sm text-destructive" testID="schema-error">{error()}</Text>
          </View>
        )}
      </If>
      <View class="min-h-0 flex-1 flex-row">
        <View class="w-[240px] shrink-0 gap-2 border-r border-border bg-sidebar p-3">
          <Segmented<Catalog>
            label="Schema catalog"
            value={catalog()}
            options={[{ value: "label", label: labelsTitle() }, { value: "relationship", label: typesTitle() }]}
            onChange={(kind) => catalog.set(kind)}
            testID="schema-catalog"
          />
          <TextField size="sm" value={filter()} onChange={filter.set} placeholder="Filter by name" accessibilityLabel="Filter schema" testID="schema-filter" />
          <Scroll class="flex-1">
            <Each of={entries()} key={(entry) => entry.name}>
              {(entry) => (
                <Row
                  selected={selection()?.kind === catalog() && selection()?.name === entry().name}
                  onPress={() => select(catalog(), entry().name)}
                  accessibilityLabel={entry().name}
                  testID={`schema-entry-${entry().name}`}
                >
                  <If when={catalog() === "label"} else={<Icon name="link" size={12} tone="muted-foreground" />}>
                    <Swatch color={color(entry().name)} size={9} />
                  </If>
                  <Text class="flex-1 truncate text-xs font-medium text-foreground">{schemaCaption(entry().name, rdf())}</Text>
                  <If when={entry().count !== undefined}>
                    <Text class="text-xs text-muted-foreground tabular-nums">{entry().count?.toLocaleString()}</Text>
                  </If>
                </Row>
              )}
            </Each>
            <If when={entries().length === 0 && store.connection() === "ready"}>
              <Text class="px-2 py-3 text-xs text-muted-foreground">{filter().trim() ? "No matching names" : "No entries available"}</Text>
            </If>
          </Scroll>
        </View>
        <View class="min-w-0 flex-1">
          <View class="relative min-h-0 flex-1">
            <GraphView<string, SchemaPattern>
              data={data()}
              controller={graph}
              multiSelect={false}
              edgeLabels
              onSelectionChange={(target) => {
                if (target?.kind === "node") selection.set({ kind: "label", name: target.node.id });
                else if (target?.kind === "edge" && target.edge.data) selection.set({ kind: "relationship", name: target.edge.data.type });
                else selection.set(null);
              }}
              onNodeActivate={(node) => browse({ kind: "pattern", nodes: [{ label: node.id }], rels: [] })}
              style={{ flex: 1 }}
              accessibilityLabel="Schema diagram"
              testID="schema-graph"
            />
            <If when={data().nodes.length > 0} else={
              <View class="absolute inset-0 items-center justify-center gap-2" style={{ pointerEvents: "none" }}>
                <If when={store.connection() === "connecting"}><Spinner class="size-5 text-muted-foreground" /></If>
                <Text class="text-sm text-muted-foreground">{store.connection() === "connecting" ? "Reading schema…" : "No graph structure to display"}</Text>
              </View>
            }>
              <View class="absolute right-3 top-3 flex-row gap-1 rounded-md border border-border bg-background p-1">
                <IconButton icon="zoomOut" label="Zoom out" onPress={() => graph.zoomOut()} />
                <IconButton icon="zoomIn" label="Zoom in" onPress={() => graph.zoomIn()} />
                <IconButton icon="fit" label="Fit schema diagram" onPress={() => graph.fit()} testID="schema-fit" />
              </View>
            </If>
          </View>
          <If when={details()}>
            {(entry) => (
              <View class="gap-1 border-t border-border px-4 py-2" testID="schema-details">
                <View class="flex-row items-center justify-between gap-3">
                  <Text class="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{entry().name}</Text>
                  <Button
                    size="sm"
                    variant="primary"
                    icon="arrowOut"
                    label={entry().kind === "label" ? "Explore nodes" : "Explore relationships"}
                    onPress={() => {
                      const { name, kind } = entry();
                      browse(kind === "label" ? { kind: "pattern", nodes: [{ label: name }], rels: [] } : { kind: "pattern", nodes: [{}, {}], rels: [{ type: name }] });
                    }}
                    testID="schema-browse"
                  />
                </View>
                <SchemaProperties kind={entry().kind} name={entry().name} />
                <SectionTitle title="Relationship patterns" detail={String(entry().links.length)} />
                <If when={entry().links.length > 0} else={<Text class="pb-2 text-xs text-muted-foreground">No known patterns</Text>}>
                  <Scroll class="max-h-28">
                    <Each of={entry().links} key={patternKey}>
                      {(p) => (
                        <Row
                          onPress={() => browse({ kind: "pattern", nodes: [{ label: p().from }, { label: p().to }], rels: [{ type: p().type, direction: "out" }] })}
                          testID="schema-pattern"
                        >
                          <Swatch color={color(p().from)} size={8} />
                          <Text class="truncate text-xs text-foreground">{schemaCaption(p().from, rdf())}</Text>
                          <Text class="min-w-0 truncate font-mono text-xs text-muted-foreground">{`— ${schemaCaption(p().type, rdf())} →`}</Text>
                          <Swatch color={color(p().to)} size={8} />
                          <Text class="min-w-0 truncate text-xs text-foreground">{schemaCaption(p().to, rdf())}</Text>
                        </Row>
                      )}
                    </Each>
                  </Scroll>
                </If>
              </View>
            )}
          </If>
        </View>
      </View>
    </View>
  );
}

/** The properties of a label's nodes or a type's relationships, with their value types, from a sample. */
function SchemaProperties(props: { kind: Catalog; name: string }) {
  const store = useStore();
  const sample = resource(
    () => ({ kind: props.kind, name: props.name, source: store.source() }),
    (of) => store.sampleProperties(of.kind, of.name),
  );
  return (
    <View testID="schema-properties">
      <SectionTitle
        title="Properties"
        detail={sample() ? `${sample()!.properties.length}, from ${sample()!.sampled} sampled` : undefined}
        action={sample.loading() ? <Spinner size="xs" class="text-muted-foreground" /> : undefined}
      />
      <If when={sample.error() !== undefined}>
        <Text class="pb-1 text-xs text-destructive">Couldn't read a sample to list the properties.</Text>
      </If>
      <If when={sample() && sample()!.properties.length === 0}>
        <Text class="pb-1 text-xs text-muted-foreground">{sample()!.sampled ? "No properties in the sample." : "Nothing to sample."}</Text>
      </If>
      <If when={sample() && sample()!.properties.length > 0}>
        <Scroll class="max-h-32">
          <Each of={sample()!.properties} key={(p) => p.key}>
            {(p) => (
              <View class="min-h-6 flex-row items-center gap-3 px-2" testID={`schema-property-${p().key}`}>
                <Text class="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{p().key}</Text>
                <Text class="text-xs text-muted-foreground">{p().kinds.join(" or ")}</Text>
                <Text class="w-20 text-right text-xs text-muted-foreground tabular-nums">{coverage(p(), sample()!.sampled)}</Text>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}

function schemaCaption(name: string, rdf: boolean): string {
  return rdf ? rdfName(name) : name;
}
