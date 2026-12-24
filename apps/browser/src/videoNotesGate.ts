// Notes on a video (Labs, the Browser's own switch `labsVideoNotes`, off by default; docs/design/video-notes.md): the small part the
// Browser always has. Everything else (videoNotes.ts, core/videoNotes*.ts, ui/VideoNotes.tsx) loads once the switch is on.
import { computed, effect, signal } from "@preact/signals";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { settings, tabs } from "./state";

export const videoNotesOn = computed(() => settings.value.labsVideoNotes === true);

/** The page in front has a long video, or one in another site's frame (`framed`: a menu row and no chip). `n`: its notes so far. */
export const videoHere = signal<{ tabId: string; n: number; framed?: true } | null>(null);
/** The tabs whose panel is open. It shows beside the page of the tab in front. */
export const videoPanels = signal<ReadonlySet<string>>(new Set());

/** Any web page of the person's, a private one too. Never an Agent's. */
export const mayNote = (tab: Tab | null | undefined): tab is Tab => !!tab && !tab.agent && isWebUrl(tab.url);
export const videoPanelOpen = (tab: Tab | null | undefined): boolean => videoNotesOn.value && mayNote(tab) && videoPanels.value.has(tab.id);

export function openVideoNotes(tab: Tab | null | undefined): boolean {
  if (!videoNotesOn.peek() || !mayNote(tab)) return false;
  if (!videoPanels.peek().has(tab.id)) videoPanels.value = new Set([...videoPanels.peek(), tab.id]);
  return true;
}
export function closeVideoNotes(tabId: string): void {
  if (videoPanels.peek().has(tabId)) videoPanels.value = new Set([...videoPanels.peek()].filter((id) => id !== tabId));
}
export const toggleVideoNotes = (tab: Tab | null | undefined): void => { if (tab && videoPanels.peek().has(tab.id)) closeVideoNotes(tab.id); else openVideoNotes(tab); };

/** The chip's words: how many notes there are, once there are some. */
export const videoChip = (n: number): string => (n && n < 100 ? `Video notes \u00b7 ${n}` : "Video notes");

/** A link to a moment, pressed in Notes, while its page is open in a tab of the person's own: go there, in place of a second copy. */
export async function goToMoment(url: string): Promise<boolean> {
  if (!/:~:mini-t=\d*$/.test(url) || !videoNotesOn.peek() || !tabs.peek().tabs.some((t) => !t.sleeping && mayNote(t))) return false;
  try { return await (await import("./videoNotes")).goToMoment(url); } catch { return false; }
}

export function watchVideoNotesLab(): () => void {
  let was = false;
  return effect(() => {
    const on = videoNotesOn.value;
    if (on === was) return;
    was = on;
    if (!on) { videoHere.value = null; videoPanels.value = new Set(); }
    void import("./videoNotes").then((m) => { if (videoNotesOn.peek() !== on) return; if (on) m.startVideoNotes(); else m.stopVideoNotes(); }).catch(() => {});
  });
}
