// Your page after a change (Labs, `labsPageAfter`): what became of the page the person is building once a run here changed files
// (`coding.look`, @mini/sdk/page-look). As a run begins the Browser is asked to keep how the pages from this computer look; once it
// ended and changed files, to look again. For the person's eyes: no model, and no tool of the Agent, is given any of it.
import type { LinkConsumer } from "@mini/sdk/link";
import { LOOK_HOLD, LOOK_LINK, LOOK_PICTURE, LOOK_RANGE, LOOK_SHOW, LOOK_TURN, type Look, parseLookPicture, parseLooks } from "@mini/sdk/page-look";
import type { SitePicture } from "@mini/sdk/site";
import { useEffect, useState } from "preact/hooks";
import { readSettings } from "../../core/settings";
import { fileCopyOf } from "../../core/stain-copies";
import type { Run } from "../../core/types";
import type { Controller, UiState } from "../controller";

/** As many as one call may carry (4 KB); the page only has to use one of them. */
export function filesFor(files: readonly string[]): string[] {
  const out: string[] = [];
  let used = 0;
  for (const f of files) { used += f.length + 4; if (used > 3000) break; out.push(f); }
  return out;
}
/** What a run may have changed: the files it is known to have written, or null when it only read and talked. Whether the page took any of it in is the Browser's to see. */
export function wroteIn(run: Pick<Run, "steps">): string[] | null {
  let acted = false;
  const files = new Set<string>();
  for (const step of run.steps) {
    // A local agent or a helper works by itself, and does not say which files.
    const other = step.kind === "agent" || step.virtual === "delegate";
    if (step.status !== "ok" && !(other && step.status === "stopped")) continue;
    if (step.risk === "read" || (!other && (!step.action || !step.risk || step.action.startsWith("browser.")))) continue;
    acted = true;
    const file = fileCopyOf(step)?.path;
    if (file) files.add(file);
  }
  return acted ? [...files] : null;
}
/** The runs that are at work now. */
const atWork = (s: UiState): string[] => [s.session, ...Object.values(s.sessions)].flatMap((x) => (x.running && x.runId ? [x.runId] : []));

export class PageWatch {
  looks: Look[] = [];
  private link: LinkConsumer | null = null;
  /** Runs that began while the Browser was there, until the page was looked at again. */
  private readonly held = new Set<string>();
  private readonly begun = new Set<string>();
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
    const now = new Set(atWork(s));
    for (const id of now) if (!this.begun.has(id)) this.hold(id);
    for (const id of this.held) {
      // The steps of a run in a chat that is not open are not here: it is looked at once the chat is.
      const run = now.has(id) ? undefined : s.runs[id];
      if (!run?.endedAt) continue;
      this.held.delete(id);
      const files = s.conv?.id === run.conversationId && s.conv.worktree ? null : wroteIn(run);
      if (files) void this.link.call(LOOK_TURN, { key: id, files: filesFor(files) }).catch(() => { /* the Browser went away: nothing is said */ });
    }
  }

  private hold(run: string): void {
    this.begun.add(run);
    void this.link?.call(LOOK_HOLD, { key: run }).then((r) => { if ((r as { ok?: unknown } | null)?.ok === true) { this.held.add(run); this.follow(); } }, () => { /* no Browser open: there is no page to speak of */ });
  }

  private open(): void {
    const link = this.c.mini.link?.consume?.(LOOK_LINK, { range: LOOK_RANGE });
    if (!link) return;
    this.link = link;
    const set = (looks: Look[]) => { this.looks = looks; for (const fn of this.told) fn(); };
    link.on("state", (v) => set(parseLooks(v)));
    link.on("status", (s) => { if (s.state !== "up") { this.held.clear(); set([]); } });
  }
  private shut(): void { this.link?.close(); this.link = null; this.held.clear(); this.looks = []; for (const fn of this.told) fn(); }

  /** What to say under a run. */
  of(run: string): Look | undefined { return this.looks.find((l) => l.key === run); }
  async picture(run: string): Promise<SitePicture | null> { return this.link ? this.link.call(LOOK_PICTURE, { key: run }).then(parseLookPicture, () => null) : null; }
  show(run: string): void { void this.link?.call(LOOK_SHOW, { key: run }).catch(() => { /* it was closed */ }); }
  listen(fn: () => void): () => void { this.told.add(fn); return () => { this.told.delete(fn); }; }
  close(): void { this.off(); this.shut(); }
}

let watch: PageWatch | null = null;
/** Once per view that has a chat. */
export function installPageWatch(c: Controller): void { watch?.close(); watch = c.mini.link ? new PageWatch(c) : null; }

export function usePageLook(run: string): { look: Look; picture: SitePicture | null; show(): void } | null {
  const [, again] = useState(0), [got, setGot] = useState<{ at: number; picture: SitePicture | null } | null>(null);
  useEffect(() => watch?.listen(() => again((n) => n + 1)), []);
  const look = watch?.of(run), at = look?.look === "changed" ? look.at : 0;
  useEffect(() => {
    let on = true;
    if (at) void watch?.picture(run).then((picture) => { if (on) setGot({ at, picture }); });
    return () => { on = false; };
  }, [run, at]);
  return look ? { look, picture: at && got?.at === at ? got.picture : null, show: () => watch?.show(run) } : null;
}
