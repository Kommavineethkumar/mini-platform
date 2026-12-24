// "This app" in the Look panel (docs/design/quick-style/DESIGN.md "Per-app looks"): while an app's view has the focus, give that
// app its own accent and Increase contrast, or keep the global ones. Only the app's frames change (state/appLooks.ts); Mini's own
// chrome keeps the global look. Hidden for the shell's own pages and for an app that is not installed (any more).
import { useRef } from "preact/hooks";
import { AppIcon, Icon, Segmented } from "@mini/kit";
import "./thisAppLook.css";
import { api } from "../api/client";
import { ACCENTS, accentPref, contrastPref, type Accent, type Contrast } from "../state/appearance";
import { appLooks, resetAppLook, setAppLook } from "../state/appLooks";
import { apps, focused, resolvedTheme } from "../state/store";
import { CORE } from "../state/layout";
import { announce } from "../state/announce";

type AccentChoice = Accent | "global";
type ContrastChoice = Contrast | "global";
const SYSTEM_SWATCH = "conic-gradient(#ff3b30, #ff9500, #ffcc00, #34c759, #007aff, #af52de, #ff2d55, #ff3b30)";
const swatch = (a: Accent) => { const x = ACCENTS.find((v) => v.id === a); return !x || a === "system" ? SYSTEM_SWATCH : resolvedTheme.value === "dark" ? x.dark : x.light; };

/** The installed app whose view has the focus, or null (a shell page, nothing focused, an app that is gone). */
export function focusedApp(): { id: string; name: string } | null {
  const item = focused.value;
  if (!item || item.appId === CORE) return null;
  const app = apps.value.find((a) => a.id === item.appId);
  return app ? { id: app.id, name: app.manifest?.name || app.id } : null;
}

export function ThisAppSection() {
  const app = focusedApp();
  const ref = useRef<HTMLDivElement>(null);
  if (!app) return null;
  const own = appLooks.value[app.id] ?? {};
  const has = !!(own.accent || own.contrast);
  const installed = apps.value.map((a) => a.id);
  const accent: AccentChoice = own.accent ?? "global";
  const items: { value: AccentChoice; label: string; bg: string }[] = [
    { value: "global", label: `Use global (${ACCENTS.find((a) => a.id === accentPref.value)?.label ?? "System"})`, bg: swatch(accentPref.value) },
    ...ACCENTS.map((a) => ({ value: a.id as AccentChoice, label: a.label, bg: swatch(a.id) })),
  ];
  const pickAccent = (v: AccentChoice) => {
    if (!setAppLook(app.id, { accent: v === "global" ? null : v }, installed)) { announce("Too many apps have their own look. Reset one in Settings first."); return; }
  };
  const pickContrast = (v: ContrastChoice) => {
    if (!setAppLook(app.id, { contrast: v === "global" ? null : v }, installed)) announce("Too many apps have their own look. Reset one in Settings first.");
  };
  // One tab stop, arrows move and choose (WAI-ARIA radio group), like the panel's other swatch rows.
  const move = (e: KeyboardEvent) => {
    const i = Math.max(0, items.findIndex((it) => it.value === accent));
    const k = e.key;
    const n = k === "Home" ? 0 : k === "End" ? items.length - 1 : k === "ArrowRight" || k === "ArrowDown" ? (i + 1) % items.length : k === "ArrowLeft" || k === "ArrowUp" ? (i - 1 + items.length) % items.length : -1;
    if (n < 0) return;
    e.preventDefault();
    pickAccent(items[n]!.value);
    requestAnimationFrame(() => ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[n]?.focus());
  };
  return (
    <section class="qs-sec qs-app" aria-labelledby="qs-h-app">
      <h3 class="qs-h" id="qs-h-app">This app</h3>
      <div class="qs-app-who">
        <AppIcon src={api.iconUrl(app.id)} size={16} />
        <span class="qs-app-n" title={app.id}>{app.name}</span>
        <span class="qs-app-st">{has ? "Own look" : "Global look"}</span>
      </div>
      <div class="qs-row"><span class="qs-l">Accent</span><div class="qs-c">
        <div ref={ref} role="radiogroup" aria-label={`Accent colour for ${app.name}`} class="qs-swatches" onKeyDown={move}>
          {items.map((it) => {
            const on = it.value === accent;
            return (
              <button key={it.value} type="button" role="radio" aria-checked={on} aria-label={it.label} title={it.label} tabIndex={on ? 0 : -1} onClick={() => pickAccent(it.value)}>
                <span class={`qs-sw${it.value === "global" ? " qs-sw-global" : ""}`} aria-hidden="true" style={{ background: it.bg }} />
              </button>
            );
          })}
        </div>
      </div></div>
      <div class="qs-row"><span class="qs-l">Contrast</span><div class="qs-c">
        <Segmented<ContrastChoice> kind="choice" label={`Increase contrast for ${app.name}`} value={own.contrast ?? "global"} onChange={pickContrast}
          items={[{ value: "global", label: contrastPref.value === "more" ? "Global (on)" : "Global" }, { value: "system", label: "System" }, { value: "more", label: "On" }]} />
      </div></div>
      {has && (
        <div class="qs-chips">
          <button type="button" class="qs-btn" onClick={() => { resetAppLook(app.id); announce(`${app.name} follows the global look again.`); }}><Icon name="refresh" size={12} />Reset this app</button>
        </div>
      )}
    </section>
  );
}
