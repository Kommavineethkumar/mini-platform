// Notices: the shared room behind the notices at the top of the Dashboard (teamRoom.ts opens and keeps it), what this person hid,
// and which notice arrived while they were at the page. ui/Notices.tsx draws it, ui/NoticeDialog.tsx writes one.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/sdk";
import { uid } from "./core/doc";
import {
  NOTICES_HIDDEN_KEY, NOTICES_LAST_KEY, NOTICES_ROOM, foldKey, nameOf, newNotice, newSeen, noRoomFor, noticeId, noticesNow, noticesProblem, overOf, seenId,
  type Notice, type NoticeValue, type NoticesValue,
} from "./core/notices";
import type { RoomEntry } from "./core/teamLinks";
import type { Store } from "./store";
import { TeamRoom, codeOf, type Room, type Said } from "./teamRoom";

/** A room that would not open is tried again after this long, at the Dashboard's next minute tick. */
const AGAIN_MS = 2 * 60_000;
export interface Draft { text: string; url: string }

export class Notices extends TeamRoom<NoticesValue> {
  /** What the room holds, as it came. Null: not read yet. Which of it counts depends on the time (`noticesNow`). */
  readonly rows = signal<readonly RoomEntry[] | null>(null);
  /** What this person hid, and until when each is up. Null until it is read: a hidden notice must not show first. */
  readonly hidden = signal<Readonly<Record<string, number>> | null>(null);
  /** Notices (their ids) that came while the person was at the page: they wait behind one button, so nothing moves under the pointer. */
  readonly waiting = signal<ReadonlySet<string>>(new Set());
  /** Words that are not up yet: typed and left, or never taken by the Portal. */
  readonly draft = signal<Draft | null>(null);
  /** Whether the person is pointing at, or working in, what a new notice would push down. The page says (ui/Notices.tsx). */
  atPage: () => boolean = () => false;
  /** The notices this page has seen up, and in which wording. Null until the room answered once: what is there from the start is no news. */
  private met: Map<string, number> | null = null;
  private fresh = true;
  private triedAt = -Infinity;
  private pruned = new Set<number>();

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: NOTICES_ROOM, lastKey: NOTICES_LAST_KEY, validate: noticesProblem,
      words: {
        forbidden: "You can no longer do this here, so nothing was changed.",
        shut: "Notices could not be opened, so nothing was changed. Try again.",
        personal: "Notices are for a team workspace.",
        moved: "The workspace changed, so this may not have been saved there.",
      },
    }, now);
  }

  protected forget(): void { this.rows.value = null; this.hidden.value = null; this.waiting.value = new Set(); this.draft.value = null; this.met = null; this.pruned.clear(); }
  protected known(): boolean { return this.rows.peek() !== null; }
  protected entering(scope: CollabScope): void { this.fresh = true; this.triedAt = this.now(); void this.readHidden(scope); }
  protected take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void {
    if (from === "offline" && !entries.length && this.rows.peek()?.length) return;
    if (JSON.stringify(entries) !== JSON.stringify(this.rows.peek())) this.rows.value = entries;
    if (from === "live") this.arrivals();
  }

  /** Say once what someone else put up or changed since. While the person is at the page, a new one waits instead of pushing it down. */
  private arrivals(): void {
    const hidden = this.hidden.peek(), rows = this.rows.peek() ?? [];
    if (hidden === null) return; // told again once it is read
    const me = this.me(), all = noticesNow(rows, this.now()), was = this.met, first = this.fresh;
    this.met = new Map(all.map((n) => [n.id, n.rev])); this.fresh = false;
    if (!was) return;
    const news = all.filter((n) => n.by !== me && was.get(n.id) !== n.rev && !this.folded(n)), one = news[0];
    if (!one) return;
    this.store.announce.value = news.length > 1 ? `${news.length} new notices at the top of the Dashboard.` : `${nameOf(one)} ${was.has(one.id) ? "changed a notice" : "put up a notice"}: ${one.text}`;
    if (first || !this.atPage()) return;
    // One that stands open on the page changes its words where it is; the others would push the page down.
    const open = (n: Notice) => {
      const rev = was.get(n.id), got = rows.find((e) => me !== undefined && e.id === seenId(n.key, me))?.value as { rev?: number } | undefined;
      return rev !== undefined && got?.rev !== rev && !(foldKey({ ...n, rev }) in hidden) && !this.waiting.peek().has(n.id);
    };
    const wait = news.filter((n) => !open(n)).map((n) => n.id);
    if (wait.length) this.waiting.value = new Set([...this.waiting.peek(), ...wait]);
  }
  /** Show what waits. */
  letIn(): void { if (this.waiting.peek().size) this.waiting.value = new Set(); }

  /** This person's Got it for the notice as it is now. */
  got(n: Notice): Notice["seen"][number] | undefined { const me = this.me(); return n.seen.find((s) => s.by === me); }
  folded(n: Notice): boolean { return !!this.got(n) || foldKey(n) in (this.hidden.value ?? {}); }

  // ---------------------------------------------------------------- hiding: this person's own, on their own storage
  private async readHidden(scope: CollabScope): Promise<void> {
    const kept = await this.keptHidden(scope);
    if (this.scope.peek()?.key !== scope.key) return;
    this.hidden.value = { ...kept, ...this.hidden.peek() };
    this.arrivals();
  }
  private async keptHidden(scope: CollabScope): Promise<Record<string, number>> {
    const kept = await this.store.kv.get(NOTICES_HIDDEN_KEY, this.store.workspace()).catch(() => null) as { v?: unknown; me?: unknown; keys?: unknown } | null | undefined;
    if (kept?.v !== 1 || kept.me !== (scope.self?.id ?? "") || typeof kept.keys !== "object" || !kept.keys) return {};
    const now = this.now();
    return Object.fromEntries(Object.entries(kept.keys).filter((x): x is [string, number] => typeof x[1] === "number" && x[1] > now));
  }
  async hide(n: Notice): Promise<void> {
    const scope = this.scope.peek(), workspace = this.store.workspace();
    if (!scope) return;
    this.hidden.value = { ...this.hidden.peek(), [foldKey(n)]: n.until };
    // Another window may have hidden something since: add to what is there.
    const keys = { ...await this.keptHidden(scope), [foldKey(n)]: n.until };
    if (workspace !== this.store.workspace()) return;
    await this.store.kv.set(NOTICES_HIDDEN_KEY, { v: 1, me: scope.self?.id ?? "", keys }, workspace).catch(() => this.store.say("Mini couldn't remember that you hid this, so it will show again next time.", "warn"));
  }

  // ---------------------------------------------------------------- Got it
  /** Tell the writer that this person has seen it. Only they write it, and only they can take it back. */
  gotIt(n: Notice): Promise<Said> {
    return this.change(async (r, self) => {
      const now = noticesNow(r.entries(), this.now()).find((x) => x.id === n.id);
      if (!now || now.rev !== n.rev) return now ? "The notice was just changed. Read it again first." : "This notice was just taken down.";
      const id = seenId(n.key, self.id);
      // My other window may have said it at the same moment.
      const e = await r.update(id, newSeen(n, self.name)).catch((x) => { if (codeOf(x) === "collab_conflict" && (r.get(id)?.value as { rev?: number } | undefined)?.rev === n.rev) return r.get(id); throw x; });
      this.store.announce.value = e?.pending ? `Folded away. ${nameOf(n)} is told when Mini is back online.` : `Folded away. ${nameOf(n)} sees that you have seen this.`;
    });
  }
  takeBack(n: Notice): Promise<Said> {
    return this.change(async (r, self) => { await r.remove(seenId(n.key, self.id)); this.store.announce.value = `${nameOf(n)} no longer sees that you have seen this.`; });
  }

  // ---------------------------------------------------------------- one's own notices
  time(): number { return this.now(); }
  noRoom(): string | null { return noRoomFor(noticesNow(this.rows.value ?? [], this.now()), this.me()); }

  put(v: { text: string; url?: string; until: number }): Promise<Said> {
    return this.change(async (r, self) => {
      const full = noRoomFor(noticesNow(r.entries(), this.now()), self.id);
      if (full) return full;
      const e = await r.update(noticeId(uid("n"), self.id), newNotice({ ...v, rev: 1 }, self.name), { ifSeq: 0 });
      this.draft.value = null;
      this.store.say(e.pending ? "Your notice goes up when Mini is back online." : `Your notice is up. Everyone in ${this.place()} sees it.`);
    });
  }

  /** `n`: the notice as this person opened it. Other words or another link ask everyone for Got it anew; another day does not. */
  edit(n: Notice, v: { text: string; url?: string; until: number }): Promise<Said> {
    return this.change(async (r, self) => {
      const e = r.get(n.id);
      if (!e || n.by !== self.id) return "This notice is no longer up, so it was not changed.";
      const next = newNotice({ ...v, rev: n.rev }, self.name), was = e.value as NoticeValue;
      if (next.text !== n.text || next.url !== n.url) next.rev = Math.max(was.rev, n.rev) + 1;
      else if (next.until === n.until) return;
      try { await r.update(n.id, next, e.pending ? undefined : { ifSeq: n.seq }); }
      catch (x) { if (codeOf(x) === "collab_conflict") return r.get(n.id) ? "You changed this notice in another window. Save again to use this one." : "This notice is no longer up, so it was not changed."; throw x; }
      this.store.say(next.rev === n.rev ? "Your notice has a new last day." : `Your notice is changed. Everyone in ${this.place()} is asked for Got it again.`);
    });
  }

  takeDown(n: Notice): Promise<Said> {
    const key = this.scope.peek()?.key;
    return this.change(async (r, self) => {
      const e = r.get(n.id);
      if (!e || n.by !== self.id) return;
      const value = structuredClone(e.value);
      await r.remove(n.id);
      this.store.say("Your notice is taken down for everyone.", "check", undefined, () => {
        if (key !== this.scope.peek()?.key) { this.store.say("The workspace changed, so the notice was not put back.", "warn"); return; }
        // The same words and version: whoever pressed Got it has still seen it.
        void this.change(async (now) => { await now.update(n.id, value, { ifSeq: 0 }).catch((x) => { if (codeOf(x) !== "collab_conflict") throw x; }); }).then((why) => this.store.say(why ?? "Your notice is up again.", why ? "warn" : "check"));
      });
    });
  }

  // ---------------------------------------------------------------- upkeep
  protected conflict(): void { /* every entry has one writer: nothing to decide between people */ }
  protected unsent(r: Room<NoticesValue>): void {
    const mine = r.unsent().filter((w) => w.op === "set" && noticesProblem(w.id, w.value) === null), lost = mine.filter((w) => w.id.startsWith("notice.")).at(-1);
    if (lost) {
      const v = lost.value as NoticeValue;
      if (!r.get(lost.id) && !this.draft.peek()) this.draft.value = { text: v.text, url: v.url ?? "" };
      this.store.say("Your notice did not reach your team. Its words are kept for when you put it up again.", "warn");
    } else if (mine.length) this.store.say("A Got it of yours was not sent, so the notice shows again.", "warn");
    void r.discardUnsent().catch(() => {});
  }

  /** At a minute tick: clear this person's own entries that are over, so the room does not grow, and try a room that would not open. */
  tick(): void {
    const r = this.room, me = this.me(), now = this.now();
    if (!r) { if (this.failed.peek() && now - this.triedAt >= AGAIN_MS) void this.retry(); return; }
    if (!me || r.readOnly || r.status !== "live" || this.busy) return;
    const old = overOf(r.entries(), me, now).filter((e) => !this.pruned.has(e.seq));
    if (!old.length) return;
    for (const e of old) this.pruned.add(e.seq);
    void r.batch(old.map((e) => ({ op: "del" as const, id: e.id, ifSeq: e.seq }))).catch(() => {});
  }
}

const made = new WeakMap<Store, Notices>();
/** The Dashboard's one Notices. Nothing opens until something holds it. */
export function notices(store: Store): Notices {
  const t = made.get(store) ?? new Notices(store);
  made.set(store, t);
  return t;
}
