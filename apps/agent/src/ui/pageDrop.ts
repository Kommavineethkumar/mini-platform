// A Browser tab dropped on a chat (CONTRACT § 5, "Pages dropped on a view"; the tab's menu has the same). It is what picking the tab
// in the "@" list does: its page is read by its id, once, and waits as a chip on the message being written. Nothing is sent. A tab
// the list does not offer (asleep, snoozed, an agent's own) is not woken for it: the chip then holds its title and address only.
import type { MiniPages, PagesAnswer, TakenPage } from "@mini/sdk";
import { CHAT_BOX } from "../seams";
import { pagePickOf, type OpenTab, type PagePick } from "./composerAdd";
import type { AttachSource } from "./uiState";

/** What this needs of the controller. */
export interface PageDropController {
  subscribe(fn: () => void): () => void;
  openTabs(): Promise<OpenTab[]>;
  attachSources(): AttachSource[];
  attachTabGroup(src: AttachSource | undefined, tabs: readonly { id: string; title: string }[]): Promise<void>;
  attachLink(p: PagePick): void;
}

/** The chat's message box, on screen. With no model chosen it is disabled: there is nothing to attach a page for yet. */
const box = (doc: Document): HTMLTextAreaElement | null => doc.querySelector<HTMLTextAreaElement>(`${CHAT_BOX} textarea:not(:disabled)`);

export async function attachPages(c: PageDropController, pages: readonly TakenPage[], doc: Document = document): Promise<PagesAnswer> {
  const at = box(doc);
  if (!at) return { ok: false, reason: "Open a chat first, then attach the page." };
  if (at.readOnly) return { ok: false, reason: "This chat cannot be written in now, so the page was not attached." };
  const open = new Map((await c.openTabs()).map((t) => [t.id, t]));
  const read = pages.flatMap((p) => { const t = p.tabId ? open.get(p.tabId) : undefined; return t ? [{ id: t.id, title: t.title }] : []; });
  // Not waited for: the box shows the read, and says what could not be read, by itself. The person may be asked to allow it first.
  if (read.length) void c.attachTabGroup(c.attachSources().find((s) => s.kind === "page"), read);
  const links = pages.filter((p) => !p.tabId || !open.has(p.tabId)).map((p) => pagePickOf(p.url, p.title));
  for (const l of links) if (l) c.attachLink(l);
  if (!read.length && !links.some(Boolean)) return { ok: false, reason: "That address is too long to attach." };
  at.focus();
  return { ok: true };
}

/** Say when a chat with a message box is on screen, and take the pages dropped on it. */
export function watchPageDrops(c: PageDropController, api: MiniPages | undefined, doc: Document = document): () => void {
  if (!api) return () => {};
  let queued = false, stopped = false;
  const say = () => { queued = false; if (!stopped) api.into(box(doc) ? "chat" : null); };
  // After the view has drawn the change: which page is on screen is only known then.
  const soon = () => { if (!queued) { queued = true; setTimeout(say, 0); } };
  const offTake = api.onTake(({ pages }) => attachPages(c, pages, doc)), off = c.subscribe(soon);
  say(); soon();
  return () => { stopped = true; off(); offTake(); api.into(null); };
}
