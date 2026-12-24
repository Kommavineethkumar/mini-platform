// Your page after a change (Labs, `labsPageAfter`): what became of the page the person is building once a run here changed files
// (`coding.look`, @mini/sdk/page-look). As a run begins the Browser is asked to keep how the pages from this computer look; once it
// ended and changed files, to look again. For the person's eyes: no model, and no tool of the Agent, is given any of it.
import type { LinkConsumer } from "@mini/sdk/link";
import { LOOK_HOLD, LOOK_LINK, LOOK_PICTURE, LOOK_RANGE, LOOK_SHOW, LOOK_TURN, type Look, parseLookPicture, parseLooks } from "@mini/sdk/page-look";
import type { SitePicture } from "@mini/sdk/site";
import { useEffect, useState } from "preact/hooks";
import { readSettings } from "../../core/settings";
import { latestChange } from "../afterChanges";
import type { Controller, UiState } from "../controller";

const PLACE = /^\$\{[^}]+\}\//;
/** A path as the page's server may name it: without the marker of the workspace folder. */
const named = (file: string): string => file.replace(PLACE, "");
/** As many as one call may carry (4 KB); the page only has to use one of them. */
export function filesFor(files: readonly string[]): string[] {
  const out: string[] = [];
  let used = 0;
  for (const f of files.map(named)) { used += f.length + 4; if (used > 3000) break; out.push(f); }
  return out;
}
/** The chats that are at work now. */
const atWork = (s: UiState): Set<string> => new Set([...Object.entries(s.sessions).filter(([, x]) => x.running).map(([id]) => id), ...(s.session.running && s.session.conversationId ? [s.session.conversationId] : [])]);

export class PageWatch {
  looks: Look[] = [];
  private link: LinkConsumer | null = null;
  private busy = new Set<string>();
  /** Chats whose run began while the Browser was there, and when. */
  private readonly held = new Map<string, number>();
  private readonly told = new Set<() => void>();
  private readonly off: () => void;

  constructor(private readonly c: Controller) {
    this.off = c.subscribe(() => this.follow());
    this.follow();
  }

  private follow(): void {
    const s = this.c.state, on = readSettings(this.c.mini.settings ?? undefined).labsPageAfter;
    if (on && !this.link) this.open(); else if (!on && this.link) this.shut();
    if (!this.link) return;
    const now = atWork(s), before = this.busy;
    this.busy = now;
    for (const id of now) if (!before.has(id)) this.hold(id);
    // The chat's own list of what was changed is there only while the chat is open: one that ends out of sight is looked at when it is opened.
    const { conv } = s, since = conv && this.held.get(conv.id);
    if (!conv || since === undefined || now.has(conv.id) || conv.worktree) return;
    const change = latestChange(conv);
    if (!change?.files.length || change.at < since) return;
    this.held.delete(conv.id);
    void this.link.call(LOOK_TURN, { key: conv.id, files: filesFor(change.files) }).catch(() => { /* the Browser went away: nothing is said */ });
  }

  private hold(chat: string): void {
    const at = Date.now();
    this.held.delete(chat);
    void this.link?.call(LOOK_HOLD, { key: chat }).then((r) => { if ((r as { ok?: unknown } | null)?.ok === true) { this.held.set(chat, at); this.follow(); } }, () => { /* no Browser open: there is no page to speak of */ });
  }

  private open(): void {
    const link = this.c.mini.link?.consume?.(LOOK_LINK, { range: LOOK_RANGE });
    if (!link) return;
    this.link = link;
    const set = (looks: Look[]) => { this.looks = looks; for (const fn of this.told) fn(); };
    link.on("state", (v) => set(parseLooks(v)));
    link.on("status", (s) => { if (s.state !== "up") { this.held.clear(); set([]); } });
  }
  private shut(): void { this.link?.close(); this.link = null; this.busy.clear(); this.held.clear(); this.looks = []; for (const fn of this.told) fn(); }

  /** What to say under the run that changed files at `changed`; nothing of an earlier run's. */
  of(chat: string, changed: number): Look | undefined { return this.looks.find((l) => l.key === chat && l.at >= changed); }
  async picture(chat: string): Promise<SitePicture | null> { return this.link ? this.link.call(LOOK_PICTURE, { key: chat }).then(parseLookPicture, () => null) : null; }
  show(chat: string): void { void this.link?.call(LOOK_SHOW, { key: chat }).catch(() => { /* it was closed */ }); }
  listen(fn: () => void): () => void { this.told.add(fn); return () => { this.told.delete(fn); }; }
  close(): void { this.off(); this.shut(); }
}

let watch: PageWatch | null = null;
/** Once per view that has a chat. */
export function installPageWatch(c: Controller): void { watch?.close(); watch = c.mini.link ? new PageWatch(c) : null; }

export function usePageLook(chat: string, changed: number): { look: Look; picture: SitePicture | null; show(): void } | null {
  const [, again] = useState(0), [got, setGot] = useState<{ at: number; picture: SitePicture | null } | null>(null);
  useEffect(() => watch?.listen(() => again((n) => n + 1)), []);
  const look = watch?.of(chat, changed), at = look?.look === "changed" ? look.at : 0;
  useEffect(() => {
    let on = true;
    if (at) void watch?.picture(chat).then((picture) => { if (on) setGot({ at, picture }); });
    return () => { on = false; };
  }, [chat, at]);
  return look ? { look, picture: at && got?.at === at ? got.picture : null, show: () => watch?.show(chat) } : null;
}
