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
            <label key={key}>
              {title}
              <select
                value={String(value[key] ?? property.default ?? "")}
                onChange={(e) =>
                  set(
                    (property.enum as unknown[]).find(
                      (v) => String(v) === e.currentTarget.value,
                    ),
                  )
                }
              >
                <option value="">Choose…</option>
                {property.enum
                  .filter((v) => typeof v === "string" || typeof v === "number")
                  .map((v) => (
                    <option value={String(v)}>{String(v)}</option>
                  ))}
              </select>
            </label>
          );
        if (property.type === "boolean")
          return (
            <label key={key}>
              <input
                type="checkbox"
                checked={(value[key] ?? property.default) === true}
                onChange={(e) => set(e.currentTarget.checked)}
              />
              {title}
            </label>
          );
        if (property.type === "array")
          return (
            <label key={key}>
              {title}
              <textarea
                placeholder="One item per line"
                value={Array.isArray(value[key]) ? value[key].join("\n") : ""}
                onInput={(e) =>
                  set(e.currentTarget.value.split("\n").filter(Boolean))
                }
              />
            </label>
          );
        const numeric =
          property.type === "number" || property.type === "integer";
        return (
          <label key={key}>
            {title}
            <input
              type={numeric ? "number" : "text"}
              value={String(value[key] ?? property.default ?? "")}
              step={property.type === "integer" ? 1 : undefined}
              onInput={(e) =>
                set(
                  e.currentTarget.value === ""
                    ? undefined
                    : numeric
                      ? Number(e.currentTarget.value)
                      : e.currentTarget.value,
                )
              }
            />
          </label>
        );
      })}
    </>
  );
}
