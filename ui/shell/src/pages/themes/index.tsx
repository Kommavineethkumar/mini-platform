// Themes: every theme pack as a whole window, in a row, scaled down. Mini (no pack) comes first, then the packs that ship with Mini,
// the installed ones and the person's own. The tabs under the row are the keyboard's way to the same thing as a click on a
// neighbour; Use writes through `choosePack`, the light/dark segment through the shell's existing setting, and nothing else.
import { useOverlayHold } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { choosePack } from "../../state/packLayout";
import { NO_PACK_PREVIEW } from "../../state/packPreview";
import { closeView, layout, resolvedTheme, setTheme } from "../../state/store";
import { installedPacks, isUserPack, BUILTIN_PACKS, themePackPref, userPacks } from "../../state/themePack";
import type { PageProps } from "../common/shell";
import { liveLayout } from "../settings/packSetters";
import { FramePreview, useWindowSize } from "./FramePreview";
import { belowFor, galleryList, scaleFor, stepIndex, usedIndex } from "./themesModel";
import "./themes.css";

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
  const { w, h } = useWindowSize();
  const scale = scaleFor(w, h);
  const below = belowFor(h, scale);
  const tabs = useRef<HTMLDivElement>(null);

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
    if (!choosePack(cur.id, liveLayout)) toast?.(`Mini could not use ${cur.name}`);
  };
  const done = () => {
    const item = layout.value.items.find((i) => i.appId === "core" && i.viewId === "themes");
    if (item) closeView(item.id);
  };
  // A pack that just became the one in use leaves the person where they were: on the same tab.
  useEffect(() => { if (picked === used) setPicked(null); }, [picked, used]);

  return (
    <section class="th-desk" aria-label="Themes" style={{ "--below": `${below}px` }}>
      <header class="th-top">
        <h1>Themes</h1>
        <fieldset class="th-seg" aria-label="Light or dark">
          <button type="button" aria-pressed={mode === "light"} onClick={() => setTheme("light")}>Light</button>
          <button type="button" aria-pressed={mode === "dark"} onClick={() => setTheme("dark")}>Dark</button>
        </fieldset>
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
          <p class="th-idea">{cur.idea}</p>
          <p class="th-meta">{[cur.frame && cur.frame[0].toUpperCase() + cur.frame.slice(1), isUsed && "In use"].filter(Boolean).join(" · ")}</p>
          <button type="button" class="th-use" disabled={isUsed} onClick={use}>{isUsed ? "In use" : `Use ${cur.name}`}</button>
        </div>
      </div>
    </section>
  );
}
