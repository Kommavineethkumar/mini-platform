// Notices: the shared room behind the notices at the top of the Dashboard (teamRoom.ts opens and keeps it; topRoom.ts knows what
// this person hid, and what arrived while they were at the page). ui/Notices.tsx draws it, ui/NoticeDialog.tsx writes one.
import type { CollabUnsentWrite } from "@mini/sdk";
import { signal } from "@preact/signals";
import { uid } from "./core/doc";
import {
  NOTICES_HIDDEN_KEY, NOTICES_LAST_KEY, NOTICES_ROOM, foldKey, nameOf, newNotice, newSeen, noRoomFor, noticeId, noticesNow, noticesProblem, overOf, seenId,
  type Notice, type NoticeValue, type NoticesValue,
} from "./core/notices";
import type { RoomEntry } from "./core/teamLinks";
import type { Store } from "./store";
import { codeOf, perStore, type Room, type Said } from "./teamRoom";
import { TopRoom } from "./topRoom";

export interface Draft { text: string; url: string }

export class Notices extends TopRoom<NoticesValue, Notice> {
  /** Words that are not up yet: typed and left, or never taken by the Portal. */
  readonly draft = signal<Draft | null>(null);

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: NOTICES_ROOM, lastKey: NOTICES_LAST_KEY, validate: noticesProblem,
      words: {
        forbidden: "You can no longer do this here, so nothing was changed.",
        shut: "Notices could not be opened, so nothing was changed. Try again.",
        personal: "Notices are for a team workspace.",
        moved: "The workspace changed, so this may not have been saved there.",
      },
    }, NOTICES_HIDDEN_KEY, now);
  }

  protected override forget(): void { super.forget(); this.draft.value = null; }
  protected listed(entries: readonly RoomEntry[], now: number): Notice[] { return noticesNow(entries, now); }
  protected wording(n: Notice): string { return String(n.rev); }
  protected foldIn(n: Notice, rev: string): string { return foldKey({ ...n, rev: Number(rev) }); }
  protected gone(n: Notice): number { return n.until; }
  protected newsWords(news: readonly Notice[], was: ReadonlyMap<string, string>): string {
    const one = news[0] as Notice;
    return news.length > 1 ? `${news.length} new notices at the top of the Dashboard.` : `${nameOf(one)} ${was.has(one.id) ? "changed a notice" : "put up a notice"}: ${one.text}`;
  }
  protected override stood(n: Notice, rev: string): boolean {
    const me = this.me(), got = (this.rows.peek() ?? []).find((e) => me !== undefined && e.id === seenId(n.key, me))?.value as { rev?: number } | undefined;
    return got?.rev !== Number(rev) && super.stood(n, rev);
  }

  /** This person's Got it for the notice as it is now. */
  got(n: Notice): Notice["seen"][number] | undefined { const me = this.me(); return n.seen.find((s) => s.by === me); }
  folded(n: Notice): boolean { return !!this.got(n) || foldKey(n) in (this.hidden.value ?? {}); }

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
    return this.change(async (r, self) => { await r.remove(seenId(n.key, self.id)); this.store.announce.value = `${nameOf(n)} no longer sees that you have seen this.${this.later(r.status === "offline")}`; });
  }

  // ---------------------------------------------------------------- one's own notices
  /** Added to what is said of a change that waits on this device. */
  private later(waits: boolean | undefined): string { return waits ? " It is sent when Mini is back online." : ""; }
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
      let kept: { pending?: boolean };
      try { kept = await r.update(n.id, next, e.pending ? undefined : { ifSeq: n.seq }); }
      catch (x) { if (codeOf(x) === "collab_conflict") return r.get(n.id) ? "You changed this notice in another window. Save again to use this one." : "This notice is no longer up, so it was not changed."; throw x; }
      this.store.say(`${next.rev === n.rev ? "Your notice has a new last day." : `Your notice is changed. Everyone in ${this.place()} is asked for Got it again.`}${this.later(kept.pending)}`);
    });
  }

  takeDown(n: Notice): Promise<Said> {
    return this.change(async (r, self) => {
      const e = r.get(n.id);
      if (!e || n.by !== self.id) return;
      const value = structuredClone(e.value);
      await r.remove(n.id);
      // The same words and version: whoever pressed Got it has still seen it.
      this.offerUndo(`Your notice is taken down for everyone.${this.later(r.status === "offline")}`, (now) => now.update(n.id, value, { ifSeq: 0 }).catch((x) => { if (codeOf(x) !== "collab_conflict") throw x; }),
        "Your notice is up again.", "The workspace changed, so the notice was not put back.");
    });
  }

  // ---------------------------------------------------------------- upkeep
  protected conflict(): void { /* every entry has one writer: nothing to decide between people */ }
  protected unsent(r: Room<NoticesValue>, all: readonly CollabUnsentWrite[]): void {
    const mine = all.filter((w) => w.op === "set" && noticesProblem(w.id, w.value) === null), lost = mine.filter((w) => w.id.startsWith("notice.")).at(-1);
    if (lost) {
      const v = lost.value as NoticeValue;
      if (!r.get(lost.id) && !this.draft.peek()) this.draft.value = { text: v.text, url: v.url ?? "" };
      this.store.say("Your notice did not reach your team. Its words are kept for when you put it up again.", "warn");
    } else if (mine.length) this.store.say("A Got it of yours was not sent, so the notice shows again.", "warn");
  }

  /** At a minute tick: clear this person's own entries that are over, so the room does not grow, and try a room that would not open. */
  tick(): void {
    this.tryAgain();
    const me = this.me();
    if (this.room && me && !this.busy) this.sweep(overOf(this.room.entries(), me, this.now()));
  }
}

/** The Dashboard's one Notices. Nothing opens until something holds it. */
export const notices = perStore((store) => new Notices(store));
