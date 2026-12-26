// "Edit widget" for one tile (right click, Control-click, the "..." in edit mode, or Enter on a focused tile in edit mode): its size
// (only the sizes the widget declares) up front; its theme (Auto follows the scheme, Light and Dark pin this tile only), a tint, the split
// layout and Reset look under "More look options". Rename, settings, links and Rebuild open their own dialogs. Every change is saved at
// once through the store (`styleTile`, `resize`).
import { useMemo } from "preact/hooks";
import { Button, Disclosure, Popover, RadioGroup, Segmented, Select } from "@mini/kit";
import { normalizeWidgetStyle, type WidgetStyleMode, type WidgetStyleTint } from "@mini/types";
import { builtinSpec } from "../core/builtins";
import { toTop } from "../core/doc";
import { fieldsOf } from "../core/schemaForm";
import { SIZES, type Instance, type Size } from "../core/types";
import { teamLinks } from "../teamLinksState";
import { editing as editSignal, modal, openSending, useStore } from "./ctx";
import { canSend } from "./SendTile";
import { PartField } from "./DayPartsLine";
import { ProjectField } from "./ProjectTiles";
import { StackField, bringForward, membersOf } from "./Stack";

const TINT_LABEL: { value: WidgetStyleTint | ""; label: string }[] = [
  { value: "", label: "None" }, { value: "accent", label: "Orange" }, { value: "agent", label: "Coral" }, { value: "ok", label: "Green" }, { value: "warn", label: "Amber" }, { value: "danger", label: "Red" },
];
const SIZE_NAME: Record<Size, string> = { s: "S", m: "M", l: "L", xl: "XL" };
/** Whether "More look options" was left open last time, on this computer. */
const LOOK_KEY = "dash.ew.look";
const lookOpen = () => { try { return localStorage.getItem(LOOK_KEY) === "1"; } catch { return false; } };
const keepLook = (open: boolean) => { try { localStorage.setItem(LOOK_KEY, open ? "1" : "0"); } catch { /* storage off: it simply starts folded */ } };

export function EditWidget({ inst, x, y, onClose }: { inst: Instance; x: number; y: number; onClose: () => void }) {
  const store = useStore();
  const title = store.titleOf(inst);
  const style = normalizeWidgetStyle(inst.style);
  const sizes = store.sizesOf(inst);
  const spec = inst.ref.t === "builtin" ? builtinSpec(inst.ref.id) : undefined;
  const schema = spec?.schema ?? store.decl(inst)?.input;
  const fields = useMemo(() => fieldsOf(schema), [inst.id]);
  const custom = store.custom(inst);
  const links = spec?.settings === "links";
  const team = spec?.id === "team-links" && teamLinks(store).canWrite.value;
  const say = (t: string) => store.did(`${title}: ${t}.`);
  // Widget stacks: every widget in the spot has its own size, look and settings; this picks the one being changed, and shows it.
  const members = membersOf(store, inst);
  const edit = (id: string) => { const m = members?.find((i) => i.id === id); if (!m || m.id === inst.id) return; bringForward(m); editSignal.value = { id, x, y }; };
  const left = Math.min(x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 312);
  return (
    <Popover x={left} y={y} width={300} label={`Edit widget ${title}`} role="dialog" modal onClose={onClose}>
      <div class="ew" data-testid="edit-widget">
        <div class="ew-h">Edit widget<span class="muted"> · {title}</span></div>
        {members && <Select<string> label="Widget in this spot" value={inst.id} options={members.map((m) => ({ value: m.id, label: store.titleOf(m) }))} onChange={edit} />}
        <div class="ew-f">
          <span class="ew-l" id="ew-size">Size</span>
          <Segmented<Size> label="Size" value={inst.size} onChange={(s) => { store.resize(inst.id, s); say(`size ${s.toUpperCase()}`); }}
            items={SIZES.filter((s) => sizes.includes(s)).map((s) => ({ value: s, label: SIZE_NAME[s] }))} />
        </div>
        {store.editing.value && store.dayParts.on && <PartField store={store} inst={inst} title={title} />}
        <ProjectField store={store} inst={inst} title={title} />
        <StackField store={store} inst={inst} title={title} />
        <Disclosure title="More look options" defaultOpen={!!inst.style || lookOpen()} onToggle={keepLook}>
        <div class="ew-f">
          <span class="ew-l">Theme</span>
          <Segmented<WidgetStyleMode> label="Theme" value={style.mode} onChange={(m) => { store.styleTile(inst.id, { mode: m }); say(m === "auto" ? "theme follows Mini" : `theme always ${m}`); }}
            items={[{ value: "auto", label: "Auto" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        </div>
        <div class="ew-f">
          <span class="ew-l" id={`ew-tint-${inst.id}`}>Tint</span>
          <RadioGroup class="ew-tints" labelledBy={`ew-tint-${inst.id}`}>
            {TINT_LABEL.map((t) => (
              <button type="button" role="radio" aria-checked={(style.tint ?? "") === t.value} aria-label={t.label} title={t.label} class="ew-tint" data-t={t.value || "none"}
                onClick={() => { store.styleTile(inst.id, { tint: t.value || null }); say(t.value ? `${t.label.toLowerCase()} tint` : "no tint"); }} />
            ))}
          </RadioGroup>
        </div>
        <label class="ew-check">
          <input type="checkbox" checked={style.split !== false} onChange={(e) => { const on = (e.currentTarget as HTMLInputElement).checked; store.styleTile(inst.id, { split: on }); say(on ? "summary beside detail" : "one pane"); }} />
          <span>Show the summary beside the details <span class="muted">(medium and larger)</span></span>
        </label>
        {inst.style && <div class="ew-row"><Button size="sm" kind="ghost" onClick={() => { store.styleTile(inst.id, null); say("default look"); }}>Reset look</Button></div>}
        </Disclosure>
        <div class="ew-row">
          {team && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => { onClose(); modal.value = { t: "team-links" }; }}>Edit team links…</Button>}
          {(links || inst.ref.t !== "action") && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => { onClose(); modal.value = { t: "settings", instance: inst }; }}>
            {links ? "Edit links…" : fields.length > 0 ? "Rename and settings…" : "Rename…"}</Button>}
          {custom && <Button size="sm" kind="ghost" haspopup="dialog" label={`Rebuild ${title}`} onClick={() => { onClose(); modal.value = { t: "builder", edit: { custom, instanceId: inst.id } }; }}>Rebuild…</Button>}
          {!store.fixed.value && toTop(store.doc.value?.items ?? [], inst.id) && <Button size="sm" kind="ghost" onClick={() => { onClose(); store.moveToTop(inst.id); }}>Move to top</Button>}
          {canSend(store) && <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => { onClose(); openSending(inst.id, left, y); }}>Move or copy to…</Button>}
          <span style={{ flex: 1 }} />
          <Button size="sm" onClick={onClose}>Done</Button>
        </div>
      </div>
    </Popover>
  );
}
