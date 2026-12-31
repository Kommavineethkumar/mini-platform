// Themes: every theme pack as a whole window, in a row, scaled down. Mini (no pack) comes first, then the packs that ship with Mini,
// the installed ones and the person's own. The tabs under the row are the keyboard's way to the same thing as a click on a
// neighbour; Use writes through `choosePack` (swept in by the Theme wipe lab when it is on), the light/dark/system segment through the shell's existing setting, and nothing else.
import { useOverlayHold } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { NO_PACK_PREVIEW } from "../../state/packPreview";
import { focusOrigin, releaseFocus, returnFocus } from "../../frame/focusReturn";
import { closeView, layout, resolvedTheme, themePref, type ThemePref } from "../../state/store";
import { switchPack, switchTheme } from "../../state/themeWipeShell";
import { PACK_STRENGTHS, packStrength, setPackStrength, type PackStrength } from "../../state/packStrength";
import { effectiveLook } from "../../state/glass";
import { installedPacks, isUserPack, BUILTIN_PACKS, packById, themePackPref, userPacks } from "../../state/themePack";
import type { PageProps } from "../common/shell";
import { useSettleSm } from "../common/hooks";
import { isTab } from "../common/rowKeys";
import { FramePreview, useWindowSize } from "./FramePreview";
import { belowFor, galleryList, scaleFor, stepIndex, usedIndex } from "./themesModel";
import "./themes.css";

/** What Tab stops at on the desk: the tab list answers through its selected tab, a neighbour's window through that list. */
const STOPS = 'button:not([disabled]):not([tabindex="-1"])';
/** Layers that open over the desk and keep their own focus: the palette, a dialog, a menu, a toast. */
const ABOVE = '[aria-modal="true"], [role="dialog"], .mini-menu, .palette, .toasts';

const GLASS_WHY = "Liquid Glass draws its own colour under this theme.";
/** The three choices of Settings › Appearance, so a person whose Mini follows the system can go back to that here. */
const THEMES: readonly { value: ThemePref; label: string }[] = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }];
const STRENGTH_LABEL: Record<PackStrength, string> = { low: "Low", medium: "Medium", high: "High" };

export function ThemesPage({ toast }: PageProps) {
  useOverlayHold("themes");
  const list = galleryList(BUILTIN_PACKS, installedPacks.value.filter((p) => !isUserPack(p.id)), userPacks.value);
  const used = usedIndex(list, themePackPref.value);
  const [picked, setPicked] = useState<number | null>(null);
  // The page opens on the pack in use; after that the person's own choice stands, kept inside the list when it shrinks.
  const at = Math.min(picked ?? used, list.length - 1);
  const cur = list[at] ?? list[0];
  const isUsed = at === used;
  const mode = resolvedTheme.value;
  // Under Liquid Glass a pack that says "any" keeps its surfaces out of the way, so strength would change nothing here.
  const inUsePack = packById(themePackPref.value);
  const glassHides = effectiveLook.value === "liquid" && inUsePack?.material === "any";
  const { w, h } = useWindowSize();
  const scale = scaleFor(w, h);
  const below = belowFor(h, scale);
  const tabs = useRef<HTMLDivElement>(null);
  const desk = useRef<HTMLElement>(null);
  // Another theme picked: its words settle into place under the tabs while the previews slide (never on the desk's first paint).
  const idea = useRef<HTMLParagraphElement>(null);
  useSettleSm(idea, cur.tabId);

  const focusTab = (i: number) => {
    const id = list[i]?.tabId;
    if (id) tabs.current?.querySelector<HTMLElement>(`[id="${id}"]`)?.focus();
  };
  const select = (i: number) => setPicked(i);
  const onKey = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const next = stepIndex(e.key, at, list.length);
    if (next === null) return;
    e.preventDefault();
    select(next);
    focusTab(next);
  };
  const use = () => {
    if (isUsed) return;
    // Focus moves to the tab before Use is disabled, so it is not lost to the page.
    focusTab(at);
    if (!switchPack(cur.id)) toast?.(`Mini could not use ${cur.name}`);
  };
  const done = () => {
    const item = layout.value.items.find((i) => i.appId === "core" && i.viewId === "themes");
    if (item) closeView(item.id);
  };
  // The desk covers the whole window, so everything else in the shell is out of sight under it. Focus comes onto the desk when it
  // opens, comes back to it if it lands on something underneath, and returns to where it was when the desk closes. Tab goes round
  // the desk's own controls and Escape is Done, both only while the desk has the keys: a layer above it keeps its own.
  const doneRef = useRef(done);
  doneRef.current = done;
  useEffect(() => {
    const el = desk.current;
    if (!el) return;
    const from = focusOrigin();
    const home = () => el.querySelector<HTMLElement>('.th-tab[aria-selected="true"]')?.focus({ preventScroll: true });
    if (!el.contains(document.activeElement)) home();
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof Element) || el.contains(t) || t.closest(ABOVE) || !el.getClientRects().length) return;
      home();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !el.getClientRects().length) return;
      const a = document.activeElement;
      const onPage = !a || a === document.body;
      if (!onPage && !el.contains(a)) return;
      if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); doneRef.current(); return; }
      if (!isTab(e)) return;
      const stops = [...el.querySelectorAll<HTMLElement>(STOPS)];
      const first = stops[0], last = stops[stops.length - 1];
      if (!first || !last) return;
      if (onPage) { e.preventDefault(); home(); }
      else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKey);
      if (!releaseFocus()) returnFocus(from);
    };
  }, []);
  // A pack that just became the one in use leaves the person where they were: on the same tab.
  useEffect(() => { if (picked === used) setPicked(null); }, [picked, used]);

  return (
    <section ref={desk} class="th-desk" aria-label="Themes" style={{ "--below": `${below}px` }}>
      <header class="th-top">
        <h1>Themes</h1>
        <fieldset class="th-seg" aria-label="Light, dark or system">
          {THEMES.map((t) => <button type="button" key={t.value} aria-pressed={themePref.value === t.value} onClick={() => switchTheme(t.value)}>{t.label}</button>)}
        </fieldset>
        {inUsePack && <fieldset class="th-seg" aria-label="Strength" aria-describedby={glassHides ? "th-strength-why" : undefined} title={glassHides ? GLASS_WHY : undefined} disabled={glassHides}>
          {PACK_STRENGTHS.map((v) => (
            <button type="button" key={v} aria-pressed={packStrength.value === v} onClick={() => setPackStrength(v)}>{STRENGTH_LABEL[v]}</button>
          ))}
        </fieldset>}
        {inUsePack && glassHides && <span id="th-strength-why" class="th-meta">{GLASS_WHY}</span>}
        <button type="button" class="th-txt" onClick={done}>Done</button>
      </header>

      <div class="th-row" style={{ height: h * scale }}>
        {list.map((e, i) => Math.abs(i - at) <= 1 && (
          <FramePreview key={e.tabId} packId={e.id ?? NO_PACK_PREVIEW} mode={mode} scale={scale} offset={(i - at) as -1 | 0 | 1}
            title={`${e.name} theme`} onPick={() => select(i)} />
        ))}
      </div>

      <div class="th-info">
        <div class="th-tabs" role="tablist" aria-label="Themes" ref={tabs} onKeyDown={onKey}>
          {list.map((e, i) => (
            <button type="button" role="tab" class="th-tab" id={e.tabId} key={e.tabId} aria-selected={i === at} aria-controls="themes-panel"
              aria-describedby={i === used ? "themes-used" : undefined} tabIndex={i === at ? 0 : -1} data-used={i === used ? "" : undefined}
              onClick={() => select(i)}>{e.name}</button>
          ))}
        </div>
        <span id="themes-used" class="th-sr">In use</span>
        <div id="themes-panel" role="tabpanel" class="th-panel" aria-labelledby={cur.tabId}>
          <p ref={idea} class="th-idea">{cur.idea}</p>
                    <button type="button" class="th-use" disabled={isUsed} onClick={use}>{isUsed ? "In use" : `Use ${cur.name}`}</button>
        </div>
      </div>
    </section>
  );
}
