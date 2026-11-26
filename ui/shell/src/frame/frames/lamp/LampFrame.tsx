// Lamp, the frame of the Night pack (ui/mock/designs/night.*): a 44px rail of dim app icons, a 42px strip of quiet titles
// for the app in focus, and one line of light that glides under the current title. In a split, each pane wears a small tag
// and the same light along its top edge when it has the focus. Styles: lamp.css, all under :root[data-frame="lamp"].
//
// Layout every frame copies: frames/<name>/<Name>Frame.tsx (Chrome, PaneHead, the FrameDef) and frames/<name>/<name>.css.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon } from "@mini/kit";
import { api } from "../../../api/client";
import type { SbEntry } from "../../../state/sidebarModel";
import { keyOf } from "../../../state/sidebarModel";
import { categoryIcon, openApp } from "../../../state/launcher";
import { focused, itemTitle, openCore, paletteOpen, titles } from "../../../state/store";
import { sidebarCommand } from "../../sidebar/commands";
import { WindowCaption } from "../../WindowCaption";
import { windowDrag } from "../../windowDrag";
import { FrameField } from "../FrameField";
import { frameApps, frameLists, frameUserName, type ChromeList } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";

/** The light keeps this much room on either side of the current title when it scrolls the strip to show it (as the mock). */
const SCROLL_MARGIN = 24;

/** The strip's titles: the focused app's first non-empty list (its tabs, else its chats, else its own kinds), never another app's. */
export function stripEntries(lists: readonly ChromeList[], appId: string | null): SbEntry[] {
  if (!appId) return [];
  for (const l of lists) {
    const mine = l.entries.filter((e) => e.appId === appId);
    if (mine.length) return mine;
  }
  return [];
}

/** The small mark before a title: a breathing dot while it works, a still one while it holds something unread. */
export function stripState(e: SbEntry): "working" | "new" | undefined {
  if (e.state?.loading || e.state?.agent) return "working";
  return e.state?.unread ? "new" : undefined;
}

// ───────────── the rail: dim icons that wake up on hover and focus ─────────────

function Rail() {
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const name = frameUserName.value;
  return (
    <nav class="lamp-rail" aria-label="Apps" data-mini-region="shell.sidebar" data-mini-region-label="Apps">
      <div class="lamp-apps">
        {apps.map(({ app, open, current, working }) => {
          const label = working ? `${app.manifest.name}, working` : app.manifest.name;
          return (
            <button key={app.id} type="button" class="lamp-rb" aria-label={label} title={label} aria-current={current ? "true" : undefined}
              data-open={open && !current ? "" : undefined} onClick={() => openApp(app)}>
              <AppIcon src={api.iconUrl(app.id)} size={17} fallback={categoryIcon(app)} />
              {working && <i class="lamp-bz" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <button type="button" class="lamp-rb lamp-pal" aria-label="Search everything" title="Search everything" onClick={() => { paletteOpen.value = true; }}>
        <Icon name="search" size={17} stroke={1.6} />
      </button>
      <button type="button" class="lamp-rb lamp-me" aria-label={`${name}. Account`} title={name} onClick={() => openCore("settings", "accounts")}>
        <i class="lamp-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</i>
      </button>
    </nav>
  );
}

// ───────────── the strip: quiet titles, and the lamp that slides under the current one ─────────────

/**
 * Put the light under the current title. Measured against the scroll box the light lives in (`.lamp-tabs`), in that box's
 * content coordinates, so a scrolled strip still lines up; then the box scrolls just enough to show the title.
 */
function placeLamp(box: HTMLElement, lamp: HTMLElement) {
  const cur = box.querySelector<HTMLElement>('.lamp-hit[aria-current="true"] > span');
  if (!cur) { lamp.style.setProperty("--lw", "0px"); return; }
  const b = box.getBoundingClientRect(), r = cur.getBoundingClientRect();
  const x = r.left - b.left + box.scrollLeft;
  lamp.style.setProperty("--lx", `${x}px`);
  lamp.style.setProperty("--lw", `${r.width}px`);
  const a = x - SCROLL_MARGIN, z = x + r.width + SCROLL_MARGIN;
  if (a < box.scrollLeft) box.scrollLeft = a;
  else if (z > box.scrollLeft + box.clientWidth) box.scrollLeft = z - box.clientWidth;
}

function Strip() {
  const f = focused.value;
  const rows = stripEntries(frameLists.value, f?.appId ?? null);
  const working = !!f && frameApps.value.some((a) => a.current && a.working);
  const selected = rows.find((e) => e.selected);
  const selectedKey = selected ? keyOf(selected) : null;
  // A press moves the light at once; the app's own answer (a new selection) takes over when it comes.
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [selectedKey, f?.appId]);
  const currentKey = picked && rows.some((e) => keyOf(e) === picked) ? picked : selectedKey;

  const box = useRef<HTMLDivElement>(null);
  const lamp = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (box.current && lamp.current) placeLamp(box.current, lamp.current); });
  useEffect(() => {
    const b = box.current, l = lamp.current;
    if (!b || !l) return;
    // The first placement is not animated, so the line does not fly in from the corner.
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => l.setAttribute("data-ready", "")); });
    if (typeof ResizeObserver === "undefined") return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
    const ro = new ResizeObserver(() => placeLamp(b, l));
    ro.observe(b);
    const list = b.firstElementChild;
    if (list) ro.observe(list);
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); ro.disconnect(); };
  }, []);

  // With nothing listed, the view in focus is the one title, so the light still says where you are.
  const lone = f && !rows.length ? (titles.value[f.id]?.title || itemTitle(f).title || itemTitle(f).app) : "";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: pressing the strip's empty part drags the window, a pointer-only gesture with no keyboard counterpart (the shell's own top band does the same)
    <header class="lamp-strip" data-working={working ? "" : undefined} onMouseDown={(e) => windowDrag(e as MouseEvent)}>
      <div ref={box} class="lamp-tabs">
        <ul class="lamp-tl" aria-label={f ? `${itemTitle(f).app} titles` : "Titles"}>
          {rows.map((e) => {
            const key = keyOf(e), on = key === currentKey;
            const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
            return (
              <li key={key} class="lamp-tb" data-st={stripState(e)}>
                <button type="button" class="lamp-hit" title={hint} aria-current={on ? "true" : undefined}
                  onClick={() => { setPicked(key); void sidebarCommand(e, "activate"); }}>
                  <span>{e.title}</span>
                </button>
                {e.kind === "tab" && (
                  <button type="button" class="lamp-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void sidebarCommand(e, "close")}>
                    <Icon name="x" size={11} stroke={2} />
                  </button>
                )}
              </li>
            );
          })}
          {lone && <li class="lamp-tb"><span class="lamp-hit" aria-current="true"><span>{lone}</span></span></li>}
        </ul>
        <span ref={lamp} class="lamp-light" aria-hidden="true" />
      </div>
      <span class="lamp-grow" />
      <WindowCaption />
    </header>
  );
}

export function LampChrome() {
  return <><Rail /><Strip /></>;
}

// ───────────── a pane: the tag in a split, and the field's underline for Browser ─────────────

export function LampPaneHead({ item, multi, onPointerDown }: PaneHeadProps) {
  const t = itemTitle(item);
  const title = titles.value[item.id]?.title || t.title;
  return (
    <>
      {multi && (
        <div class="lamp-tag" onPointerDown={onPointerDown} title="Drag to move this view" data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
          <span data-crumb="">{t.app}</span>
          {title && title !== t.app && <span>{title}</span>}
        </div>
      )}
      <FrameField item={item} class="lamp-field" />
    </>
  );
}

export const lamp: FrameDef = { id: "lamp", Chrome: LampChrome, PaneHead: LampPaneHead, field: "pane" };
