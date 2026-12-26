// The Buttons tab: the recipes the person made a button (../button.ts), as real buttons, and a few ready-made ones to add
// (../ready/buttons.ts). A press runs it in Mini's own command bar, the same place its name and its shortcut run it, which asks,
// shows each step as it goes, and has Stop and Undo: one way to run a button, wherever it is pressed.
import { Badge, Button, Dialog, Empty, IconButton, MenuItem, MenuSep, Popover, useListMotion, useRovingGrid } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import { type ButtonRecipe, asButton, asksLine, buttonsOf, nextTone, notButton } from "../button";
import { type Recipe, AGENT_APP, appInfo } from "../core";
import { missingApps } from "../gallery";
import { UNDO } from "../recentlyDeleted";
import { READY_BUTTONS } from "../ready/buttons";
import { ButtonMark } from "./ButtonLook";
import { type RoutineRow, api, explain, openLibrary } from "./api";
import { AppTiles, type CatalogueStatus } from "./parts";

const MENU_WIDTH = 230;
/** Pressed, or given a shortcut, by Mini itself: only its window has the command bar and the keys (ui/shell state/buttons.ts). */
export const pressButton = (id: string) => mini.ui.openView({ app: "core", view: "button", params: { id } });
export const setButtonKey = (id: string) => mini.ui.openView({ app: "core", view: "button", params: { id, key: true } });

/** The app a recipe needs that is not here and could be got, by its id. */
const firstMissing = (r: Recipe, installed: ReadonlySet<string>): string | undefined => (installed.size ? [...r.apps, ...(r.prompt.trim() ? [AGENT_APP] : [])].find((a) => !installed.has(a)) : undefined);

export function ButtonsTab({ recipes, routines, installed, catalogue, onNew, onOpen, onEdit, onCopy, onChanged, onUndo }: {
  recipes: readonly Recipe[]; routines: RoutineRow[]; installed: Set<string>; catalogue: CatalogueStatus;
  onNew: () => void; onOpen: (id: string) => void; onEdit: (id: string) => void; onCopy: (r: Recipe) => void; onChanged: () => Promise<unknown>;
  /** What the toast's Undo does now. */ onUndo: (back: () => Promise<string>) => void;
}) {
  const buttons = buttonsOf(recipes);
  const [menu, setMenu] = useState<{ r: ButtonRecipe; x: number; y: number } | null>(null);
  const [deleting, setDeleting] = useState<ButtonRecipe | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const grid = useRovingGrid<HTMLDivElement>(buttons.length, { cell: "[data-button]", target: ".rb-press" });
  useListMotion(grid.props.ref, buttons.map((b) => b.id), { selector: "[data-button]" });
  const ready = READY_BUTTONS.filter((b) => !recipes.some((r) => r.id === b.id));

  /** One change at a time, said with its way back. */
  const change = async (id: string, act: () => Promise<{ said: string; back: () => Promise<string> }>) => {
    if (busy) return;
    setBusy(id);
    try {
      const { said, back } = await act();
      onUndo(back);
      mini.ui.toast(said, UNDO);
      await onChanged();
    } catch (e) { mini.ui.toastError(explain(e)); } finally { setBusy(null); }
  };
  const add = (r: Recipe) => change(r.id, async () => {
    const back = await api.keepNew(asButton(r, r.button?.tone ?? nextTone(recipes), Date.now()));
    return { said: `Added “${r.title}”. It is in the command bar too`, back: async () => { await back(); return `Took “${r.title}” out again`; } };
  });
  const takeOff = (r: ButtonRecipe) => change(r.id, async () => {
    await api.save(notButton(r));
    return { said: `“${r.title}” is no longer a button. It is still under Recipes`, back: async () => { await api.save(r); return `“${r.title}” is a button again`; } };
  });
  const toFront = (r: ButtonRecipe) => change(r.id, async () => {
    const first = Math.min(...buttons.map((b) => b.button.at));
    await api.save(asButton(r, r.button.tone, first - 1));
    return { said: `“${r.title}” is first now`, back: async () => { await api.save(r); return `“${r.title}” is back where it was`; } };
  });
  const remove = (r: ButtonRecipe) => change(r.id, async () => {
    const paused = await api.deleteRecipe(r, routines);
    return {
      said: paused ? `Deleted “${r.title}” and paused ${paused === 1 ? "its routine" : `its ${paused} routines`}` : `Deleted “${r.title}”`,
      back: async () => {
        const kept = (await api.deleted()).find((x) => x.kind === "recipe" && x.id === r.id);
        if (!kept) throw new Error("It is no longer kept.");
        await api.putBack(kept);
        return `Put “${r.title}” back`;
      },
    };
  });
  const pick = (act: () => void) => () => { setMenu(null); act(); };

  return (
    <div class="rb">
      {buttons.length === 0 ? (
        <Empty icon="zap" title="One press, several steps" sub="A button does a few things in your apps, one after the other, and can ask you for what it needs. Make your own, or add a ready-made one below." action={<Button kind="primary" icon="plus" onClick={onNew}>New button</Button>} />
      ) : (
        <section aria-label="Your buttons">
          <div {...grid.props} class="rb-grid">
            {buttons.map((r, i) => {
              const needs = missingApps(r, installed), line = needs.length ? `Needs ${needs.join(" and ")}` : asksLine(r.inputs) || r.description;
              return (
                <div key={r.id} data-button data-flip-key={r.id} class="rb-tile mini-tone" data-tone={r.button.tone} data-off={needs.length ? "" : undefined}>
                  <button type="button" class="rb-press" tabIndex={grid.tabIndex(i)} aria-label={r.title} aria-describedby={`rb-${r.id}`} disabled={busy === r.id} onClick={() => { const app = firstMissing(r, installed); if (needs.length && app) openLibrary(app); else pressButton(r.id); }} />
                  <ButtonMark icon={r.icon} />
                  <IconButton icon="more" label={`More for ${r.title}`} haspopup="menu" expanded={menu?.r.id === r.id} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu?.r.id === r.id ? null : { r, x: b.right - MENU_WIDTH, y: b.bottom + 4 }); }} />
                  <span class="rb-name">{r.title}</span>
                  <span class="rb-line" id={`rb-${r.id}`}>{line}</span>
                  <span class="rb-foot"><AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} max={4} /><span>{r.steps.length === 1 ? "1 step" : `${r.steps.length} steps`}</span></span>
                </div>
              );
            })}
          </div>
          <p class="rc-sub rb-hint">Type a button’s name in the command bar to run it from any app, or give it a shortcut from its menu.</p>
        </section>
      )}
      {ready.length > 0 && (
        <section class="rb-ready" aria-labelledby="rb-ready">
          <h2 class="cap" id="rb-ready">Ready-made</h2>
          <ul class="rb-list">
            {ready.map((r) => {
              const needs = missingApps(r, installed), app = firstMissing(r, installed);
              return (
                <li key={r.id} class="rb-row mini-tone" data-tone={r.button?.tone}>
                  <ButtonMark icon={r.icon} size={18} />
                  <span class="rb-row-t"><b>{r.title}</b><span class="rc-sub">{r.description}</span></span>
                  {needs.length > 0 && app
                    ? <span class="rb-row-a"><Badge kind="warn">Needs {needs.join(" and ")}</Badge><Button size="sm" onClick={() => openLibrary(app)}>Get {appInfo(app).name}</Button></span>
                    : <span class="rb-row-a"><AppTiles recipe={r} installed={installed} catalogue={catalogue} size={20} max={4} /><Button size="sm" icon="plus" label={`Add ${r.title}`} disabled={busy !== null} onClick={() => void add(r)}>Add</Button></span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${menu.r.title}`} onClose={() => setMenu(null)}>
          <MenuItem icon="edit" onClick={pick(() => onEdit(menu.r.id))}>Edit</MenuItem>
          <MenuItem icon="keyboard" onClick={pick(() => setButtonKey(menu.r.id))}>Set a shortcut…</MenuItem>
          <MenuItem icon="copy" onClick={pick(() => onCopy(menu.r))}>Duplicate</MenuItem>
          {buttons[0]?.id !== menu.r.id && <MenuItem icon="up" onClick={pick(() => void toFront(menu.r))}>Move to the front</MenuItem>}
          <MenuItem icon="history" onClick={pick(() => onOpen(menu.r.id))}>Open as a recipe</MenuItem>
          <MenuSep />
          <MenuItem icon="x" onClick={pick(() => void takeOff(menu.r))}>Take off this page</MenuItem>
          {!menu.r.builtin && <MenuItem icon="trash" danger onClick={pick(() => { const r = menu.r; if (routines.some((x) => x.recipeId === r.id && x.enabled)) setDeleting(r); else void remove(r); })}>Delete</MenuItem>}
        </Popover>
      )}
      {deleting && (
        <Dialog title={`Delete “${deleting.title}”?`} width={400} onClose={() => setDeleting(null)} sub="A routine runs it too, and is paused when it goes. Undo brings both back."
          footer={<><Button onClick={() => setDeleting(null)}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => { const r = deleting; setDeleting(null); void remove(r); }}>Delete button</Button></>} />
      )}
    </div>
  );
}
