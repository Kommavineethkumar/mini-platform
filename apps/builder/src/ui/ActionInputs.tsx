import { Checkbox, Field, Select, TextArea } from "@mini/kit";
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
/** Friendly controls for an installed action's real schema, including nested object inputs. */
export function ActionInputs({
  schema,
  value,
  onChange,
  depth = 0,
}: {
  schema: unknown;
  value: Record<string, unknown>;
  onChange(next: Record<string, unknown>): void;
  depth?: number;
}) {
  if (depth > 6 || !record(schema) || !record(schema.properties)) return null;
  const required = Array.isArray(schema.required) ? schema.required : [];
  return (
    <>
      {Object.entries(schema.properties).map(([key, property]) => {
        if (
          !record(property) ||
          ["__proto__", "constructor", "prototype"].includes(key)
        )
          return null;
        const title =
          String(property.title ?? key) + (required.includes(key) ? " *" : "");
        const set = (next: unknown) => {
          const input = { ...value };
          if (next === undefined) delete input[key];
          else input[key] = next;
          onChange(input);
        };
        if (property.type === "object")
          return (
            <fieldset key={key}>
              <legend>{title}</legend>
              <ActionInputs
                schema={property}
                value={record(value[key]) ? value[key] : {}}
                onChange={set}
                depth={depth + 1}
              />
            </fieldset>
          );
        if (Array.isArray(property.enum))
          return (
            <Select
              key={key}
              label={title}
              value={String(value[key] ?? property.default ?? "")}
              options={[
                { value: "", label: "Choose…" },
                ...property.enum
                  .filter((v) => typeof v === "string" || typeof v === "number")
                  .map((v) => ({ value: String(v), label: String(v) })),
              ]}
              onChange={(picked) =>
                set((property.enum as unknown[]).find((v) => String(v) === picked))
              }
            />
          );
        if (property.type === "boolean")
          return (
            <Checkbox
              key={key}
              checked={(value[key] ?? property.default) === true}
              onChange={(on) => set(on)}
              label={title}
            />
          );
        if (property.type === "array")
          return (
            <TextArea
              key={key}
              label={title}
              placeholder="One item per line"
              value={Array.isArray(value[key]) ? value[key].join("\n") : ""}
              onInput={(v) => set(v.split("\n").filter(Boolean))}
            />
          );
        const numeric =
          property.type === "number" || property.type === "integer";
        return (
          <Field
            key={key}
            label={title}
            type={numeric ? "number" : "text"}
            value={String(value[key] ?? property.default ?? "")}
            onInput={(v) =>
              set(v === "" ? undefined : numeric ? Number(v) : v)
            }
          />
        );
      })}
    </>
  );
}
