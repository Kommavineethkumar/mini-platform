// Flow SET-39, the live half (the Browser's own setting `labsFrameRefused`, on by default since it came out of Labs): which framed tab
// a site refused to be shown in, so the page says so and offers a way to open it instead of a blank frame. The rules are
// core/frameRefused.ts.
//
// A frame that can be read is read for its own address, and nothing is asked. In Mini's panes it can't be, so once a frame has loaded
// the host asks the site for the same address's headers (`HEAD`: no page, no cookies, public addresses only) and only yes or no is kept,
// in memory, for that tab. Asked after the load, so the site has the address already; nobody else is told of it. With the setting off
// nothing is read, asked or kept.
import { computed, signal } from "@preact/signals";
import { frameRefused, refusesFraming } from "./core/frameRefused";
import { isWebUrl } from "./core/url";
import { mini, standalone } from "./mini";
import { settings } from "./state";

/** The Browser app's own setting (manifest `labsFrameRefused`), on for everyone since it came out of Labs. */
export const frameRefusedOn = computed(() => settings.value.labsFrameRefused === true);

/** What is known of the page in a tab's frame: its site refused to be shown there, or nobody could say. Nothing for a page that shows. */
export interface FrameWord { src: string; says: "refused" | "unsure" }
/** Per tab. Memory only. */
export const frameWords = signal<Readonly<Record<string, FrameWord>>>({});

/** Per tab: the address whose site was asked, or is being asked, since the frame was sent there. Memory only. */
const asked = new Map<string, { src: string; waiting: boolean }>();
const ASK_MS = 8000;

/** In Mini's opaque sandbox, WebKit reports even a caught document probe as a blocked frame access. */
export function readFrameDocument(frame: HTMLIFrameElement | undefined): Document | null {
  if (!frame || window.origin === "null") return null;
  try { return frame.contentDocument; } catch { return null; }
}

/** After a frame loads: note or clear a refusal for that tab. `src` is what the frame was asked to show. */
export function noteFrameLoad(tabId: string, src: string | undefined, href: string | null): void {
  if (!frameRefusedOn.value || !src) { forgetFrame(tabId); return; }
  // The Browser's own reload blanks the frame for a moment; that is not a refusal and keeps what was noted. The site is asked again.
  if (src === "about:blank") { asked.delete(tabId); return; }
  if (frameRefused(src, href)) { say(tabId, src, "refused"); return; }
  if (href !== null) { forgetFrame(tabId); return; }
  if (standalone) { say(tabId, src, "unsure"); return; } // no host to ask through
  const before = asked.get(tabId);
  if (before?.src === src) {
    // A second load at the same address: the page in the frame went on by itself, so there is one, and nobody knows its address.
    before.waiting = false;
    return;
  }
  // Reload: the note stays up while the site is asked again, so nothing blank shows in between.
  if (frameWords.value[tabId]?.src !== src) say(tabId, src, null);
  void askSite(tabId, src);
}

/** Ask the site itself whether it refuses. No answer, or one that says nothing, claims nothing. */
async function askSite(tabId: string, src: string): Promise<void> {
  if (!isWebUrl(src)) return;
  const mine = { src, waiting: true };
  asked.set(tabId, mine);
  let refuses: boolean | null = null;
  try {
    const url = new URL(src);
    url.hash = "";
    const r = await mini.net.fetch(url.href, { method: "HEAD", timeoutMs: ASK_MS });
    refuses = refusesFraming(r.status, r.headers);
  } catch { /* the site did not answer, or Mini may not ask it */ }
  if (asked.get(tabId) !== mine || !mine.waiting || !frameRefusedOn.value) return;
  mine.waiting = false;
  say(tabId, src, refuses === null ? "unsure" : refuses ? "refused" : null);
}

function said(tabId: string, src: string | undefined, says: FrameWord["says"]): string | undefined {
  const word = frameWords.value[tabId];
  return frameRefusedOn.value && word && word.says === says && word.src === src ? src : undefined;
}
/** The refused address of a tab, only while its frame is still asked for that address. */
export const refusedFor = (tabId: string, src: string | undefined): string | undefined => said(tabId, src, "refused");
/** The same for an address nobody could say it of: it may show, or be blank. */
export const unsureFor = (tabId: string, src: string | undefined): string | undefined => said(tabId, src, "unsure");

function say(tabId: string, src: string, says: FrameWord["says"] | null): void {
  const { [tabId]: was, ...rest } = frameWords.value;
  if (says ? was?.src === src && was.says === says : !was) return;
  frameWords.value = says ? { ...rest, [tabId]: { src, says } } : rest;
}

export function forgetFrame(tabId: string): void {
  asked.delete(tabId);
  say(tabId, "", null);
}

/**
 * Open the page in a new tab of the browser Mini is shown in. The shell opens it: a window opened from here would keep this pane's
 * sandbox, where sites can't sign anybody in and many refuse to open at all. An older shell does not answer; then it is opened from here.
 */
export function openRefusedOutside(url: string): void {
  const here = () => { window.open(url, "_blank", "noopener"); };
  if (standalone) { here(); return; }
  void mini.ui.openOutside(url).then((ok) => { if (!ok) here(); }, here);
}
