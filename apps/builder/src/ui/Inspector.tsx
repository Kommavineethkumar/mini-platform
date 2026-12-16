import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { canReplaceVisualLayout } from "../core/draftCreate";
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
  const widgetData = current && draft.surfaces.includes("widget") &&
    ["Metric", "List", "Chart"].includes(current.kind);
  const choices = widgetData ? actions.filter((a) => a.sideEffect === "none") : actions;
  const action = choices.find((a) => a.id === current?.action);
  const unlisted = current?.action && !action;
  const hasSelection = !!current;
  const canEditConnection = useMemo(() => !hasSelection || canReplaceVisualLayout(draft), [draft, hasSelection]);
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
  if (!canEditConnection) actionHint = "This draft has hand-edited files. Change connections in Code to keep your edits.";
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
            <ColorField label="Accent color" value={current.color} onInput={(color) => update({ color })} />
          </div>
          <h4>Layout</h4>
          <div class="insp-field">
            <Range label="Spacing" value={current.padding} min={0} max={80} format={(v) => `${v}px`} onInput={(padding) => update({ padding })} />
          </div>
          <Select
            label="Alignment"
            value={current.align}
            options={(["left", "center", "right"] as const).map((a) => ({ value: a, label: a }))}
            onChange={(align) => update({ align })}
          />
          <h4 tabIndex={-1} ref={connectionHeading}>Connect action / data</h4>
          <div>
            <Listbox
              key={current.id}
              label="When this block runs"
              value={action?.id ?? ""}
              disabled={!canEditConnection || !choices.length}
              hint={actionHint}
              placeholder={unlisted ? "Saved action not listed" : choices.length ? "Choose an action" : "No actions listed"}
              options={choices.map((a) => ({ value: a.id, label: `${a.appName} · ${a.title}` }))}
              onChange={(id) => {
                if (activeChoice.current !== choiceContext || !canEditConnection || !id || id === current.action || !choices.some((a) => a.id === id)) return;
                update({ action: id, input: {} });
              }}
            />
            {current.action && (
              <Button size="sm" kind="ghost" disabled={!canEditConnection} onClick={(e) => {
                if (!canEditConnection) return;
                if (e.currentTarget === document.activeElement) restoreAfterDisconnect.current = current.id;
                update({ action: undefined, input: undefined });
              }}>Disconnect action</Button>
            )}
          </div>
          {canEditConnection && (
            <ActionInputs
              schema={action?.input}
              formAnswerOwnsText={current.kind === "Form" && visual.intent === "app" && draft.surfaces.includes("main")}
              value={current.input ?? {}}
              onChange={(input) => update({ input })}
            />
          )}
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
