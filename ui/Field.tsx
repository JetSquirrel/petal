/** Text inputs and the field around them: label, control, description, error. */
import { Text, type JSX } from "nsh";
import { Field as UiField, FieldDescription, FieldError, FieldLabel, Input, type InputRef } from "nsh-ui";

export interface TextFieldProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  masked?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  autoComplete?: "username" | "current-password" | "url" | "off";
  /** Code, an address, a name: no capitals or corrections. */
  verbatim?: boolean;
  mono?: boolean;
  size?: "sm" | "md";
  /** No border or fill of its own: the field sits inside a box that draws them (the search bar). */
  bare?: boolean;
  onFocus?: () => void;
  ref?: (r: InputRef) => void;
  class?: string;
  testID?: string;
  accessibilityLabel?: string;
}

export function TextField(props: TextFieldProps) {
  return (
    <Input
      ref={props.ref}
      value={props.value}
      onChange={(e) => props.onChange(e.value)}
      onSubmit={() => props.onSubmit?.()}
      onFocus={() => props.onFocus?.()}
      submitBehavior="submit"
      placeholder={props.placeholder}
      masked={props.masked}
      autoFocus={props.autoFocus}
      autoComplete={props.autoComplete}
      autoCapitalize={props.verbatim ? "none" : undefined}
      autoCorrect={props.verbatim ? false : undefined}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      variant={props.bare ? "unstyled" : "default"}
      size={props.size ?? "md"}
      invalid={props.invalid}
      class={`${props.bare ? "h-8" : ""} ${props.mono ? "font-mono" : ""} ${props.class ?? ""}`}
    />
  );
}

export function Field(props: { label: string; description?: string; error?: string | null; children: JSX.Element; class?: string }) {
  return (
    <UiField invalid={!!props.error} class={props.class}>
      <FieldLabel>
        {/* nsh-ui 0.2.0's FieldLabel doesn't draw a string that is a binding, only one in a Text. */}
        <Text>{props.label}</Text>
      </FieldLabel>
      {props.children}
      <If when={props.error}>{(e) => <FieldError>{e()}</FieldError>}</If>
      <If when={!props.error && props.description}>{(d) => <FieldDescription>{d()}</FieldDescription>}</If>
    </UiField>
  );
}
