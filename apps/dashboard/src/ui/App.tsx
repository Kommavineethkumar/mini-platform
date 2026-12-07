import { useEffect } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, Toast, inShell } from "@mini/kit";
import { signal } from "@preact/signals";
import { StoreCtx, catalogDrag, editing as editSignal, modal } from "./ctx";
import { Grid } from "./Grid";
import { Suggested } from "./Suggested";
import { SendChecks } from "./SendChecks";
import { ConfirmTile } from "./ActionTile";
import { PulseStrip, SetupChecklist, useSetupAndPulse } from "./Setup";
import { useLazy } from "./lazy";
import type { Store } from "../store";

const loadCatalog = () => import("./Catalog");
const loadGallery = () => import("./Gallery");
const loadBuilder = () => import("./Builder");
const loadDialogs = () => import("./Dialogs");

/** The catalog panel in edit mode (open by default; "Add widget" shows or hides it). */
export const catalogOpen = signal(true);

function Toolbar({ store, embedded }: { store: Store; embedded: boolean }) {
  const editing = store.editing.value;
  const fixed = store.fixed.value;
  const startsHere = store.policy.value.startPage === "dashboard";
  return (
    <header class="bar" data-mini-region="toolbar" data-mini-region-label="Toolbar">
      {!embedded && <h1>Dashboard</h1>}
      {fixed && <span class="muted org-note" role="note"><Icon name="lock" size={13} /> Your organization sets this dashboard</span>}
      {!fixed && startsHere && <span class="muted org-note" role="note"><Icon name="info" size={13} /> Your organization opens Mini here</span>}
      <span class="grow" />
      {editing && !fixed ? (
        <div class="bar-btns" role="toolbar" aria-label="Edit dashboard">
          <Button kind="primary" icon="plus" pressed={catalogOpen.value} onClick={() => (catalogOpen.value = !catalogOpen.value)}>Add widget</Button>
          <Button icon="wand" onClick={() => (modal.value = { t: "builder" })}>Build widget</Button>
          <Button icon="layers" onClick={() => (modal.value = { t: "presets" })}>Layouts</Button>
          <Button kind="ghost" icon="download" onClick={() => (modal.value = { t: "io" })}>Export or import</Button>
          <Button kind="ghost" icon="refresh" onClick={() => (modal.value = { t: "reset" })}>Reset</Button>
          <Button onClick={() => { store.editing.value = false; void store.flush(); }}>Done</Button>
        </div>
      ) : (
        <div class="bar-btns">
          <Button kind="ghost" icon="refresh" label="Refresh all widgets" onClick={() => { store.refreshAll(); void store.loadPulse(); }}>Refresh</Button>
          {!fixed && <Button icon="edit" onClick={() => { store.editing.value = true; }}>Edit</Button>}
        </div>
      )}
    </header>
  );
}

export function App({ store }: { store: Store }) {
  const doc = store.doc.value;
  const m = modal.value;
  const showCatalog = Boolean(doc && store.editing.value && !store.fixed.value && catalogOpen.value);
  const catalogMod = useLazy(loadCatalog, showCatalog);
  const galleryMod = useLazy(loadGallery, m?.t === "gallery");
  const builderMod = useLazy(loadBuilder, m?.t === "builder");
  const dialogsMod = useLazy(loadDialogs, m?.t === "io" || m?.t === "reset" || m?.t === "presets" || m?.t === "settings");
  // Escape leaves edit mode when nothing else is open.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && store.editing.value && !modal.value && !editSignal.value && !catalogDrag.value && !(e.target as HTMLElement)?.closest?.("input,textarea,select")) store.editing.value = false; };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [store]);
  useSetupAndPulse(store);
  // The shell names the app; the title reports the mode or the open sheet.
  const embedded = inShell();
  const activeTitle = m?.t === "gallery" ? "Add widget" : m?.t === "builder" ? (m.edit ? "Edit widget" : "Build widget") : m?.t === "io" ? "Export or import"
    : m?.t === "reset" ? "Reset" : m?.t === "settings" ? "Widget settings" : store.editing.value ? "Editing" : "Overview";
  useEffect(() => { try { mini.ui?.setTitle?.(activeTitle, "Dashboard"); } catch { /* not hosted */ } }, [activeTitle]);
  useEffect(() => { const t = store.toastText.value; if (!t) return; const h = setTimeout(() => { if (store.toastText.value === t) store.toastText.value = undefined; }, 4200); return () => clearTimeout(h); }, [store.toastText.value]);

  return (
    <StoreCtx.Provider value={store}>
      <div class={`dash${store.editing.value ? " is-editing" : ""}${embedded ? " embedded" : ""}`}>
        {doc && <Toolbar store={store} embedded={embedded} />}
        <div class="dash-body">
        {showCatalog && catalogMod && <catalogMod.Catalog />}
        <div class="scroll" data-mini-region="content" data-mini-region-label="Dashboard">
          {store.loadError.value && <div class="blank" role="alert"><p class="bad-t">Couldn't load your dashboard: {store.loadError.value}</p><Button onClick={() => void store.load()}>Try again</Button></div>}
          {doc && <PulseStrip store={store} />}
          {doc && <SetupChecklist store={store} />}
          {doc && !store.editing.value && <SendChecks />}
          {doc && <Suggested store={store} />}
          {!doc ? !store.loadError.value && <div class="boot" role="status">Loading your dashboard…</div>
            : doc.items.length === 0 && !store.editing.value ? (
              <div class="blank">
                <span class="e-ic"><Icon name="grid" size={18} /></span>
                <h2>{store.fixed.value ? "No team widgets are available" : "Your dashboard is empty"}</h2>
                <p class="muted">{store.fixed.value ? "The widgets set by your organization aren't available in this workspace." : "Add widgets from your apps, or build your own."}</p>
                {!store.fixed.value && <div class="row-c"><Button kind="primary" icon="plus" onClick={() => { store.editing.value = true; catalogOpen.value = true; }}>Add widget</Button><Button onClick={() => store.resetToDefault()}>Use the default dashboard</Button></div>}
              </div>
            ) : <Grid />}
        </div>
        </div>
        <div class="sr" aria-live="polite" role="status">{store.announce.value}</div>
        {store.toastText.value && <div class="toast-pos"><Toast text={store.toastText.value} {...(store.presetUndo.value ? { action: "Undo", onAction: () => store.undoPreset() } : {})} /></div>}
        <ConfirmTile />
        {m?.t === "gallery" && galleryMod && <galleryMod.Gallery />}
        {m?.t === "builder" && builderMod && <builderMod.Builder edit={m.edit} seedAction={m.seed?.decl?.action} />}
        {m?.t === "io" && dialogsMod && <dialogsMod.IODialog />}
        {m?.t === "reset" && dialogsMod && <dialogsMod.ResetDialog />}
        {m?.t === "presets" && dialogsMod && <dialogsMod.PresetsDialog />}
        {m?.t === "settings" && dialogsMod && <dialogsMod.SettingsDialog instance={m.instance} />}
      </div>
    </StoreCtx.Provider>
  );
}
