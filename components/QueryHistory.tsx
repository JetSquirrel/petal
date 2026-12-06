import { Clipboard, computed, Scroll, signal, Text, View } from "nsh";
import { useStore } from "../store/app";
import { IconButton, Row, TextField } from "../ui";

export function QueryHistory() {
  const store = useStore();
  const notebook = store.notebook;
  const filter = signal("");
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
        <Text class="text-sm font-semibold text-sidebar-foreground">Query history</Text>
        <TextField size="sm" value={filter()} onChange={filter.set} placeholder="Filter queries" accessibilityLabel="Filter query history" testID="sidebar-history-filter" />
      </View>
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
    </View>
  );
}
