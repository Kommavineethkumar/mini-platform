// What people in a team put at the very top of everyone's Dashboard, notices (noticesState.ts) and questions (questionsState.ts):
// what the room holds, what this person hid for themselves, and which of it arrived while they were at the page. ui/topList.tsx
// has what the two lists share on screen.
import type { CollabScope } from "@mini/sdk";
import { signal } from "@preact/signals";
import type { RoomEntry } from "./core/teamLinks";
import type { Store } from "./store";
import { TeamRoom, type RoomOf } from "./teamRoom";

export interface TopItem { /** Its entry's id. */ id: string; key: string; by: string; name: string }

export abstract class TopRoom<T, I extends TopItem> extends TeamRoom<T> {
  /** What the room holds, as it came. Null: not read yet. Which of it counts depends on the time (`listed`). */
  readonly rows = signal<readonly RoomEntry[] | null>(null);
  /** What this person hid, and until when each is up. Null until it is read: a hidden one must not show first. */
  readonly hidden = signal<Readonly<Record<string, number>> | null>(null);
  /** The ones (their ids) that came while the person was at the page: they wait behind one button, so nothing moves under the pointer. */
  readonly waiting = signal<ReadonlySet<string>>(new Set());
  /** Whether the person is pointing at, or working in, what a new one would push down. The page says (ui/topList.tsx). */
  atPage: () => boolean = () => false;
  /** What this page has seen up, and in which wording. Null until the room answered once: what is there from the start is no news. */
  private met: Map<string, string> | null = null;
  private fresh = true;

  constructor(store: Store, of: RoomOf, private hiddenKey: string, now?: () => number) { super(store, of, now); }

  /** What counts at `now`, in the order it shows. */
  protected abstract listed(entries: readonly RoomEntry[], now: number): I[];
  /** The wording, or the stage, somebody can have seen it in: another one is news. */
  protected abstract wording(i: I): string;
  /** What a person folds away: it, in one wording. */
  protected abstract foldIn(i: I, wording: string): string;
  /** When it is gone by itself, and hiding it need not be remembered. */
  protected abstract gone(i: I): number;
  abstract folded(i: I): boolean;
  /** One sentence for what is new. `was`: the wordings before. */
  protected abstract newsWords(news: readonly I[], was: ReadonlyMap<string, string>): string;
  protected isNews(i: I, was: string | undefined): boolean { return i.by !== this.me() && was !== this.wording(i); }
  /** Whether it stood open on the page in the wording it had. */
  protected stood(i: I, was: string): boolean { return !(this.foldIn(i, was) in (this.hidden.peek() ?? {})) && !this.waiting.peek().has(i.id); }

  protected forget(): void { this.rows.value = null; this.hidden.value = null; this.waiting.value = new Set(); this.met = null; }
  protected known(): boolean { return this.rows.peek() !== null; }
  protected entering(scope: CollabScope): void { this.fresh = true; void this.readHidden(scope); }
  protected take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void {
    if (from === "offline" && !entries.length && this.rows.peek()?.length) return;
    if (JSON.stringify(entries) !== JSON.stringify(this.rows.peek())) this.rows.value = entries;
    if (from === "live") this.arrivals();
  }

  /** Say once what someone else put up or changed since. While the person is at the page, a new one waits instead of pushing it down. */
  protected arrivals(): void {
    if (this.hidden.peek() === null) return; // told again once it is read
    const all = this.listed(this.rows.peek() ?? [], this.now()), was = this.met, first = this.fresh;
    this.met = new Map(all.map((i) => [i.id, this.wording(i)])); this.fresh = false;
    if (!was) return;
    const news = all.filter((i) => this.isNews(i, was.get(i.id)) && !this.folded(i));
    if (!news.length) return;
    this.store.announce.value = this.newsWords(news, was);
    if (first || !this.atPage()) return;
    // One that stands open on the page changes its words where it is; the others would push the page down.
    const wait = news.filter((i) => { const w = was.get(i.id); return w === undefined || !this.stood(i, w); }).map((i) => i.id);
    if (wait.length) this.waiting.value = new Set([...this.waiting.peek(), ...wait]);
  }
  /** Show what waits. */
  letIn(): void { if (this.waiting.peek().size) this.waiting.value = new Set(); }

  // ---------------------------------------------------------------- hiding: this person's own, on their own storage
  private async readHidden(scope: CollabScope): Promise<void> {
    const kept = await this.keptHidden(scope);
    if (this.scope.peek()?.key !== scope.key) return;
    this.hidden.value = { ...kept, ...this.hidden.peek() };
    this.arrivals();
  }
  private async keptHidden(scope: CollabScope): Promise<Record<string, number>> {
    const kept = await this.store.kv.get(this.hiddenKey, this.store.workspace()).catch(() => null) as { v?: unknown; me?: unknown; keys?: unknown } | null | undefined;
    if (kept?.v !== 1 || kept.me !== (scope.self?.id ?? "") || typeof kept.keys !== "object" || !kept.keys) return {};
    const now = this.now();
    return Object.fromEntries(Object.entries(kept.keys).filter((x): x is [string, number] => typeof x[1] === "number" && x[1] > now));
  }
  async hide(i: I): Promise<void> {
    const scope = this.scope.peek(), workspace = this.store.workspace(), add = { [this.foldIn(i, this.wording(i))]: this.gone(i) };
    if (!scope) return;
    this.hidden.value = { ...this.hidden.peek(), ...add };
    // Another window may have hidden something since: add to what is there.
    const keys = { ...await this.keptHidden(scope), ...add };
    if (workspace !== this.store.workspace()) return;
    await this.store.kv.set(this.hiddenKey, { v: 1, me: scope.self?.id ?? "", keys }, workspace).catch(() => this.store.say("Mini couldn't remember that you hid this, so it will show again next time.", "warn"));
  }

  time(): number { return this.now(); }
}
