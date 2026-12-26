// The work panel in the view (core/harness/): what the person fills in, their time, a changed choice, and their word at the end.
// The record of a chat is written by the run too, so every change goes through compare-and-swap (`changeWork`), never through
// `editConv`, which waits for the run. A chat that does not exist yet keeps its panel here, and it goes with the first message.
import { addLesson, changeKept, lessonRefused, openKept, putAway, takeFeedback, takeSuggestion, dropSuggestion, undoChange, markUndone, readKept, type Clock } from "../../core/harness/kept";
import { noteAppChat } from "../../core/harness/app";
import { specOf } from "../../core/harness/builtin";
import { withoutSuggestion, withSuggestion } from "../../core/harness/spec";
import type { HarnessStart, Kept, Met, WorkSpec, WorkState } from "../../core/harness/types";
import { sayAt, addControl, dropControl, dropPanel, setStop, stagesOf, turn, addIndicator, changeNote, changeWork, fillIn, newWork, openWork, setMinutes } from "../../core/harness/work";
import type { BoardKit, Face } from "@mini/boardkit";
import { wrongColor } from "@mini/boardkit";
import { kitRefused, useKit } from "../../core/harness/picture";
import type { Setup } from "../../core/setups";
import type { KvStore } from "../../core/types";
import type { UiState } from "../uiState";

/** The panel on screen: whose it is, and what is known. */
export interface PanelShown { chat?: string; setup: string; w: WorkState; kept: Kept }

export interface PanelHost {
  readonly kv: KvStore;
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  /** Writes a suggestion the person took into the setup itself (controllerSetups.ts). */
  improve(id: string, change: (spec: WorkSpec) => WorkSpec | undefined): Promise<boolean>;
  now(): number;
  newId(prefix: string): string;
}

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class PanelActions {
  constructor(private readonly host: PanelHost) {}

  private get shown(): PanelShown | undefined { return this.host.getState().workPanel; }
  private get clock(): Clock { return { now: this.host.now(), newId: (p) => this.host.newId(p) }; }
  private is(at: PanelShown): boolean { const s = this.shown; return !this.host.isDisposed() && s?.setup === at.setup && s.chat === at.chat; }

  /** The panel for the chat on screen, or none. A new chat that became this chat keeps what is on screen until its record is read. */
  async show(chat: string | undefined, setup: Setup | undefined): Promise<void> {
    const was = this.shown;
    if (!setup?.work) { if (was) this.host.set({ workPanel: undefined }); return; }
    if (was?.setup === setup.id && was.chat === chat) return;
    const same = was?.setup === setup.id && !was.chat;
    const at: PanelShown = { ...(chat ? { chat } : {}), setup: setup.id, w: same ? was.w : newWork(setup.id, this.host.now()), kept: was?.setup === setup.id ? was.kept : readKept(undefined) };
    this.host.set({ workPanel: at });
    if (chat) void noteAppChat(this.host.kv, setup, chat).catch(() => undefined);
    const [w, kept] = await Promise.all([chat ? openWork(this.host.kv, chat).catch(() => undefined) : undefined, openKept(this.host.kv, setup.id).catch(() => at.kept)]);
    if (this.is(at)) {
      const cur = this.shown!;
      let next = w?.setup === setup.id ? w : cur.w;
      const own = kept.kit ?? setup.work.kit;
      if (own && !next.kitFrom && !next.picture) next = useKit(next, own, "setup");
      this.host.set({ workPanel: { ...cur, kept, w: next } });
    }
  }

  /** The run wrote into a chat's record. */
  take(chat: string, w: WorkState): void {
    const at = this.shown;
    if (at?.chat !== chat || at.setup !== w.setup) return;
    this.host.set({ workPanel: { ...at, w } });
  }

  /** A run is over: what it learned is read again. */
  async settled(chat: string): Promise<void> {
    const at = this.shown;
    if (at?.chat !== chat) return;
    const [w, kept] = await Promise.all([openWork(this.host.kv, chat).catch(() => undefined), openKept(this.host.kv, at.setup).catch(() => at.kept)]);
    if (this.is(at)) this.host.set({ workPanel: { ...this.shown!, kept, ...(w?.setup === at.setup ? { w } : {}) } });
  }

  /** What was filled in before the chat existed, for its first run. */
  start(): HarnessStart | undefined {
    const at = this.shown;
    if (!at || at.chat) return undefined;
    const { fill, minutes, added, picked, stops, turned, controls, kit, kitFrom } = at.w, canvas = { ...(kitFrom ? { ...(kit ? { kit } : {}), kitFrom } : {}), ...(stops?.length ? { stops } : {}), ...(turned ? { turned } : {}), ...(controls?.length ? { controls } : {}) }, by = Object.values(at.w.by ?? {})[0];
    const s: HarnessStart = { ...(Object.keys(fill).length ? { fill } : {}), ...(minutes === undefined ? {} : { minutes }), ...(added.length ? { added } : {}), ...(picked ? { picked } : {}), ...(Object.keys(canvas).length ? { canvas } : {}), ...(by && Object.keys(at.w.by!).length === Object.keys(fill).length ? { by } : {}) };
    return Object.keys(s).length ? s : undefined;
  }

  private async change(f: (w: WorkState) => WorkState): Promise<void> {
    const at = this.shown;
    if (!at) return;
    this.host.set({ workPanel: { ...at, w: f(at.w) } }); // at once; the stored record follows
    if (!at.chat) return;
    try {
      const w = await changeWork(this.host.kv, at.chat, at.setup, this.host.now(), f);
      if (this.is(at)) this.host.set({ workPanel: { ...this.shown!, w } });
    } catch (e) {
      this.host.set({ error: `Could not save this: ${said(e)}` });
    }
  }

  /** `at`: whose lessons. Picking a setup again, as a change of it does, takes the panel off the screen for a moment. */
  private async keep(f: (k: Kept) => Kept, at = this.shown): Promise<void> {
    if (!at) return;
    try {
      const kept = await changeKept(this.host.kv, at.setup, f);
      if (this.shown?.setup === at.setup && !this.host.isDisposed()) this.host.set({ workPanel: { ...this.shown, kept } });
    } catch (e) {
      this.host.set({ error: `Could not save this: ${said(e)}` });
    }
  }

  fill(spec: Pick<WorkSpec, "fill">, id: string, text: string): Promise<void> {
    return (this.shown?.w.fill[id] ?? "") === text ? Promise.resolve() : this.change((w) => fillIn(w, spec, id, text));
  }
  minutes(m: number | null | undefined): Promise<void> { return this.change((w) => setMinutes(w, m)); }
  /** An app's page started this, with what was filled in there. */
  async begin(setup: Setup, start: HarnessStart): Promise<void> {
    const spec = workSpec(setup);
    if (!spec) return;
    await this.show(undefined, setup);
    const known = new Set(stagesOf(spec).map((s) => s.id)), by = setup.work?.app?.name;
    await this.change((w) => {
      let cur = Object.entries(start.fill ?? {}).reduce((x, [id, text]) => fillIn(x, spec, id, text, by), w);
      if (start.minutes !== undefined) cur = setMinutes(cur, start.minutes);
      for (const [id, val] of Object.entries(start.controls ?? {}).slice(0, 12)) cur = turn(cur, spec, id, val, this.host.now(), by);
      for (const st of (start.stops ?? []).slice(0, 8)) if (known.has(st)) cur = setStop(cur, st, true);
      return cur;
    });
  }

  /** Mini picked this setup for a new chat, and why. */
  async picked(setup: Setup, why: string): Promise<void> {
    await this.show(undefined, setup);
    await this.change((w) => ({ ...w, picked: why }));
  }
  /** Another option of a choice, or what is so instead of a guess. The Agent reads it at its next step. */
  instead(note: string, to: string): Promise<void> { return this.change((w) => changeNote(w, note, to, this.host.now())); }
  // The canvas (deck/): what the person turns, where they want to look first, and what stands on it.
  turn(spec: WorkSpec, id: string, value: unknown): Promise<void> { return this.change((w) => turn(w, spec, id, value, this.host.now())); }
  stopBefore(stage: string, on: boolean): Promise<void> { return this.change((w) => setStop(w, stage, on)); }
  async addControl(spec: WorkSpec, x: unknown): Promise<boolean> {
    const at = this.shown;
    if (!at || !addControl(at.w, spec, x)) return false;
    await this.change((w) => addControl(w, spec, x)?.work ?? w);
    return true;
  }
  /** Kept at its card first; whoever calls this then sends the words to the Agent. */
  async sayAt(on: string, text: string): Promise<string> { const id = this.host.newId("talk"); await this.change((w) => sayAt(w, { id, on, text }, this.host.now())); return id; }
  /** The look of the canvas. It changes nothing of the work, and the Agent draws with it from then on. */
  useKit(kit: BoardKit | undefined, from: NonNullable<WorkState["kitFrom"]>): Promise<void> { return this.change((w) => useKit(w, kit, from)); }
  /** Another colour behind a kind of part. Why not, when the lines of an object would not show on it. */
  async kitColor(face: Face, hex: string): Promise<string | undefined> {
    const at = this.shown;
    if (!at) return undefined;
    if (wrongColor(face, hex)) return "The lines of an object would not show on that color. Pick a lighter one.";
    await this.change((w) => useKit(w, { v: 1, id: "my-colors", name: "Your colors", ...w.kit, colors: { ...w.kit?.colors, [face]: hex.toLowerCase() } }, "you"));
    return undefined;
  }
  /** Keeps this kit for every task of the setup, or takes it off again. Why not, when it cannot stay. */
  async keepKit(kit: BoardKit | undefined): Promise<string | undefined> {
    const no = kit && kitRefused(kit);
    if (!no) await this.keep((k) => { const { kit: _was, ...rest } = k; return kit ? { ...rest, kit } : rest; });
    return no;
  }
  dropControl(id: string): Promise<void> { return this.change((w) => dropControl(w, id)); }
  dropPanel(id: string): Promise<void> { return this.change((w) => dropPanel(w, id)); }
  /** Something else to watch. False when it needs two values, or there is no more room. */
  async watch(spec: Pick<WorkSpec, "indicators">, label: string, values: string[]): Promise<boolean> {
    const at = this.shown;
    if (!at || !addIndicator(at.w, spec, { label, values })) return false;
    await this.change((w) => addIndicator(w, spec, { label, values })?.work ?? w);
    return true;
  }

  /** "Was this what you needed?" Their words are a lesson for the next task of this kind; why not, when they cannot be. */
  async feedback(value: Met, text?: string): Promise<string | undefined> {
    const at = this.shown, o = at?.w.outcome;
    if (!at || !o) return undefined;
    const words = text?.trim(), refused = words ? lessonRefused(words, "you") : undefined;
    if (refused) return refused;
    const again = !!at.w.feedback;
    await this.change((w) => ({ ...w, feedback: { value, ...(words ? { text: words } : {}), at: this.host.now(), run: o.run } }));
    // The word itself counts once for a task; words added afterwards are a lesson and nothing more.
    await this.keep((k) => (again ? (words ? addLesson(k, { text: words, from: "you", why: "You said so after a task." }, this.clock) : k) : takeFeedback(k, { value, ...(words ? { text: words } : {}) }, o.used ?? [], this.clock)));
    return undefined;
  }

  /** A line the person teaches it. Why not, when it cannot be kept. */
  async teach(text: string): Promise<string | undefined> {
    const refused = lessonRefused(text, "you");
    if (!refused) await this.keep((k) => addLesson(k, { text, from: "you" }, this.clock));
    return refused;
  }
  forget(lesson: string): Promise<void> { return this.keep((k) => putAway(k, lesson, "You put it away.", "you", this.clock)); }
  no(suggestion: string): Promise<void> { return this.keep((k) => dropSuggestion(k, suggestion)); }

  async yes(suggestion: string): Promise<void> {
    const at = this.shown, s = at?.kept.suggestions.find((x) => x.id === suggestion);
    if (!at || !s) return;
    try {
      if (s.part !== "lesson" && !(await this.host.improve(at.setup, (spec) => withSuggestion(spec, s)))) return void this.host.set({ info: "There is no room for this in the setup. Take something out first." });
      await this.keep((k) => takeSuggestion(k, suggestion, this.clock), at);
    } catch (e) {
      this.host.set({ error: `Could not change the setup: ${said(e)}` });
    }
  }

  async undo(change: string): Promise<void> {
    const at = this.shown, ch = at?.kept.changes.find((x) => x.id === change);
    if (!at || !ch || ch.undone) return;
    const { took } = ch;
    if (!took) return this.keep((k) => undoChange(k, change));
    try {
      await this.host.improve(at.setup, (spec) => withoutSuggestion(spec, took));
      await this.keep((k) => markUndone(k, change), at);
    } catch (e) {
      this.host.set({ error: `Could not change the setup: ${said(e)}` });
    }
  }
}

/** The way of working of a setup, as it is now. */
export const workSpec = (setup: Pick<Setup, "work"> | undefined): WorkSpec | undefined => (setup?.work ? specOf(setup.work) : undefined);
