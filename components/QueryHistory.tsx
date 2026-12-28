import { Clipboard, computed, Scroll, signal, Text, View } from "nsh";
import { useStore } from "../store/app";
import { IconButton, Row, Segmented, TextField } from "../ui";

type Shelf = "recent" | "saved";

export function QueryHistory() {
  const store = useStore();
  const notebook = store.notebook;
  const filter = signal("");
  const shelf = signal<Shelf>("recent");
  const saved = computed(() => {
    const term = filter().trim().toLowerCase();
    return store.savedQueries.list().filter((q) => q.name.toLowerCase().includes(term) || q.text.toLowerCase().includes(term));
  });
  const matches = computed(() => {
    const term = filter().trim().toLowerCase();
    return notebook.history().filter((entry) => entry.text.toLowerCase().includes(term));
  });

  function openQuery(text: string) {
    notebook.addTab(text);
    store.setMode("notebook");
  }

  async function copyQuery(text: string) {
    try {
      await Clipboard.writeText(text);
      store.notify("Query copied.");
    } catch {
      store.notify("Couldn't copy the query.", "error");
    }
  }

  return (
    <View class="min-h-0 flex-1" role="tabpanel" accessibilityLabel="Query history" testID="sidebar-history">
      <View class="gap-2 px-3 pb-2 pt-3">
        <Text class="text-sm font-semibold text-sidebar-foreground">Queries</Text>
        <Segmented<Shelf>
          label="Queries shown"
          value={shelf()}
          options={[{ value: "recent", label: "Recent" }, { value: "saved", label: `Saved${store.savedQueries.list().length ? ` (${store.savedQueries.list().length})` : ""}` }]}
          onChange={(next) => shelf.set(next)}
          testID="sidebar-queries"
        />
        <TextField size="sm" value={filter()} onChange={filter.set} placeholder="Filter queries" accessibilityLabel="Filter queries" testID="sidebar-history-filter" />
      </View>
      <If when={shelf() === "saved"}>
        <Scroll class="flex-1" contentClass="px-3 pb-3">
          <If when={saved().length === 0}>
            <Text class="px-1 py-2 text-xs text-muted-foreground" testID="sidebar-saved-empty">
              {filter().trim() ? "No matching saved queries." : "No saved queries for this database yet. Save one from the notebook's editor."}
            </Text>
          </If>
          <Each of={saved()} key={(q) => q.id}>
            {(q) => (
              <View class="min-h-11 flex-row items-center gap-0.5 border-b border-sidebar-border py-1">
                <Row class="min-w-0 flex-1 py-1.5" accessibilityLabel={`Open saved query ${q().name}`} onPress={() => openQuery(q().text)} testID={`sidebar-saved-${q().name}`}>
                  <View class="min-w-0 flex-1 gap-1">
                    <Text class="line-clamp-1 text-sm font-medium text-sidebar-foreground">{q().name}</Text>
                    <Text class="line-clamp-2 font-mono text-xs text-muted-foreground">{q().text}</Text>
                  </View>
                </Row>
                <IconButton size="sm" icon="copy" tone="muted-foreground" label={`Copy ${q().name}`} onPress={() => copyQuery(q().text)} />
                <IconButton
                  size="sm"
                  icon="trash"
                  tone="muted-foreground"
                  label={`Delete ${q().name}`}
                  onPress={() => {
                    store.savedQueries.remove(q().id);
                    store.notify(`Deleted the saved query “${q().name}”.`);
                  }}
                  testID={`sidebar-saved-delete-${q().name}`}
                />
              </View>
            )}
          </Each>
        </Scroll>
      </If>
      <If when={shelf() === "recent"}>
      <Scroll class="flex-1" contentClass="px-3 pb-3">
        <If when={matches().length === 0}>
          <Text class="px-1 py-2 text-xs text-muted-foreground">{filter().trim() ? "No matching queries." : "Run a query to start this database’s history."}</Text>
        </If>
        <Each of={matches()} key={(frame) => frame.id}>
          {(entry) => (
            <View class="min-h-11 flex-row items-center gap-0.5 border-b border-sidebar-border py-1">
              <Row class="min-w-0 flex-1 py-1.5" accessibilityLabel={`Open query: ${entry().text}`} onPress={() => openQuery(entry().text)} testID={`sidebar-history-query-${entry().id}`}>
                <View class="min-w-0 flex-1 gap-1">
                  <Text class="line-clamp-2 font-mono text-xs text-sidebar-foreground">{entry().text}</Text>
                  <If when={entry().at}>
                    {(at) => <Text class="text-xs text-muted-foreground tabular-nums">{new Date(at()).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</Text>}
                  </If>
                </View>
              </Row>
              <IconButton size="sm" icon="copy" tone="muted-foreground" label="Copy query" onPress={() => copyQuery(entry().text)} testID={`sidebar-history-copy-${entry().id}`} />
            </View>
          )}
        </Each>
      </Scroll>
      </If>
    </View>
  );
}
