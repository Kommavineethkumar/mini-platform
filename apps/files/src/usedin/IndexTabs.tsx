// Where a file is used (Labs): index tabs along the foot of the sheet, one for each app whose things point at the open file, like
// the paper tabs people stick on a document to find a place again. Pressing one draws up a slip with those places; a press on a
// place opens it in its own app.
import type { JSX } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { AppIcon, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { FileUse } from "@mini/sdk/fileUses";
import type { AppUses } from "./client";
import { countWords } from "./words";
import "./usedin.css";

/** Tabs shown before "More" (docs/dev/SIMPLE_FIRST.md). */
export const TABS_SHOWN = 5;

const iconOf = (appId: string) => `${mini.hostUrl.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(appId)}/icon`;
/** The line under a place's title: the words that name the file, or that it is drawn there. */
export const placeWords = (use: FileUse): string => (use.how === "shows" ? "Shown as a picture" : use.line ?? (use.how === "runs" ? "Runs on this file" : "Names this file"));
const place = (i: number) => ({ "--i": i }) as JSX.CSSProperties;

export function IndexTabs({ apps, onOpen }: { apps: readonly AppUses[]; onOpen: (app: AppUses, use: FileUse) => void }) {
  const id = useId(), root = useRef<HTMLElement>(null);
  const [open, setOpen] = useState<string>();
  const [all, setAll] = useState(false);
  const shown = all ? apps : apps.slice(0, TABS_SHOWN), more = apps.length - shown.length;
  const app = apps.find((a) => a.appId === open);
  const rest = app ? app.total - new Set(app.uses.map((u) => u.id)).size : 0;
  const tab = (appId: string) => root.current?.querySelector<HTMLElement>(`[data-app="${CSS.escape(appId)}"]`);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(undefined); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open]);
  return <section ref={root} class="used" aria-label="Where this file is used" data-mini-region="preview/used" data-mini-region-label="Where this file is used"
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !app || event.defaultPrevented) return;
      event.preventDefault(); event.stopPropagation();
      setOpen(undefined);
      tab(app.appId)?.focus({ preventScroll: true });
    }}>
    <div class="used-tabs">
      {shown.map((a, i) => <button type="button" key={a.appId} class="used-tab" style={place(i % TABS_SHOWN)} data-app={a.appId} aria-expanded={a.appId === open} aria-controls={a.appId === open ? `${id}-slip` : undefined}
        onClick={() => setOpen((was) => (was === a.appId ? undefined : a.appId))}>
        <AppIcon src={iconOf(a.appId)} size={14} /><span class="used-app">{a.appName}</span><span class="used-count">{a.total.toLocaleString("en-US")}</span>
        <span class="sr-only">{countWords([{ appName: a.appName, n: a.total, noun: a.noun }])}</span>
      </button>)}
      {more > 0 && <button type="button" class="used-tab" style={place(TABS_SHOWN)} onClick={() => {
        setAll(true);
        // The button goes; the keyboard goes on to the first tab it brought.
        const next = apps[TABS_SHOWN]?.appId;
        requestAnimationFrame(() => { if (next) tab(next)?.focus({ preventScroll: true }); });
      }}>More<span class="used-count">{more}</span></button>}
    </div>
    {app && <div key={app.appId} id={`${id}-slip`} class="used-slip" role="group" aria-label={`In ${app.appName}`}>
      <ul>{app.uses.map((use) => <li key={`${use.id}\n${use.path}`}><button type="button" class="used-place" onClick={() => onOpen(app, use)}>
        <Icon name={use.how === "shows" ? "image" : use.how === "runs" ? "play" : "link"} size={13} />
        <span class="used-what"><strong>{use.title}</strong><span>{placeWords(use)}</span></span>
      </button></li>)}</ul>
      {rest > 0 && <p class="used-rest">And {rest.toLocaleString("en-US")} more in {app.appName}.</p>}
    </div>}
  </section>;
}
