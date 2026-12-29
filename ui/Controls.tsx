/** Choice controls and small pieces: a segmented control, a switch, badges, swatches, surfaces, rows, chips. */
import { Text, View, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Badge as UiBadge, Switch as UiSwitch, ToggleGroup, ToggleGroupItem } from "nsh-ui";
import { Icon, type IconName } from "./Icon";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

/** One choice among a few, shown together. */
export function Segmented<T extends string>(props: {
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  label: string;
  class?: string;
  testID?: string;
}) {
  return (
    <ToggleGroup
      role="radiogroup"
      size="sm"
      spacing={0.5}
      accessibilityLabel={props.label}
      value={[props.value]}
      onChange={({ value }) => {
        // Pressing the chosen one again clears a toggle group; here one is always chosen.
        const next = value[0] as T | undefined;
        if (next !== undefined) props.onChange(next);
      }}
      class={`w-auto rounded-(--radius) bg-muted p-0.5 ${props.class ?? ""}`}
    >
      <Each of={props.options} key={(o) => o.value}>
        {(o) => (
          <ToggleGroupItem
            value={o().value}
            testID={props.testID ? `${props.testID}-${o().value}` : undefined}
            accessibilityLabel={o().label}
            class="flex-1 gap-1.5 px-2.5 checked:shadow-xs"
          >
            <If when={o().icon}>{(i) => <Icon name={i()} size={14} tone={props.value === o().value ? "foreground" : "muted-foreground"} />}</If>
            {o().label}
          </ToggleGroupItem>
        )}
      </Each>
    </ToggleGroup>
  );
}

/** A setting that takes effect at once: its words, then the switch at the row's end. */
export function Switch(props: { checked: boolean; onChange: (checked: boolean) => void; label: string; testID?: string; class?: string }) {
  return (
    <UiSwitch
      checked={props.checked}
      onChange={(e) => props.onChange(e.checked)}
      testID={props.testID}
      accessibilityLabel={props.label}
      class={`flex-row-reverse items-center justify-between gap-3 ${props.class ?? ""}`}
      trackClass="mt-0"
      labelClass="font-normal"
    >
      {props.label}
    </UiSwitch>
  );
}

/** A short count or classification. Neutral unless it is a category, which shows its color as a dot. */
export function Badge(props: { text: string; dot?: string; variant?: "neutral" | "outline"; class?: string }) {
  return (
    <UiBadge variant={props.variant === "outline" ? "outline" : "secondary"} class={`self-start ${props.class ?? ""}`}>
      <If when={props.dot}>{(c) => <Swatch color={c()} size={8} />}</If>
      {props.text}
    </UiBadge>
  );
}

/**
 * A category's color: data, not decoration, so it is the palette value itself. `ring` outlines it
 * (the chosen one in a picker).
 */
export function Swatch(props: { color: string; size?: number; ring?: boolean }) {
  const s = () => props.size ?? 12;
  return (
    <View
      class={props.ring ? "border-2 border-foreground" : "border border-foreground/15"}
      style={{ width: s(), height: s(), borderRadius: s() / 2, backgroundColor: props.color }}
    />
  );
}

/**
 * A raised surface over the canvas: toolbars, the inspector's cards, popups. `flat` is a card that sits in the
 * page instead (the notebook's editor and frames): its border carries it, with only a hint of shadow.
 */
export function Surface(props: { children: JSX.Element; class?: string; testID?: string; flat?: boolean }) {
  return (
    <View testID={props.testID} class={`rounded-lg border border-border bg-card ${props.flat ? "shadow-xs" : "shadow-md"} ${props.class ?? ""}`}>
      {props.children}
    </View>
  );
}

/** A section heading in a panel, with an optional action at its end. */
export function SectionTitle(props: { title: string; detail?: string; action?: JSX.Element }) {
  return (
    <View class="h-7 flex-row items-center justify-between gap-2">
      <View class="flex-row items-baseline gap-2">
        <Text class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{props.title}</Text>
        <If when={props.detail}>
          <Text class="text-xs text-muted-foreground tabular-nums">{props.detail}</Text>
        </If>
      </View>
      {props.action}
    </View>
  );
}

/** A pressable row: a list entry in a panel or a popup. */
export function Row(props: {
  children: JSX.Element;
  onPress?: () => void;
  selected?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  return (
    <BaseButton
      onPress={props.onPress}
      selected={props.selected}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      class={`min-h-8 flex-row items-center gap-2 rounded-md px-2 hover:bg-accent active:bg-accent selected:bg-accent focus-visible:ring-2 ring-ring ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}

/** A choice among several that wrap: a filter's options (any, or one label). */
export function Chip(props: { label: string; selected: boolean; onPress: () => void; dot?: string; testID?: string; accessibilityLabel?: string }) {
  return (
    <BaseButton
      role="radio"
      selected={props.selected}
      onPress={props.onPress}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class="h-6 flex-row items-center gap-1.5 rounded-full border border-border px-2 hover:bg-accent selected:border-primary selected:bg-primary/10 focus-visible:ring-2 ring-ring"
    >
      <If when={props.dot}>{(c) => <View class="size-2 rounded-full" style={{ backgroundColor: c() }} />}</If>
      <Text class={`text-xs ${props.selected ? "font-medium text-foreground" : "text-muted-foreground"}`}>{props.label}</Text>
    </BaseButton>
  );
}
