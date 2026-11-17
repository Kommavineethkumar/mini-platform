import type { Draft } from "../core/types";
import type {
  VisualProject,
  VisualBlock,
  InstalledAction,
} from "../core/visual";
import { ActionInputs } from "./ActionInputs";
export function Inspector({
  draft,
  visual,
  current,
  actions,
  update,
  change,
  onRemove,
}: {
  draft: Draft;
  visual: VisualProject;
  current: VisualBlock | undefined;
  actions: InstalledAction[];
  update(patch: Partial<VisualBlock>): void;
  change(patch: Partial<VisualProject>): void;
  onRemove(): void;
}) {
  const action = actions.find((a) => a.id === current?.action);
  return (
    <aside class="studio-inspector" aria-label="Inspector">
      <h3>Inspector</h3>
      {visual.intent === "bot" &&
        (
          [
            ["persona", "Persona"],
            ["triggers", "Triggers"],
            ["tools", "Tools / skills, separated by commas"],
            ["handoffs", "Handoffs"],
          ] as const
        ).map(([key, title]) => (
          <label>
            {title}
            <textarea
              value={visual[key]}
              onInput={(e) => change({ [key]: e.currentTarget.value })}
            />
          </label>
        ))}
      {current ? (
        <>
          <h4>{current.kind}</h4>
          <label>
            Content
            <textarea
              value={current.text}
              onInput={(e) => update({ text: e.currentTarget.value })}
            />
          </label>
          <h4>Appearance</h4>
          <label>
            Accent color
            <input
              type="color"
              value={current.color}
              onInput={(e) => update({ color: e.currentTarget.value })}
            />
          </label>
          <h4>Layout</h4>
          <label>
            Spacing · {current.padding}px
            <input
              type="range"
              min="0"
              max="80"
              value={current.padding}
              onInput={(e) =>
                update({ padding: Number(e.currentTarget.value) })
              }
            />
          </label>
          <label>
            Alignment
            <select
              value={current.align}
              onChange={(e) => {
                const align = e.currentTarget.value;
                if (align === "left" || align === "center" || align === "right")
                  update({ align });
              }}
            >
              {["left", "center", "right"].map((a) => (
                <option>{a}</option>
              ))}
            </select>
          </label>
          <h4>Connect action / data</h4>
          <label>
            When this block runs
            <select
              value={current.action ?? ""}
              onChange={(e) =>
                update({ action: e.currentTarget.value, input: {} })
              }
            >
              <option value="">Choose an installed app action</option>
              {actions
                .filter(
                  (a) =>
                    !draft.surfaces.includes("widget") ||
                    !["Metric", "List", "Chart"].includes(current.kind) ||
                    a.sideEffect === "none",
                )
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.appName} · {a.title}
                  </option>
                ))}
            </select>
          </label>
          {!actions.length && (
            <p class="muted">
              Open Builder inside Mini to connect your installed apps.
            </p>
          )}
          <ActionInputs
            schema={action?.input}
            value={current.input ?? {}}
            onChange={(input) => update({ input })}
          />
          <button class="btn" onClick={onRemove}>
            Remove block
          </button>
        </>
      ) : (
        <p class="muted">
          Select a block to change its content, appearance, spacing or
          connections.
        </p>
      )}
    </aside>
  );
}
