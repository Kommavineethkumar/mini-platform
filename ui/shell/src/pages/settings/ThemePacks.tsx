// The Theme pack row of Appearance: choose a pack, add one of your own from a `theme.json`, save any pack as a file to
// change, and take out one you added. A file goes through the same checks as the packs that ship with Mini
// (state/themePack.ts); when it fails, every reason is listed under the row and nothing changes. Your own packs are listed under
// the row (flow SET-11, "Your packs"): each with the contrast its check measured, Use, Save as a file and Remove, and a row a
// theme.json can be dropped on or picked from.
import { useEffect, useRef, useState } from "preact/hooks";
import { useRowMotion } from "../common/hooks";
import { Button, Select } from "@mini/kit";
import { BUILTIN_PACKS, addUserPack, dropUserPack, installedPacks, isUserPack, packById, packFile, packKept, themePackPref, userPacks } from "../../state/themePack";
import { openCore } from "../../state/store";
import { builderInstalled, openBuilderMaker } from "../../state/builderHook";
import { switchPack } from "../../state/themeWipeShell";
import { MoreOptions, Setting } from "./SettingsUi";
import { labBackdrop } from "../../state/labSignals";
import { BackdropEditor } from "./BackdropEditor";
import { packsKept } from "./backdropSave";
import { contrastLine } from "./packContrast";

/** The Select's value for "no pack": a pack id is never empty, so this cannot collide with one. */
const NO_PACK = "";
/** A theme file is a few hundred bytes; anything this large is not one. */
export const PACK_FILE_MAX = 64 * 1024;

/** Read a chosen file as a theme pack. Returns the reasons it was refused, or none when it was added and chosen. */
export async function addPackFile(file: { size: number; text(): Promise<string> }): Promise<string[]> {
  if (file.size > PACK_FILE_MAX) return ["the file is too large to be a theme file"];
  let raw: unknown;
  try { raw = JSON.parse(await file.text()); } catch { return ["the file is not JSON"]; }
  const r = addUserPack(raw);
  if (!r.ok) return r.errors;
  switchPack(r.pack.id);
  return [];
}

function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** A drag that carries a file (not text or a link dragged from a page). */
const hasFile = (e: DragEvent): boolean => [...(e.dataTransfer?.types ?? [])].includes("Files");

export function ThemePackSetting() {
  const input = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [over, setOver] = useState(false);
  // Turning the lab off (here, or from another window) closes the editor, and it stays closed if the lab comes back.
  useEffect(() => { if (!labBackdrop.value) setEditing(false); }, [labBackdrop.value]);
  const chosen = themePackPref.value;
  const pack = packById(chosen);
  const own = userPacks.value;
  const list = useRef<HTMLElement>(null);
  useRowMotion(list, own.map((p) => p.id));
  const open = async (file: File | undefined) => {
    if (!file) return;
    const refused = await addPackFile(file), added = packById(themePackPref.peek());
    setErrors(refused);
    setNote(!refused.length && added && !packKept(added.id) ? `${added.name} is here, but only until this window closes: Mini couldn't keep it on this device.` : "");
  };
  return (
    <>
      <Setting id="theme-pack" title="Theme pack" sub="Colours for Mini and its apps, and where the sidebar sits."
        help="A pack recolours the sidebar, the top bar, Mini's own pages and the apps, in light and in dark. Your accent colour, Increase contrast and Liquid Glass still apply on top of a pack. Choosing a pack also sets the sidebar the way the pack was drawn, once; you can change it afterwards. To make your own, save a pack as a file, change its id, name and colours, and add it under Your packs, by dropping it there or choosing it."
        control={
          <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" }}>
            <Select<string> ariaLabel="Theme pack" width={220} value={chosen ?? NO_PACK} onChange={(v) => { setErrors([]); switchPack(v === NO_PACK ? null : v); }}
              options={[{ value: NO_PACK, label: "Mini" }, ...BUILTIN_PACKS.map((p) => ({ value: p.id, label: p.name })), ...installedPacks.value.filter((p) => !isUserPack(p.id)).map((p) => ({ value: p.id, label: `${p.name} (installed)` })), ...own.map((p) => ({ value: p.id, label: `${p.name} (yours)` }))]} />
            <Button onClick={() => openCore("themes")}>Open the gallery</Button>
            {pack && labBackdrop.value && <Button onClick={() => { setNote(""); setEditing(true); }}>Background…</Button>}
            <input ref={input} type="file" accept=".json,application/json" aria-label="Add a theme file" style={{ display: "none" }}
              onChange={(e) => { const el = e.currentTarget as HTMLInputElement; void open(el.files?.[0]); el.value = ""; }} />
          </div>
        } />
      {/* Simple first: making and keeping packs of your own is under "More options", which opens by itself once you have one
          (or a file was just refused, so its reasons are next to where it was dropped). */}
      <MoreOptions name="theme-pack-more" summary="More options · your own theme packs, save a pack as a file" open={own.length > 0 || errors.length > 0}>
      {builderInstalled() && (
        <Setting id="theme-pack-builder" title="Make a theme in Builder" sub="Describe colours or tune a custom light and dark pack and apply it straight to Mini."
          control={<Button onClick={() => openBuilderMaker("theme")}>Open Theme maker</Button>} />
      )}
      {pack && !isUserPack(pack.id) && (
        <Setting title={`Save ${pack.name} as a file`} sub="A starting point for a pack of your own."
          control={<Button onClick={() => saveFile(`${pack.id}.theme.json`, `${JSON.stringify(packFile(pack), null, 2)}\n`)}>Save as a file</Button>} />
      )}
      {/* The whole list takes a dropped theme.json; the add row lights while a file is held over it. */}
      <section ref={list} class="set-packs" data-testid="your-packs" aria-label="Your packs"
        onDragEnter={(e) => { if (hasFile(e)) { e.preventDefault(); setOver(true); } }}
        onDragOver={(e) => { if (hasFile(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } }}
        onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver(false); }}
        onDrop={(e) => { if (!hasFile(e)) return; e.preventDefault(); setOver(false); void open(e.dataTransfer?.files?.[0]); }}>
        <div class="set-packs-h">Your packs</div>
        <div class={`set-pack-drop${over ? " over" : ""}`} data-testid="pack-drop">
          <Setting id="theme-pack-add" title="Add theme.json…" sub={over ? "Drop it to add the pack." : "Drop a file here or pick one."}
            control={<Button onClick={() => input.current?.click()}>Choose file</Button>} />
        </div>
        {own.map((p) => (
          <Setting key={p.id} flipKey={p.id} id={`theme-pack-own-${p.id}`} title={`${p.name} (yours)`} sub={`${contrastLine(p)}${p.id === chosen ? " · In use" : ""}`}
            control={
              <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
                {p.id !== chosen && <Button size="sm" label={`Use ${p.name}`} onClick={() => { setErrors([]); switchPack(p.id); }}>Use</Button>}
                <Button size="sm" label={`Save ${p.name} as a file`} onClick={() => saveFile(`${p.id}.theme.json`, `${JSON.stringify(packFile(p), null, 2)}\n`)}>Save as a file</Button>
                <Button size="sm" label={`Remove ${p.name}`} onClick={() => { setErrors([]); dropUserPack(p.id); }}>Remove</Button>
              </div>
            } />
        ))}
      </section>
      </MoreOptions>
      {editing && pack && labBackdrop.value && (
        <BackdropEditor pack={pack} onClose={() => setEditing(false)}
          onSaved={(m) => setNote(packsKept() ? m : `${m}, but only until this window closes: Mini couldn't keep it on this device.`)} />
      )}
      <div role="status">{note && <div style={{ padding: "0 var(--sp-4) var(--sp-3)", fontSize: "var(--fs-sm)" }}>{note}</div>}</div>
      {errors.length > 0 && (
        <div role="alert" style={{ padding: "0 var(--sp-4) var(--sp-3)", fontSize: "var(--fs-sm)", color: "var(--danger-ink)" }}>
          The theme file was not added:
          <ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: 18 }}>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
    </>
  );
}
