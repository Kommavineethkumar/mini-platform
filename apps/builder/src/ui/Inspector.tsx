import { useLayoutEffect, useRef } from "preact/hooks";
import type { Draft } from "../core/types";
import type {
  VisualProject,
  VisualBlock,
  InstalledAction,
} from "../core/visual";
import { Button, ColorField, Listbox, Range, Select, TextArea } from "@mini/kit";
import { ActionInputs } from "./ActionInputs";
export function Inspector({
  draft,
  visual,
  current,
  actions,
  editable,
  update,
  change,
  onRemove,
}: {
  draft: Draft;
  visual: VisualProject;
  current: VisualBlock | undefined;
  actions: InstalledAction[];
  editable: boolean;
  update(patch: Partial<VisualBlock>): void;
  change(patch: Partial<VisualProject>): void;
  onRemove(): void;
}) {
  const widgetData = current && draft.surfaces.includes("widget") &&
    ["Metric", "List", "Chart"].includes(current.kind);
  const choices = widgetData ? actions.filter((a) => a.sideEffect === "none") : actions;
  const action = choices.find((a) => a.id === current?.action);
  const unlisted = current?.action && !action;
  // Keep one choice per canonical action ID. The catalog can report multiple
  // declarations for it, but the saved connection cannot choose between them.
  const declarations = new Map<string, number>();
  for (const a of actions) declarations.set(a.id, (declarations.get(a.id) ?? 0) + 1);
  const seen = new Set<string>();
  const rows = choices.flatMap(a => {
    if (seen.has(a.id)) return [];
    seen.add(a.id);
    const ambiguous = (declarations.get(a.id) ?? 0) > 1;
    const label = ambiguous ? "Action owner unclear" : a.appName + " · " + a.title;
    return [{ a, label, ambiguous, visibleLabel: label.trim().replace(/\s+/g, " ") }];
  });
  const labels = new Map<string, Map<string | undefined, number>>();
  for (const { a, ambiguous, visibleLabel } of rows) {
    if (ambiguous) continue;
    const owners = labels.get(visibleLabel) ?? new Map<string | undefined, number>();
    owners.set(a.appId, (owners.get(a.appId) ?? 0) + 1);
    labels.set(visibleLabel, owners);
  }
  const options = rows.map(({ a, label, ambiguous, visibleLabel }) => {
    const owners = labels.get(visibleLabel);
    const sharesOwner = (owners?.get(a.appId) ?? 0) > 1;
    let sub: string | undefined;
    if (ambiguous) sub = "Action: " + a.id;
    else if (sharesOwner || (owners?.size ?? 0) > 1) {
      sub = a.appId ? "App: " + a.appId + (sharesOwner ? " · Action: " + a.id : "") : "App unknown · Action: " + a.id;
    }
    return { value: a.id, label, sub };
  });
  const selectedSource = options.find(o => o.value === current?.action)?.sub;
  // Options from an old block, draft, or unloaded Inspector cannot change the current one.
  const choiceContext = { draft, current };
  const activeChoice = useRef<typeof choiceContext | null>(null);
  activeChoice.current = choiceContext;
  useLayoutEffect(() => () => { activeChoice.current = null; }, []);
  const connectionHeading = useRef<HTMLHeadingElement>(null);
  const restoreAfterDisconnect = useRef<string>();
  useLayoutEffect(() => {
    const blockId = restoreAfterDisconnect.current;
    restoreAfterDisconnect.current = undefined;
    if (blockId && blockId === current?.id && !current?.action && document.activeElement === document.body) {
      connectionHeading.current?.focus();
    }
  }, [current?.id, current?.action]);
  let actionHint: string | undefined;
  if (!editable) actionHint = "Connections are read-only here. Change them in Code to keep your source.";
  else if (unlisted) actionHint = "This block keeps its saved connection even though the action isn’t listed here.";
  else if (!actions.length) actionHint = "You can still edit and preview this layout.";
  else if (!choices.length) actionHint = "Widget data needs a read-only action. None are listed here.";
  else if (visual.intent === "app") actionHint = "Preview simulates actions. Permissions still apply in an installed app.";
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
            disabled={!editable}
            onInput={(v) => change({ [key]: v })}
          />
        ))}
      {current ? (
        <>
          <h4>{current.kind}</h4>
          <TextArea
            label="Content"
            value={current.text}
            disabled={!editable}
            onInput={(v) => update({ text: v })}
          />
          <h4>Appearance</h4>
          <div class="insp-field">
            <ColorField label="Accent color" value={current.color} disabled={!editable} onInput={(color) => update({ color })} />
          </div>
          <h4>Layout</h4>
          <div class="insp-field">
            <Range label="Spacing" value={current.padding} min={0} max={80} format={(v) => `${v}px`} disabled={!editable} onInput={(padding) => update({ padding })} />
          </div>
          <Select
            label="Alignment"
            value={current.align}
            disabled={!editable}
            options={(["left", "center", "right"] as const).map((a) => ({ value: a, label: a }))}
            onChange={(align) => update({ align })}
          />
          <h4 tabIndex={-1} ref={connectionHeading}>Connect action / data</h4>
          <div>
            <Listbox
              key={current.id}
              label="When this block runs"
              value={action?.id ?? ""}
              disabled={!editable || !choices.length}
              hint={selectedSource ? <><span class="studio-action-source">{selectedSource}</span>{actionHint && <><br />{actionHint}</>}</> : actionHint}
              placeholder={unlisted ? "Saved action not listed" : choices.length ? "Choose an action" : "No actions listed"}
              options={options}
              onChange={(id) => {
                if (activeChoice.current !== choiceContext || !editable || !id || id === current.action || !choices.some((a) => a.id === id)) return;
                update({ action: id, input: {} });
              }}
            />
            {current.action && (
              <Button size="sm" kind="ghost" disabled={!editable} onClick={(e) => {
                if (!editable) return;
                if (e.currentTarget === document.activeElement) restoreAfterDisconnect.current = current.id;
                update({ action: undefined, input: undefined });
              }}>Disconnect action</Button>
            )}
          </div>
          {editable && (
            <ActionInputs
              schema={action?.input}
              formAnswerOwnsText={current.kind === "Form" && visual.intent === "app" && draft.surfaces.includes("main")}
              value={current.input ?? {}}
              onChange={(input) => update({ input })}
            />
          )}
          <Button disabled={!editable} onClick={onRemove}>Remove block</Button>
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
