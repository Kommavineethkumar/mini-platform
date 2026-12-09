import type { Draft } from "../core/types";
import type {
  VisualProject,
  VisualBlock,
  InstalledAction,
} from "../core/visual";
import { Button, Select, TextArea } from "@mini/kit";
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
          <TextArea
            key={key}
            label={title}
            value={visual[key]}
            onInput={(v) => change({ [key]: v })}
          />
        ))}
      {current ? (
        <>
          <h4>{current.kind}</h4>
          <TextArea
            label="Content"
            value={current.text}
            onInput={(v) => update({ text: v })}
          />
          <h4>Appearance</h4>
          <div class="insp-field">
            <label class="lbl" for="insp-color">Accent color</label>
            <input
              id="insp-color"
              class="color-well"
              type="color"
              value={current.color}
              onInput={(e) => update({ color: e.currentTarget.value })}
            />
          </div>
          <h4>Layout</h4>
          <div class="insp-field">
            <label class="lbl" for="insp-spacing">Spacing · {current.padding}px</label>
            <input
              id="insp-spacing"
              class="rng"
              type="range"
              min="0"
              max="80"
              value={current.padding}
              onInput={(e) =>
                update({ padding: Number(e.currentTarget.value) })
              }
            />
          </div>
          <Select
            label="Alignment"
            value={current.align}
            options={(["left", "center", "right"] as const).map((a) => ({ value: a, label: a }))}
            onChange={(align) => update({ align })}
          />
          <h4>Connect action / data</h4>
          <Select
            label="When this block runs"
            value={current.action ?? ""}
            options={[
              { value: "", label: "Choose an installed app action" },
              ...actions
                .filter(
                  (a) =>
                    !draft.surfaces.includes("widget") ||
                    !["Metric", "List", "Chart"].includes(current.kind) ||
                    a.sideEffect === "none",
                )
                .map((a) => ({ value: a.id, label: `${a.appName} · ${a.title}` })),
            ]}
            onChange={(action) => update({ action, input: {} })}
          />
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
          <Button onClick={onRemove}>Remove block</Button>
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
