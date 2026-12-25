// "What the Agent can do" (@mini/types agentIdeas.ts, docs/design/agent-ideas.md): the list on the sheet, the few ideas on the empty
// screen, and what fits today (core/ideasNow.ts). Everything here waits for a press: looking asks four read-only actions on this
// device, never a model, and only while an empty screen is in sight.
import { agentIdea, ideaNeeds, ideaWaits, type AgentIdea } from "@mini/types";
import { NOW_LOOKS, asIdeasKept, hideIdea, ideasNow, nowAsks, showIdea, usedIdea, type IdeaNow, type IdeasKept, type NowLook } from "../core/ideasNow";
import { K, updateKv } from "../core/store";
import type { KvStore } from "../core/types";
import type { Controller } from "./controller";

/** A look is good for this long: opening five new chats in a row reads the apps once. */
export const LOOK_FRESH_MS = 10 * 60_000;
const RECEIPT_APPS = /^dev\.mini\.(spending|bills|belongings)$/;

export interface IdeasState {
  /** The sheet with all of them. */
  open: boolean;
  now: IdeaNow[];
  kept: IdeasKept;
  /** "Sort a receipt" was pressed: the message box opens the file picker once, and takes this away. */
  pick?: true;
}
export const NO_IDEAS: IdeasState = { open: false, now: [], kept: { hidden: [], used: {} } };

export class IdeaActions {
  private looked = 0;
  private read = false;
  /** An app asked the person before it answered: nothing on an empty screen is worth a question, so this window stops looking. */
  private stopped = false;
  private got: Partial<Record<NowLook, unknown>> = {};

  constructor(private readonly c: Controller, private readonly host: { store: KvStore; isDisposed(): boolean }) {}

  private get s(): IdeasState { return this.c.state.ideas ?? NO_IDEAS; }
  private patch(p: Partial<IdeasState>): void { this.c.set({ ideas: { ...this.s, ...p } }); }
  private get gone(): boolean { return this.host.isDisposed(); }

  /** Suggestions on the empty screen are on until the person turns them off (Settings, or the switch on the sheet). */
  get on(): boolean { return this.c.mini.settings?.suggestIdeas !== false; }
  /** Mini is locked, or the screen is being shown to others: nothing from the person's apps is named. */
  get quiet(): boolean { const a = (this.c.mini as { audience?: { locked?: boolean; presenting?: boolean } }).audience; return !!a?.locked || !!a?.presenting; }

  /** The apps an idea can work through here: those with an action the Agent has. */
  apps(): Set<string> { return new Set(this.c.state.actions.map((a) => a.appId).filter((x): x is string => typeof x === "string")); }

  private async loadKept(): Promise<void> {
    if (this.read) return;
    this.read = true;
    const kept = asIdeasKept(await this.host.store.get<unknown>(K.ideas).catch(() => undefined));
    if (!this.gone) this.patch({ kept });
  }
  private async keep(change: (v: unknown) => IdeasKept): Promise<void> {
    // On screen at once; the store follows, and another window's change is kept.
    this.patch({ kept: change(this.s.kept) });
    this.draw();
    await updateKv<IdeasKept>(this.host.store, K.ideas, (cur) => change(cur)).catch(() => undefined);
  }

  /** The empty screen is in sight: read what fits today, at most every ten minutes. */
  async look(now = Date.now()): Promise<void> {
    await this.loadKept();
    if (this.gone || !this.on || this.quiet || this.stopped) { this.draw(now); return; }
    if (now - this.looked < LOOK_FRESH_MS) { this.draw(now); return; }
    const has = new Set(this.c.state.actions.filter((a) => a.sideEffect === "none").map((a) => a.id)), asks = nowAsks(now);
    // The list of actions comes in after the screen: with none yet, there is nothing to ask and the look still to come.
    const which = (Object.keys(NOW_LOOKS) as NowLook[]).filter((k) => has.has(NOW_LOOKS[k]) && (k !== "receipt" || this.sorts()));
    if (!which.length) return;
    this.looked = now;
    await Promise.all(which.map(async (k) => {
      const r = await this.c.mini.invoke(NOW_LOOKS[k], asks[k] as never).catch(() => undefined);
      if (r?.status === "ok") this.got[k] = r.output;
      else { delete this.got[k]; if (r?.status === "pending") this.stopped = true; }
    }));
    if (!this.gone) this.draw(now);
  }

  private sorts(): boolean { return [...this.apps()].some((a) => RECEIPT_APPS.test(a)); }
  /** Draws from what was read. Also when the screen starts or stops being shown to others. */
  draw(now = Date.now()): void {
    const next = !this.on || this.quiet ? [] : ideasNow(this.got, { now, hidden: this.s.kept.hidden, sorts: this.sorts() });
    if (JSON.stringify(next) !== JSON.stringify(this.s.now)) this.patch({ now: next });
  }

  hide(key: string): void { void this.keep((v) => hideIdea(v, key)); }
  unhide(key: string): void { void this.keep((v) => showIdea(v, key)); }
  /** Counted so a known idea gives its place to the next one (`firstIdeas`). */
  count(id: string): void { void this.keep((v) => usedIdea(v, id)); }

  /** The list of what the apps can do is read again: one may have been added since this window opened. */
  openSheet(): void { this.patch({ open: true }); void this.loadKept(); void this.c.loadActions(); }
  closeSheet(): void { this.patch({ open: false }); }
  async turn(on: boolean): Promise<void> { await this.c.mini.updateSettings({ suggestIdeas: on }); this.c.set({}); this.draw(); }

  /** What fits today, pressed: asked in this empty chat, and not suggested again. */
  startNow(i: IdeaNow): void {
    this.hide(i.key);
    this.ask(i.prompt);
  }

  /** The person's own press, as Enter in the message box: with no model yet it waits in the box and goes once there is one. */
  private ask(prompt: string): void { this.c.applyLaunch({ prefill: prompt, attachments: [], send: true, source: "palette" }); }

  /**
   * An idea was pressed. A finished one is asked at once, and one to finish waits in the message box; `wait` leaves every one of them
   * there, for an idea that came from another place than this screen. In a chat with something in it, it gets a chat of its own.
   * One whose app is not here yet goes to Mini, which adds the app, as the row said, and brings the person back with the idea.
   */
  async start(idea: AgentIdea, { wait = false }: { wait?: boolean } = {}): Promise<void> {
    this.closeSheet();
    // An app that was added a moment ago is not on this window's list yet.
    if (ideaNeeds(idea, this.apps())) await this.c.loadActions();
    if (this.gone) return;
    if (ideaNeeds(idea, this.apps())) {
      this.c.mini.ui.openView({ app: "core", view: "library", params: { idea: idea.id } });
      return;
    }
    this.count(idea.id);
    if (this.c.state.conv?.items.length || this.c.state.conv?.bot) this.c.newChat();
    if (!wait && !ideaWaits(idea)) { this.ask(idea.prompt); return; }
    this.c.set({ prefill: { text: idea.prompt, n: (this.c.state.prefill?.n ?? 0) + 1 } });
    if (idea.file && !wait) this.patch({ pick: true });
  }
  picked(): void { this.patch({ pick: undefined }); }

  /** View params `ideas: true` (the sheet) and `idea: "<id>"` (that idea in the message box, never sent). True when it was one of them. */
  fromParams(params: unknown): boolean {
    const p = typeof params === "object" && params !== null ? (params as { ideas?: unknown; idea?: unknown; startWith?: unknown }) : {};
    if (p.ideas === true || p.startWith === "ideas") { this.openSheet(); return true; }
    const idea = agentIdea(p.idea);
    if (!idea) return false;
    void this.start(idea, { wait: true });
    return true;
  }
}
