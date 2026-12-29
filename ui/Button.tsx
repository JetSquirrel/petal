/**
 * Buttons: actions in the app. nsh-ui's `Button` draws them, from the theme's tokens; this adds Petal's icons, and
 * the tooltip with its shortcut that every icon button has. `variant` says how much the action matters, `size`
 * where it sits.
 */
import { Button as UiButton, Tooltip as UiTooltip } from "nsh-ui";
import { Icon, type IconName, type IconTone } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "outline" | "danger";
export type ButtonSize = "sm" | "md";

const VARIANT = {
  primary: "default",
  secondary: "secondary",
  ghost: "ghost",
  outline: "outline",
  danger: "destructive",
} as const;

/** The icons are canvases, which don't take the button's text color: each variant names its ink. */
const INK: Record<ButtonVariant, IconTone> = {
  primary: "primary-foreground",
  secondary: "secondary-foreground",
  ghost: "foreground",
  outline: "foreground",
  danger: "destructive-foreground",
};

const ICON_SIZE: Record<ButtonSize, number> = { sm: 14, md: 16 };

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  /** An icon after the label: a chevron for a menu, say. */
  trailingIcon?: IconName;
  disabled?: boolean;
  selected?: boolean;
  /** Layout from the caller: flex, width, margins. */
  class?: string;
  testID?: string;
  accessibilityLabel?: string;
}

export function Button(props: ButtonProps) {
  const ink = () => INK[props.variant ?? "secondary"];
  const iconSize = () => ICON_SIZE[props.size ?? "md"];
  return (
    <UiButton
      variant={VARIANT[props.variant ?? "secondary"]}
      size={props.size ?? "md"}
      onPress={() => props.onPress?.()}
      disabled={props.disabled}
      selected={props.selected}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class={props.class}
      labelClass="min-w-0 shrink line-clamp-1"
    >
      <If when={props.icon}>{(name) => <Icon name={name()} size={iconSize()} tone={ink()} />}</If>
      {props.label}
      <If when={props.trailingIcon}>{(name) => <Icon name={name()} size={iconSize() - 2} tone={ink()} />}</If>
    </UiButton>
  );
}

export interface IconButtonProps {
  icon: IconName;
  /** What it does: its tooltip and what screen readers say. */
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  selected?: boolean;
  /** Its keyboard shortcut, shown in the tooltip: "⌘Z". */
  shortcut?: string;
  /** The icon's color, when it should be quieter than the variant's ink. */
  tone?: IconTone;
  class?: string;
  testID?: string;
}

export function IconButton(props: IconButtonProps) {
  return (
    <UiButton
      iconOnly
      variant={VARIANT[props.variant ?? "ghost"]}
      size={props.size ?? "md"}
      onPress={() => props.onPress?.()}
      disabled={props.disabled}
      selected={props.selected}
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={<UiTooltip placement="bottom">{props.shortcut ? `${props.label}  ${props.shortcut}` : props.label}</UiTooltip>}
      class={props.class}
    >
      <Icon name={props.icon} size={ICON_SIZE[props.size ?? "md"]} tone={props.tone ?? INK[props.variant ?? "ghost"]} />
    </UiButton>
  );
}
