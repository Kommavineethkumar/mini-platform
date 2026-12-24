// The form a row of an app's screen opens on one of the app's own actions (`do: "form"`, CONTRACT § 5 "Launcher screens"), filled
// with what the row says is there now. Two things a plain action form does not know: which thing the form is about is not a box
// to change, and a box the person empties means "take it away", which an input that merely leaves the key out does not say. Pure.
import { coerceInput, initialValues, listText, schemaToFields, type Field, type FormValues } from "../../state/schema";

export interface RowForm {
  fields: Field[];
  values: FormValues;
  /** The form changes a thing that is there already, so its button saves. */
  edits: boolean;
  /** The action's input for what the form was sent with. */
  input: (given: Record<string, unknown>) => Record<string, unknown>;
}

const asText = (f: Field, v: unknown): string | boolean => {
  if (f.type === "boolean") return v === true;
  if (v === null || v === undefined) return "";
  return f.list ? listText(v) : f.type === "json" ? JSON.stringify(v) : String(v);
};

export function rowForm(schema: unknown, now: Record<string, unknown> | undefined): RowForm {
  const all = schemaToFields(schema);
  // `id` with a value is the thing the row stands for.
  const held = typeof now?.id === "string" && now.id && all.some((f) => f.key === "id") ? { id: now.id } : {};
  const fields = all.filter((f) => !(f.key in held));
  const values: FormValues = { ...initialValues(fields), ...Object.fromEntries(fields.flatMap((f) => (now?.[f.key] === undefined ? [] : [[f.key, asText(f, now[f.key])]]))) };
  const filled = Object.keys(coerceInput(fields, values).input);
  return {
    fields,
    values,
    edits: "id" in held,
    input: (given) => {
      const emptied = Object.fromEntries(fields.flatMap((f): [string, unknown][] => (now?.[f.key] === undefined || !filled.includes(f.key) || f.key in given || f.type === "enum" ? [] : [[f.key, f.type === "boolean" ? false : f.type === "string" && !f.list ? "" : null]])));
      return { ...held, ...emptied, ...given };
    },
  };
}
