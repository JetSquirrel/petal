/** The sidebar's database catalog and controls for the scene's appearance. */
import { computed, Scroll, Text, View, colorScheme } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { useStore } from "../store/app";
import { paletteColor, PALETTE_SIZE, type SizeChoice } from "../store/perspective";
import { sceneCounts } from "../store/sceneGraph";
import { Button as TriggerButton } from "nsh-ui";
import { Button, Icon, IconButton, Popover, Row, SectionTitle, Segmented, Switch, Swatch } from "../ui";
import { QueryHistory } from "./QueryHistory";

const fmt = (n: number | undefined) => (n === undefined ? "" : n >= 10_000 ? `${Math.round(n / 1000)}k` : n.toLocaleString());
const SIDEBAR_TABS = [
  { id: "overview", label: "Overview", icon: "database" },
  { id: "history", label: "History", icon: "clock" },
  { id: "styles", label: "Styles", icon: "sliders" },
] as const;
export type SidebarTab = (typeof SIDEBAR_TABS)[number]["id"];

export function PerspectivePanel(props: { floating: boolean; tab: SidebarTab; onTabChange: (tab: SidebarTab) => void }) {
  const store = useStore();
  const counts = computed(() => sceneCounts(store.scene.nodes(), store.scene.rels(), store.perspective));

  const categories = computed(() => {
    const schemaLabels = store.schema().labels;
    const names = new Set(schemaLabels.map((l) => l.name));
    const extra = store.perspective
      .state()
      .order.filter((l) => !names.has(l) && counts().categories.has(l))
      .map((name) => ({ name, count: undefined as number | undefined }));
    return [...schemaLabels, ...extra];
  });

  const types = computed(() => {
    const known = store.schema().relTypes;
    const names = new Set(known.map((t) => t.name));
    const extra = [...counts().types.keys()].filter((t) => !names.has(t)).map((name) => ({ name, count: undefined as number | undefined }));
    return [...known, ...extra];
  });

  return (
    <View
      class={`w-64 border-r border-sidebar-border bg-sidebar ${props.floating ? "absolute bottom-0 left-0 top-0 shadow-xl" : ""}`}
      style={{ zIndex: props.floating ? 1 : 0 }}
      testID="perspective"
    >
      <Tabs orientation="horizontal" accessibilityLabel="Sidebar tabs" class="flex-row border-b border-sidebar-border px-1" indicatorClass="bottom-0 h-0.5 bg-sidebar-primary mx-1">
        <Each of={SIDEBAR_TABS} key={(tab) => tab.id}>
          {(tab) => (
            <Tab
              class="h-10 flex-1 flex-row items-center justify-center gap-1 rounded-t-md px-1 hover:bg-sidebar-accent/60 focus-visible:ring-2 ring-sidebar-ring transition-colors"
              selected={props.tab === tab().id}
              onPress={() => props.onTabChange(tab().id)}
              testID={`sidebar-tab-${tab().id}`}
            >
              <Icon name={tab().icon} size={13} tone={props.tab === tab().id ? "primary" : "muted-foreground"} />
              <Text class={`text-xs font-medium ${props.tab === tab().id ? "text-sidebar-primary" : "text-muted-foreground"}`}>{tab().label}</Text>
            </Tab>
          )}
        </Each>
      </Tabs>
      <If when={props.tab === "overview"}>
        <Scroll class="flex-1">
          <View class="gap-3 p-3" role="tabpanel" accessibilityLabel="Database overview" testID="sidebar-overview">
            <DatabaseSummary />
            <View class="gap-1">
              <SectionTitle title={store.source().language === "SPARQL" ? "Classes" : "Node labels"} detail={String(categories().length)} />
              <If when={categories().length === 0}>
                <Text class="px-2 text-xs text-muted-foreground">{store.connection() === "connecting" ? "Reading the schema…" : "No labels available."}</Text>
              </If>
              <Each of={categories()} key={(c) => c.name}>
                {(c) => <CatalogRow kind="node" name={c().name} total={c().count} inScene={counts().categories.get(c().name) ?? 0} />}
              </Each>
            </View>
            <View class="gap-1">
              <SectionTitle title={store.source().language === "SPARQL" ? "Predicates" : "Relationship types"} detail={String(types().length)} />
              <If when={types().length === 0 && store.connection() === "ready"}>
                <Text class="px-2 text-xs text-muted-foreground">No relationships available.</Text>
              </If>
              <Each of={types()} key={(t) => t.name}>
                {(t) => <CatalogRow kind="relationship" name={t().name} total={t().count} inScene={counts().types.get(t().name) ?? 0} />}
              </Each>
            </View>
          </View>
        </Scroll>
      </If>
      <If when={props.tab === "history"}>
        <QueryHistory />
      </If>
      <If when={props.tab === "styles"}>
        <Scroll class="flex-1">
          <View class="gap-3 p-3" role="tabpanel" accessibilityLabel="Graph styles" testID="sidebar-styles">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-sm font-semibold text-sidebar-foreground">Graph styles</Text>
              <IconButton size="sm" icon="relayout" label="Reset category styles and visibility" onPress={() => store.perspective.resetStyles()} testID="sidebar-reset-styles" />
            </View>
            <View class="gap-1">
              <SectionTitle title="Node appearance" />
              <If when={categories().length === 0}>
                <Text class="px-2 text-xs text-muted-foreground">No categories to style.</Text>
              </If>
              <Each of={categories()} key={(c) => c.name}>{(c) => <CategoryStyleRow name={c().name} />}</Each>
            </View>
            <View class="gap-1 border-t border-sidebar-border pt-2">
              <SectionTitle title="Relationships" />
              <Switch label="Show relationship labels" checked={store.settings().edgeLabels} onChange={(edgeLabels) => store.updateSettings({ edgeLabels })} class="min-h-8 px-2" testID="sidebar-edge-labels" />
              <Each of={types()} key={(t) => t.name}>{(t) => <RelationshipStyleRow name={t().name} />}</Each>
            </View>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

function DatabaseSummary() {
  const store = useStore();
  const status = () => store.connection() === "ready" ? (store.source().language ?? "Search phrases")
    : store.connection() === "connecting" ? "Connecting…" : "Disconnected";
  return (
    <View class="gap-1 border-b border-sidebar-border pb-3">
      <View class="flex-row items-center gap-2">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="line-clamp-1 text-sm font-semibold text-sidebar-foreground">{store.source().label}</Text>
          <View class="flex-row items-center gap-1.5">
            <View class={`size-1.5 rounded-full ${store.connection() === "ready" ? "bg-success" : "bg-muted-foreground"}`} />
            <Text class="text-xs text-muted-foreground">{status()}</Text>
          </View>
        </View>
        <IconButton
          size="sm" icon="relayout" label="Refresh database schema"
          disabled={store.connection() === "connecting" || store.schemaRefreshing()}
          onPress={() => store.refreshSchema()} testID="sidebar-refresh-schema"
        />
      </View>
      <If when={store.schemaRefreshing()}><Text class="text-xs text-muted-foreground">Refreshing schema…</Text></If>
      <If when={store.schemaRefreshError() ?? store.connectionError()}>
        {(error) => <Text class="text-xs text-destructive">{error()}</Text>}
      </If>
    </View>
  );
}

/** A row's count: how many are in the scene out of how many the database holds. */
function Count(props: { inScene: number; total?: number }) {
  const count = () => {
    if (!props.inScene) return fmt(props.total);
    const visible = fmt(props.inScene);
    return props.total === undefined ? visible : `${visible} / ${fmt(props.total)}`;
  };
  return (
    <Text class="text-xs text-muted-foreground tabular-nums">{count()}</Text>
  );
}

/** The eye at a row's end: quiet when the entry is shown, so the hidden ones stand out. */
function EyeButton(props: { name: string; hidden: boolean; onPress: () => void; testID: string }) {
  return (
    <IconButton
      size="sm"
      icon={props.hidden ? "eyeOff" : "eye"}
      tone={props.hidden ? "foreground" : "muted-foreground"}
      label={props.hidden ? `Show ${props.name}` : `Hide ${props.name}`}
      onPress={props.onPress}
      testID={props.testID}
    />
  );
}

function CatalogRow(props: { kind: "node" | "relationship"; name: string; total?: number; inScene: number }) {
  const store = useStore();
  const label = () => props.kind === "node";
  const query = () => {
    store.setMode("explore");
    return label()
      ? store.search({ kind: "pattern", nodes: [{ label: props.name }], rels: [] }, props.name)
      : store.search({ kind: "pattern", nodes: [{}, {}], rels: [{ type: props.name }] }, props.name);
  };
  return (
    <Row onPress={query} accessibilityLabel={`Add ${props.name} ${label() ? "nodes" : "relationships"}`} testID={`${label() ? "category" : "type"}-add-${props.name}`}>
      <If when={label()} else={<Icon name="arrowOut" size={12} tone="muted-foreground" />}>
        <Swatch color={paletteColor(store.perspective.style(props.name).color, colorScheme())} size={10} />
      </If>
      <Text class={`min-w-0 flex-1 line-clamp-1 text-sidebar-foreground ${label() ? "text-sm" : "font-mono text-xs"}`}>{props.name}</Text>
      <Count inScene={props.inScene} total={props.total} />
      <Icon name="plus" size={13} tone="muted-foreground" />
    </Row>
  );
}

function RelationshipStyleRow(props: { name: string }) {
  const store = useStore();
  const hidden = () => store.perspective.state().hiddenTypes.includes(props.name);
  return (
    <View class="flex-row items-center gap-0.5">
      <View class="min-h-8 flex-1 flex-row items-center gap-2 px-2">
        <Icon name="arrowOut" size={12} tone="muted-foreground" />
        <Text class={`flex-1 font-mono text-xs ${hidden() ? "text-muted-foreground line-through" : "text-sidebar-foreground"} line-clamp-1`}>
          {props.name}
        </Text>
      </View>
      <EyeButton name={props.name} hidden={hidden()} onPress={() => store.perspective.toggleType(props.name)} testID={`type-eye-${props.name}`} />
    </View>
  );
}

function CategoryStyleRow(props: { name: string }) {
  const store = useStore();
  const style = () => store.perspective.style(props.name);
  const color = () => paletteColor(style().color, colorScheme());
  return (
    <View class="flex-row items-center gap-0.5">
      <Popover
        testID={`category-${props.name}`}
        trigger={
          // nsh-ui's own Button: its popover doesn't hear presses on another pressable, such as a Row.
          <TriggerButton variant="ghost" class="flex-1 justify-start gap-2 px-2" accessibilityLabel={`${props.name}: style`}>
            <Swatch color={color()} size={12} />
            <View class="min-w-0 flex-1">
              <Text class={`text-sm font-normal ${style().hidden ? "text-muted-foreground line-through" : "text-sidebar-foreground"} line-clamp-1`}>
                {props.name}
              </Text>
            </View>
            <Icon name="chevronRight" size={13} tone="muted-foreground" />
          </TriggerButton>
        }
      >
        <CategoryEditor name={props.name} />
      </Popover>
      <EyeButton
        name={props.name}
        hidden={!!style().hidden}
        onPress={() => store.perspective.setStyle(props.name, { hidden: !style().hidden })}
        testID={`category-eye-${props.name}`}
      />
    </View>
  );
}

const SIZES: { value: SizeChoice; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "small", label: "S" },
  { value: "medium", label: "M" },
  { value: "large", label: "L" },
];

function CategoryEditor(props: { name: string }) {
  const store = useStore();
  const style = () => store.perspective.style(props.name);
  /** The property keys of this category's nodes in the scene, most common first. */
  const keys = computed(() => {
    const seen = new Map<string, number>();
    for (const n of store.scene.nodes().values()) {
      if (store.perspective.categoryOf(n) !== props.name) continue;
      for (const k of Object.keys(n.properties)) seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k).slice(0, 12);
  });
  const slots = [...Array(PALETTE_SIZE).keys(), -1];

  return (
    <>
      <View class="flex-row items-center gap-2">
        <Icon name="tag" size={14} tone="muted-foreground" />
        <Text class="text-sm font-semibold text-popover-foreground">{props.name}</Text>
      </View>

      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">Color</Text>
        <View class="flex-row flex-wrap gap-1.5" role="radiogroup" accessibilityLabel="Color">
          <Each of={slots}>
            {(slot) => (
              <View
                role="radio"
                accessibilityLabel={slot() < 0 ? "Neutral" : `Color ${slot() + 1}`}
                accessibilityState={{ selected: style().color === slot() }}
                onPress={() => store.perspective.setStyle(props.name, { color: slot() })}
                testID={`swatch-${slot()}`}
                class="h-7 w-7 items-center justify-center rounded-full hover:bg-accent"
              >
                <Swatch color={paletteColor(slot(), colorScheme())} size={18} ring={style().color === slot()} />
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">Size</Text>
        <Segmented
          label="Size"
          value={style().size}
          options={SIZES}
          onChange={(size) => store.perspective.setStyle(props.name, { size })}
          testID="size"
        />
      </View>

      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">Caption</Text>
        <If when={keys().length > 0} else={<Text class="text-xs text-muted-foreground">Add {props.name} nodes to the scene to pick a caption.</Text>}>
          <View class="flex-row flex-wrap gap-1">
            <Button
              size="sm"
              variant="outline"
              label="Auto"
              selected={!style().caption}
              onPress={() => store.perspective.setStyle(props.name, { caption: undefined })}
            />
            <Each of={keys()}>
              {(k) => (
                <Button
                  size="sm"
                  variant="outline"
                  label={k()}
                  selected={style().caption === k()}
                  onPress={() => store.perspective.setStyle(props.name, { caption: k() })}
                  testID={`caption-${k()}`}
                />
              )}
            </Each>
          </View>
        </If>
      </View>
    </>
  );
}
