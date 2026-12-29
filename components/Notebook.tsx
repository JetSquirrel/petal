/**
 * Notebook mode: an editor at the top runs a query (or a search phrase), and each run becomes a frame below,
 * newest first. A frame shows its result as a graph, a table or the raw rows, says how long it took, and can
 * run again, be edited, bring its result into the scene, fold, or close. Ctrl/⌘ + Enter runs.
 */
import { colorScheme, computed, effect, keymap, platform, Scroll, signal, Text, View, type ViewRef } from "nsh";
import { DataTable, Editor, Tab, Tabs, type EditorDecoration, type EditorRef, type EditorToken } from "nsh/base";
import { createGraphController, GraphView } from "nsh-graph";
import { nodeCaption, valueKind, valueText, type DbNode, type DbRel } from "../graph/model";
import { completionsAt, lineStarts, positionOf, tokenizeQuery, type TokenKind } from "../graph/queryLang";
import type { QueryLanguage, Schema } from "../graph/source";
import { useStore } from "../store/app";
import { cellText, frameSummary, frameTable, tableRecords, type Frame, type FrameView } from "../store/notebook";
import { paletteColor } from "../store/perspective";
import { sceneGraphData } from "../store/sceneGraph";
import { Badge, Button, Icon, IconButton, Popover, Spinner, Surface, TextField } from "../ui";
import { Notice } from "./Scene";

const VIEWS: { value: FrameView; label: string; icon: "graph" | "table" | "code" }[] = [
  { value: "graph", label: "Graph", icon: "graph" },
  { value: "table", label: "Table", icon: "table" },
  { value: "raw", label: "Raw", icon: "code" },
];

/** The rows the Raw view shows; past them it says how many more there are. */
const RAW_ROWS = 500;
const FRAME_HEIGHT = 380;

/** The editor's language name for a source's query language: its comments, brackets and indentation (Petal colors the text itself). */
function editorLanguage(language: QueryLanguage): string | null {
  if (language === "Cypher" || language === "nGQL") return "cypher";
  if (language === "Gremlin") return "groovy";
  return null;
}

/** How the editor colors each kind of Petal's tokens. */
const TOKEN_COLORS: Record<TokenKind, { token: EditorToken; class?: string }> = {
  keyword: { token: "keyword", class: "font-semibold" },
  function: { token: "built" },
  label: { token: "title" },
  property: { token: "attr" },
  string: { token: "string" },
  number: { token: "number" },
  comment: { token: "comment", class: "italic" },
  parameter: { token: "attr", class: "italic" },
};

/** The decorations that color `text` as a query in `language` (a search phrase without one). */
function highlight(text: string, language: QueryLanguage, schema: Schema): EditorDecoration[] {
  const starts = lineStarts(text);
  return tokenizeQuery(text, language, schema).map((t) => ({
    range: { start: positionOf(starts, t.start), end: positionOf(starts, t.end) },
    ...TOKEN_COLORS[t.kind],
  }));
}

/** The property keys of what the scene and the notebook's results hold: what completes after `.`. */
const KEY_SCAN = 2000;
function usePropertyKeys() {
  const store = useStore();
  return computed(() => {
    const keys = new Set<string>();
    let seen = 0;
    const take = (props: Record<string, unknown>) => {
      for (const k of Object.keys(props)) keys.add(k);
    };
    for (const n of store.scene.nodes().values()) {
      if (seen++ > KEY_SCAN) break;
      take(n.properties);
    }
    for (const f of store.notebook.frames()) {
      for (const n of f.result?.nodes ?? []) {
        if (seen++ > KEY_SCAN) break;
        take(n.properties);
      }
      for (const r of f.result?.rels ?? []) {
        if (seen++ > KEY_SCAN) break;
        take(r.properties);
      }
    }
    // What the Schema workspace sampled for the labels and types looked at.
    for (const sample of store.propertySamples().values()) for (const p of sample.properties) keys.add(p.key);
    return [...keys].sort();
  });
}

/**
 * The notebook's code editor: Petal's highlighting for the source's language and, while editable, completion
 * of keywords, functions, the schema's labels and types, and property keys.
 */
function QueryCode(props: {
  value: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  lineNumbers?: boolean;
  minRows?: number;
  maxRows?: number;
  autoFocus?: boolean;
  accessibilityLabel: string;
  testID?: string;
  class?: string;
  ref?: (editor: EditorRef) => void;
}) {
  const store = useStore();
  const keys = usePropertyKeys();
  const language = () => store.source().language;
  const decorations = computed(() => highlight(props.value, language(), store.schema()));
  let editor: EditorRef | undefined;
  // The editor is given its text once, and after that only a text that isn't its own: what it reported is
  // not passed back. NSH's editor takes a `value` it reported earlier for the app's own text until one echo
  // has come back in step, so a burst of typing (or a busy moment) had an early echo undo what was typed
  // since and throw the caret back.
  const initial = props.value;
  let reported = initial;
  effect(() => {
    const value = props.value;
    if (value === reported) return;
    reported = value;
    editor?.setValue(value);
  });
  const triggers = () => (language() === "Gremlin" ? ["."] : language() === "SPARQL" ? ["<"] : language() ? [":", "."] : []);
  return (
    <Editor
      ref={(r) => {
        editor = r;
        props.ref?.(r);
      }}
      value={initial}
      onChange={(e) => {
        reported = e.value;
        props.onChange?.(e.value);
      }}
      readOnly={props.readOnly}
      language={editorLanguage(language())}
      highlighting={false}
      decorations={decorations()}
      placeholder={props.placeholder}
      lineNumbers={props.lineNumbers ?? false}
      folding={false}
      activeLine={false}
      indentGuides={false}
      scrollBeyondLastLine={false}
      minRows={props.minRows ?? 1}
      maxRows={props.maxRows}
      softWrap
      autoFocus={props.autoFocus}
      completion={!props.readOnly}
      completionTriggerCharacters={triggers()}
      onCompletionRequest={(req) => {
        const items = completionsAt(props.value, req.offset, req.queryStart, { language: language(), schema: store.schema(), propertyKeys: keys() });
        // A bare word with nothing typed yet (a space typed after a word) asks for nothing.
        if (req.trigger === "typing" && req.query === "") return editor?.hideCompletions();
        editor?.presentCompletions(req.id, items);
      }}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      class={props.class}
    />
  );
}

/** The prompts beside the editors, in the editor's own font size and row height, so they sit on its first line. */
const PROMPT = { fontSize: 13, lineHeight: 20 };

const runKeys = (e: { key: string; modifiers: { control: boolean; platform: boolean } }) => e.key === "Enter" && (e.modifiers.control || e.modifiers.platform);

const TAB_STYLE = "shrink-0 flex-row items-center justify-center gap-1.5 px-2.5 hover:bg-accent/60 focus-visible:ring-2 ring-ring transition-colors";

export function Notebook() {
  const store = useStore();
  const nb = store.notebook;
  return (
    <View class="relative min-w-0 flex-1 bg-background" testID="notebook">
      <NotebookTabs />
      <Scroll class="flex-1">
        <View class="w-full max-w-[1280px] gap-3 self-center px-4 pb-4 pt-3" role="tabpanel">
          <QueryEditor />
          <View class="h-8 flex-row items-center justify-between border-b border-border">
            <Text class="text-sm font-semibold text-foreground">Results</Text>
            <If when={nb.activeTab() === null && nb.frames().length > 1}>
              <Button size="sm" variant="ghost" icon="trash" label="Clear results" onPress={() => nb.clear()} testID="notebook-clear" />
            </If>
          </View>
          <If when={nb.visibleFrames().length === 0}>
            <EmptyNotebook />
          </If>
          <Each of={nb.visibleFrames()} key={(f) => f.id}>
            {(f, i) => <FrameCard frame={f()} index={i()} />}
          </Each>
        </View>
      </Scroll>
      <View class="absolute left-0 right-0 top-12 items-center" style={{ pointerEvents: "box-none" }}>
        <Notice />
      </View>
    </View>
  );
}

function NotebookTabs() {
  const store = useStore();
  const nb = store.notebook;
  return (
    <View class="h-10 flex-row items-center border-b border-border bg-muted/40 px-2">
      <Scroll horizontal scrollbar={false} class="min-w-0 flex-1">
        <Tabs orientation="horizontal" accessibilityLabel="Notebook tabs" class="flex-row items-center" indicatorClass="bottom-0 h-0.5 bg-primary">
          <Tab selected={nb.activeTab() === null} onPress={() => nb.activeTab.set(null)} class={`h-9 ${TAB_STYLE}`} testID="notebook-history">
            <Icon name="clock" size={14} tone={nb.activeTab() === null ? "primary" : "muted-foreground"} />
            <Text class={`text-sm font-medium ${nb.activeTab() === null ? "text-primary" : "text-muted-foreground"}`}>All runs</Text>
          </Tab>
          <Each of={nb.tabs()} key={(tab) => tab.id}>
            {(tab) => <NotebookQueryTab id={tab().id} />}
          </Each>
        </Tabs>
      </Scroll>
      <IconButton size="sm" icon="plus" label="New query tab" onPress={() => nb.addTab()} testID="notebook-tab-new" />
      <View class="mx-1 h-4 w-px bg-border" />
      <IconButton size="sm" icon="folder" label="Open notebook…" onPress={() => store.openNotebook()} testID="notebook-open" />
      <IconButton size="sm" icon="download" label="Save notebook" disabled={nb.frames().length === 0} onPress={() => store.saveNotebook()} testID="notebook-save" />
    </View>
  );
}

function NotebookQueryTab(props: { id: number }) {
  const nb = useStore().notebook;
  const selected = () => nb.activeTab() === props.id;
  const ref = signal<ViewRef | null>(null);
  effect(() => {
    if (selected()) ref()?.reveal({ horizontal: "nearest", animated: false });
  });
  return (
    <View ref={(view) => ref.set(view)} class="shrink-0 flex-row items-center">
      <Tab selected={selected()} onPress={() => nb.activeTab.set(props.id)} class={`h-9 ${TAB_STYLE}`} testID={`notebook-tab-${props.id}`}>
        <Text class={`text-sm font-medium ${selected() ? "text-primary" : "text-muted-foreground"}`}>Query {props.id}</Text>
      </Tab>
      <IconButton size="sm" icon="x" tone="muted-foreground" label={`Close Query ${props.id}`} onPress={() => nb.closeTab(props.id)} testID={`notebook-tab-close-${props.id}`} />
    </View>
  );
}

function QueryEditor() {
  const store = useStore();
  let editor: EditorRef | undefined;
  const nb = store.notebook;
  const language = () => store.source().language;
  const hint = () => (language() ? `Enter a ${language()} query or a search phrase` : "Search for a label, a pattern, or words");
  return (
    <View class="overflow-hidden rounded-lg border border-border bg-card" testID="notebook-editor">
      <View class="flex-row items-center gap-2 border-b border-border bg-muted/30 px-3 py-1.5">
        <Icon name="code" size={14} tone="muted-foreground" />
        <Text class="flex-1 text-xs font-medium text-muted-foreground">{language() ?? "Search phrase"}</Text>
        <Text class="text-xs text-muted-foreground">{keymap.label("mod+enter")}</Text>
        <SaveQuery text={nb.activeDraft()} />
        <Button size="sm" variant="primary" icon="play" label="Run" disabled={!nb.activeDraft().trim()} onPress={() => nb.runDraft()} testID="notebook-run" />
      </View>
      <View
        class="cursor-text px-3 py-2"
        // The editor itself takes presses only on its lines: the space around and below them is this view's.
        onPress={() => editor?.focus()}
        focusable={false}
        captureKeys={["mod+enter"]}
        onKeyDown={(e) => {
          if (runKeys(e)) nb.runDraft();
        }}
      >
        <QueryCode
          ref={(r) => (editor = r)}
          value={nb.activeDraft()}
          onChange={nb.editDraft}
          placeholder={hint()}
          lineNumbers={nb.activeDraft().includes("\n")}
          minRows={3}
          maxRows={12}
          accessibilityLabel="Query"
          testID="notebook-input"
          class="flex-1"
        />
      </View>
    </View>
  );
}

/** Keeps the editor's query under a name, in the sidebar's saved queries for this database. */
function SaveQuery(props: { text: string }) {
  const store = useStore();
  const open = signal(false);
  const name = signal("");
  const error = signal<string | null>(null);
  const save = () => {
    const e = store.savedQueries.save(name(), props.text);
    error.set(e);
    if (e) return;
    store.notify(`Saved the query as “${name().trim()}”.`);
    name.set("");
    open.set(false);
  };
  return (
    <Popover
      open={open()}
      onOpenChange={(o) => {
        open.set(o);
        if (o) error.set(null);
      }}
      placement="bottom"
      align="end"
      width={280}
      testID="query-save"
      trigger={<IconButton size="sm" icon="bookmark" label="Save this query" disabled={!props.text.trim()} selected={open()} testID="query-save-open" />}
    >
      <View class="gap-2">
        <Text class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Save this query</Text>
        <View class="flex-row gap-1.5">
          <TextField
            size="sm"
            value={name()}
            onChange={(v) => {
              name.set(v);
              error.set(null);
            }}
            onSubmit={save}
            placeholder="Name"
            accessibilityLabel="Query name"
            class="flex-1"
            testID="query-save-name"
          />
          <Button size="sm" variant="primary" label="Save" disabled={!name().trim() || !props.text.trim()} onPress={save} testID="query-save-confirm" />
        </View>
        <If when={error()}>{(e) => <Text class="text-xs text-destructive" testID="query-save-error">{e()}</Text>}</If>
        <If when={!error() && store.savedQueries.named(name()) !== undefined}>
          <Text class="text-xs text-muted-foreground">Saving replaces the query of that name.</Text>
        </If>
        <Text class="text-xs text-muted-foreground">Saved queries are in the sidebar, under History.</Text>
      </View>
    </Popover>
  );
}

/** Writes a frame's rows to a file in Downloads (the clipboard on the web). */
function ExportRows(props: { frame: Frame; tid: (part: string) => string }) {
  const store = useStore();
  const open = signal(false);
  const run = (format: "csv" | "json") => {
    open.set(false);
    void store.exportFrame(props.frame, format);
  };
  return (
    <Popover
      open={open()}
      onOpenChange={open.set}
      placement="bottom"
      align="end"
      width={220}
      testID={props.tid("export")}
      trigger={<IconButton size="sm" icon="download" label="Export the rows" selected={open()} testID={props.tid("export-open")} />}
    >
      <View class="gap-2">
        <View class="flex-row gap-1.5">
          <Button size="sm" variant="outline" label="CSV" onPress={() => run("csv")} class="flex-1" testID={props.tid("export-csv")} />
          <Button size="sm" variant="outline" label="JSON" onPress={() => run("json")} class="flex-1" testID={props.tid("export-json")} />
        </View>
        <Text class="text-xs text-muted-foreground">
          {store.filesAvailable() ? "Every row the query returned, to a file in Downloads." : "Every row the query returned, to the clipboard."}
        </Text>
      </View>
    </Popover>
  );
}

function EmptyNotebook() {
  const store = useStore();
  const nb = store.notebook;
  const examples = computed(() => {
    const s = store.schema();
    const out: string[] = [];
    if (store.source().language === "Cypher") out.push("MATCH (n) RETURN labels(n) AS label, count(*) AS nodes ORDER BY nodes DESC");
    if (store.source().language === "SPARQL") out.push("SELECT ?s ?p ?o WHERE { ?s ?p ?o } LIMIT 25");
    out.push(...s.labels.slice(0, 2).map((l) => l.name));
    for (const p of s.patterns.slice(0, 2)) out.push(`${p.from} ${p.type} ${p.to}`);
    return out;
  });
  return (
    <View class="items-center gap-3 px-6 py-9" testID="notebook-empty">
      <Icon name="graph" size={24} tone="muted-foreground" />
      <Text class="text-sm font-semibold text-foreground">No results yet</Text>
      <View class="flex-row flex-wrap justify-center gap-2">
        <Each of={examples()}>
          {(text) => <Button size="sm" variant="outline" icon="play" label={text()} onPress={() => {
            if (nb.activeTab() === null) void nb.run(text());
            else nb.runDraft(text());
          }} testID={`notebook-example-${text()}`} />}
        </Each>
      </View>
    </View>
  );
}

function FrameCard(props: { frame: Frame; index: number }) {
  const store = useStore();
  const nb = store.notebook;
  const f = () => props.frame;
  const editing = signal(false);
  const text = signal(f().text);
  const tid = (part: string) => `frame-${props.index}-${part}`;

  const startEdit = () => {
    text.set(f().text);
    editing.set(true);
  };
  const runEdited = () => {
    editing.set(false);
    void nb.rerun(f().id, text());
  };

  return (
    <Surface flat class="overflow-hidden p-0" testID={`frame-${props.index}`}>
      <View class={`flex-row gap-2 border-b border-border bg-muted/40 px-3 py-2 ${editing() || f().text.includes("\n") ? "items-start" : "items-center"}`}>
        <Text class="font-mono text-muted-foreground" style={PROMPT}>$</Text>
        <If
          when={editing()}
          else={
            <View class="flex-1" testID={tid("query")}>
              <QueryCode value={f().text} readOnly maxRows={6} accessibilityLabel={`Query: ${f().text}`} testID={tid("code")} class="bg-transparent" />
            </View>
          }
        >
          <View
            class="flex-1 rounded-md border border-ring"
            captureKeys={["mod+enter", "escape"]}
            onKeyDown={(e) => {
              if (runKeys(e)) runEdited();
              else if (e.key === "Escape") editing.set(false);
            }}
          >
            <QueryCode value={text()} onChange={(v) => text.set(v)} maxRows={10} autoFocus accessibilityLabel="Edit the query" testID={tid("edit")} />
          </View>
          <IconButton size="sm" icon="play" label="Run the edited query" onPress={runEdited} testID={tid("run-edited")} />
        </If>
        <View class="flex-row items-center gap-0.5">
          <If when={f().by === "assistant"}>
            <Badge text="Assistant" variant="outline" class="mr-1" />
          </If>
          <If when={!editing()}>
            <IconButton size="sm" icon="pencil" label="Edit the query" onPress={startEdit} testID={tid("edit-start")} />
          </If>
          <IconButton size="sm" icon="relayout" label="Run again" disabled={f().status === "running"} onPress={() => nb.rerun(f().id)} testID={tid("rerun")} />
          <IconButton
            size="sm"
            icon="plus"
            label="Add to the scene"
            disabled={!f().result || f().result!.nodes.length === 0}
            onPress={() => f().result && store.showResult(f().result!)}
            testID={tid("to-scene")}
          />
          <IconButton
            size="sm"
            icon={f().collapsed ? "chevronDown" : "chevronUp"}
            label={f().collapsed ? "Show the result" : "Fold the result"}
            onPress={() => nb.toggleCollapsed(f().id)}
            testID={tid("fold")}
          />
          <View class="mx-0.5 h-4 w-px bg-border" />
          <IconButton size="sm" icon="x" tone="muted-foreground" label="Close the frame" onPress={() => nb.close(f().id)} testID={tid("close")} />
        </View>
      </View>
      <If when={!f().collapsed}>
        <FrameBody frame={f()} tid={tid} />
      </If>
    </Surface>
  );
}

function FrameBody(props: { frame: Frame; tid: (part: string) => string }) {
  const store = useStore();
  const f = () => props.frame;
  // A result with no nodes has no graph: its Graph tab is left out, and a frame still set to it shows the table.
  const hasNodes = () => (f().result?.nodes.length ?? 0) > 0;
  const views = () => (hasNodes() ? VIEWS : VIEWS.filter((v) => v.value !== "graph"));
  const view = (): FrameView => (f().view === "graph" && !hasNodes() ? "table" : f().view);
  return (
    <>
      <If when={f().status === "running"}>
        <View class="flex-row items-center gap-2 px-4 py-6">
          <Spinner size="sm" class="text-muted-foreground" />
          <Text class="text-sm text-muted-foreground">Running…</Text>
        </View>
      </If>
      <If when={f().status === "idle"}>
        <View class="flex-row items-center gap-3 px-4 py-4">
          <Text class="flex-1 text-sm text-muted-foreground">Not run since Petal started.</Text>
          <Button size="sm" variant="outline" icon="play" label="Run" onPress={() => store.notebook.rerun(f().id)} testID={props.tid("run")} />
        </View>
      </If>
      <If when={f().status === "error"}>
        <View class="flex-row items-start gap-2 px-4 py-4">
          <Icon name="alert" size={14} tone="destructive" class="mt-0.5" />
          <Text class="flex-1 text-sm text-destructive" testID={props.tid("error")}>
            {f().error ?? "The query failed."}
          </Text>
        </View>
      </If>
      <If when={f().status === "done" && f().result !== undefined}>
        <View class="min-h-9 flex-row flex-wrap items-center justify-between gap-x-2 px-2">
          <Tabs orientation="horizontal" accessibilityLabel="Result view" class="flex-row items-center" indicatorClass="bottom-0 h-0.5 bg-primary mx-2">
            <Each of={views()} key={(option) => option.value}>
              {(option) => (
                <Tab
                  selected={view() === option().value}
                  onPress={() => store.notebook.setView(f().id, option().value)}
                  class={`h-9 ${TAB_STYLE}`}
                  testID={props.tid(`view-${option().value}`)}
                >
                  <Icon name={option().icon} size={14} tone={view() === option().value ? "primary" : "muted-foreground"} />
                  <Text class={`text-xs font-medium ${view() === option().value ? "text-foreground" : "text-muted-foreground"}`}>{option().label}</Text>
                </Tab>
              )}
            </Each>
          </Tabs>
          <View class="flex-row items-center gap-1">
            <Text class="py-1 pr-1 text-xs text-muted-foreground tabular-nums" testID={props.tid("summary")}>
              {frameSummary(f())}
            </Text>
            <ExportRows frame={f()} tid={props.tid} />
          </View>
        </View>
        <View style={{ height: FRAME_HEIGHT }} class="border-t border-border">
          <If when={view() === "graph"}>
            <FrameGraph frame={f()} tid={props.tid} />
          </If>
          <If when={view() === "table"}>
            <FrameTable frame={f()} tid={props.tid} />
          </If>
          <If when={view() === "raw"}>
            <FrameRaw frame={f()} tid={props.tid} />
          </If>
        </View>
      </If>
    </>
  );
}

function FrameGraph(props: { frame: Frame; tid: (part: string) => string }) {
  const store = useStore();
  const controller = createGraphController();
  const maps = computed(() => {
    const r = props.frame.result;
    return {
      nodes: new Map<string, DbNode>((r?.nodes ?? []).map((n) => [n.id, n])),
      rels: new Map<string, DbRel>((r?.rels ?? []).map((x) => [x.id, x])),
    };
  });
  const data = computed(() => sceneGraphData(maps().nodes, maps().rels, store.perspective, colorScheme()));
  const selected = computed<DbNode | null>(() => {
    const sel = controller.selection();
    return sel && sel.kind === "node" ? maps().nodes.get(sel.node.id) ?? null : null;
  });
  // The graph takes every wheel over it, which would stop the notebook scrolling at each frame. So it
  // rests under a cover that lets the wheel through to the notebook, and wakes in one of two ways: a
  // press, until the pointer leaves it; or ⌘ / Ctrl held over it, to zoom with the wheel, until the key
  // is let go.
  const active = signal<"press" | "key" | null>(null);
  const zoomKey = (e: { modifiers: { platform: boolean; control: boolean } }) => e.modifiers.platform || e.modifiers.control;
  return (
    <View
      class="relative flex-1"
      onMouseLeave={() => active.set(null)}
      onMouseMove={(e) => {
        if (active() === "key" && !zoomKey(e)) active.set(null);
      }}
    >
      <View class="flex-1" style={{ pointerEvents: active() ? "auto" : "none" }}>
        <GraphView<DbNode, DbRel>
          data={data()}
          controller={controller}
          layout={store.settings().layout}
          labelMode={store.settings().labelMode}
          edgeLabels={store.settings().edgeLabels}
          accessibilityLabel="Result graph"
          testID={props.tid("graph")}
          style={{ flex: 1 }}
        />
      </View>
      <If when={!active()}>
        <View
          class="absolute inset-0 items-start p-2"
          role="button"
          accessibilityLabel="Pan and zoom the graph"
          onPress={() => active.set("press")}
          onMouseMove={(e) => {
            if (zoomKey(e)) active.set("key");
          }}
          testID={props.tid("graph-rest")}
        >
          <Text class="rounded-md bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {`Click to pan and zoom, or ${platform.os === "macos" ? "⌘" : "Ctrl"} + scroll to zoom`}
          </Text>
        </View>
      </If>
      <View class="absolute bottom-2 right-2 flex-row gap-0.5">
        <Surface class="flex-row p-0.5">
          <IconButton size="sm" icon="zoomOut" label="Zoom out" onPress={() => controller.zoomOut()} />
          <IconButton size="sm" icon="zoomIn" label="Zoom in" onPress={() => controller.zoomIn()} />
          <IconButton size="sm" icon="fit" label="Fit" onPress={() => controller.fit()} />
        </Surface>
      </View>
      <If when={selected()}>
        {(n) => (
          <Surface class="absolute bottom-2 left-2 max-w-[360px] gap-1 p-2.5" testID={props.tid("selected")}>
            <View class="flex-row flex-wrap items-center gap-1">
              <Each of={n().labels}>{(l) => <Badge text={l()} dot={paletteColor(store.perspective.style(l()).color, colorScheme())} />}</Each>
              <Text class="text-sm font-medium text-foreground">{nodeCaption(n(), store.perspective.style(store.perspective.categoryOf(n())).caption)}</Text>
            </View>
            <Each of={Object.entries(n().properties).slice(0, 8)} key={([k]) => k}>
              {(entry) => (
                <View class="flex-row gap-2">
                  <Text class="w-24 text-xs text-muted-foreground line-clamp-1">{entry()[0]}</Text>
                  <Text class="flex-1 text-xs text-foreground line-clamp-2">{valueText(entry()[1])}</Text>
                  <Text class="text-[10px] text-muted-foreground">{valueKind(entry()[1])}</Text>
                </View>
              )}
            </Each>
          </Surface>
        )}
      </If>
    </View>
  );
}

function FrameTable(props: { frame: Frame; tid: (part: string) => string }) {
  const table = computed(() => frameTable(props.frame.result!));
  const rows = computed(() =>
    table().rows.map((row) => {
      const out: Record<string, string> = {};
      table().columns.forEach((_, i) => (out[`c${i}`] = cellText(row[i])));
      return out;
    }),
  );
  // Each column as wide as its title or the longest of its first rows, within bounds.
  const columns = computed(() =>
    table().columns.map((title, i) => {
      const longest = rows()
        .slice(0, 100)
        .reduce((n, r) => Math.max(n, r[`c${i}`].length), title.length);
      return { key: `c${i}`, title, width: Math.max(80, Math.min(360, longest * 7.5 + 28)) };
    }),
  );
  return (
    <DataTable
      columns={columns()}
      data={rows()}
      stripe
      rowHeader
      rowSelectable={false}
      fontSize={13}
      accessibilityLabel="Result rows"
      testID={props.tid("table")}
      style={{ flex: 1 }}
      empty={
        <View class="flex-1 items-center justify-center p-6">
          <Text class="text-sm text-muted-foreground">No rows.</Text>
        </View>
      }
    />
  );
}

function FrameRaw(props: { frame: Frame; tid: (part: string) => string }) {
  const text = computed(() => {
    const records = tableRecords(frameTable(props.frame.result!));
    const shown = JSON.stringify(records.slice(0, RAW_ROWS), null, 2);
    return records.length > RAW_ROWS ? `${shown}\n// …and ${records.length - RAW_ROWS} more rows` : shown;
  });
  return (
    <Editor
      value={text()}
      language="json"
      readOnly
      lineNumbers
      activeLine={false}
      scrollBeyondLastLine={false}
      accessibilityLabel="Raw result"
      testID={props.tid("raw")}
      style={{ flex: 1 }}
    />
  );
}
