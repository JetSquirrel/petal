/**
 * A popup next to what opened it: a style editor, a menu of choices. The trigger is a `Button`, an `IconButton` or
 * nsh-ui's own `Button`: a press on another pressable (a `Row`) doesn't open it.
 */
import type { JSX } from "nsh";
import { Popover as UiPopover } from "nsh-ui";

export function Popover(props: {
  trigger: JSX.Element;
  children: JSX.Element;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  width?: number;
  testID?: string;
}) {
  return (
    <UiPopover
      open={props.open}
      onOpenChange={(e) => props.onOpenChange?.(e.open)}
      placement={props.placement ?? "right"}
      align={props.align ?? "start"}
      testID={props.testID}
      trigger={props.trigger}
      class="gap-3"
      style={{ width: props.width ?? 260 }}
    >
      {props.children}
    </UiPopover>
  );
}
