// Setups in the view (core/setups.ts): save what the message box has now under a name, pick one for a chat, change or delete it.
// A setup belongs to the chat it was picked in. Opening another chat, or a new one, brings back the choices from before, so a
// model or a looser mode picked for one kind of work never follows the person into the next chat.
import { SETUPS_KEY, SETUP_LIMITS, readSetups, setupName, type Setup } from "../core/setups";
import { makeSetupFile, parseSetupFile, type ExportSetupResult } from "../core/setupFile";
import { isOwnId, specOf, withOwn } from "../core/harness/builtin";
import { offeredSetup, setupOffers } from "../core/harness/app";
import type { HarnessStart, SetupWork, WorkSpec } from "../core/harness/types";
import { isOnlyWork, onlyWork } from "../core/harness/board";
import { leftOut } from "../core/stored";
import type { Conversation, InteractionMode, Mode } from "../core/types";
import { stricterMode } from "../core/guard";
import { modelKey } from "../core/tools";
import { thinkingFor } from "./effort";
import type { UiState } from "./uiState";

export interface SetupHost {
  readonly kv: { get<T>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown> };
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  editConv(fn: (c: Conversation) => false | undefined): Promise<unknown>;
  /** The picker's own way to choose a model (it is then the person's explicit choice). */
  setModel(model: string): void;
  /** How a new chat works when nothing else is picked (Settings). */
  defaults(): { mode: Mode; interactionMode: InteractionMode };
  newId(): string;
  /** Reads an app's setup (core/harness/app.ts); undefined when it does not answer. */
  ask?(action: string): Promise<unknown>;
  /** The boxes an app's page filled in, for the panel of the new chat. */
  begin?(setup: Setup, start: HarnessStart, canvas?: boolean): Promise<void>;
  /** Opens another app beside this one. */
  view?(target: { app: string; view: string; params: Record<string, unknown> }): void;
}

type Choices = Pick<UiState, "model" | "effort" | "thinking" | "interactionMode" | "mode" | "research">;

const RUNNING = "Wait for the task to finish, then choose a setup.";

export class SetupActions {
  /** The composer's choices from before a setup changed them. */
  private before?: Choices;
  /** The chat `state.setup` was last settled for (a new chat: none), so reading the same chat again changes nothing. */
  private shownFor?: string;
  private loaded?: Promise<void>;
  /** What an app's page gave before its setup was added: it goes to the panel once the person uses that one. */
  after?: { id: string; start: HarnessStart; canvas?: boolean };

  constructor(private readonly host: SetupHost) {}

  load(): Promise<void> {
    this.loaded ??= Promise.resolve(this.host.kv.get<unknown>(SETUPS_KEY)).then((v) => {
      if (!this.host.isDisposed()) this.host.set({ setups: readSetups(v) });
    }, () => { this.loaded = undefined; });
    return this.loaded;
  }

  async open(): Promise<void> {
    this.host.set({ setupsSheet: { open: true } });
    await this.load();
    await this.readOffers();
  }

  /** The setups that apps bring, read from each when the sheet opens. One that does not answer, or says what a setup may not, is named with why. */
  private async readOffers(): Promise<void> {
    const { ask } = this.host, offers = ask ? setupOffers(this.host.getState().actions ?? []) : [];
    if (!offers.length) return;
    const read = await Promise.all(offers.map(async (o) => ({ app: o.app, name: o.name, setup: offeredSetup(o, await ask!(o.action).catch(() => undefined)) })));
    if (!this.host.isDisposed() && this.host.getState().setupsSheet.open) this.patch({ offers: read });
  }

  /** The person adds an app's setup, or takes its newer words. From here on it is theirs: the app cannot change it by itself. */
  async add(app: string): Promise<void> {
    const { offers, saving } = this.host.getState().setupsSheet, setup = offers?.find((o) => o.app === app)?.setup;
    if (!setup || "error" in setup || saving) return;
    this.patch({ saving: true, error: undefined });
    try {
      let full = false;
      await this.write((list) => {
        const was = list.find((x) => x.id === setup.id);
        if (was) return list.map((x) => (x === was ? { ...was, work: setup.work! } : x));
        full = list.length >= SETUP_LIMITS.count;
        return full ? list : [...list, setup];
      });
      this.patch(full ? { saving: false, error: `You can keep ${SETUP_LIMITS.count} setups. Delete one first.` } : { saving: false, notice: `${setup.name} added.` });
    } catch (e) {
      this.patch({ saving: false, error: `Could not add this setup: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  /** Builder's Start with words in its box for an app that brings a setup (its handoff.ts `setupStartParam`). It makes nothing until the person asks. */
  makeInBuilder(): void {
    this.close();
    this.host.view?.({ app: "dev.mini.builder", view: "main", params: { start: true, for: "agent-setup" } });
  }

  close(): void {
    this.host.set({ setupsSheet: { open: false } });
  }

  private patch(p: Partial<UiState["setupsSheet"]>): void {
    this.host.set({ setupsSheet: { ...this.host.getState().setupsSheet, ...p } });
  }

  /** The person's setups and Mini's own. */
  all(): Setup[] { return withOwn(this.host.getState().setups); }

  /** What the message box has now, as a setup's fields. */
  private now(): Pick<Setup, "model" | "effort" | "interactionMode" | "mode" | "research"> {
    const s = this.host.getState();
    return { ...(s.model ? { model: s.model } : {}), effort: s.effort, interactionMode: s.interactionMode ?? "act", mode: s.mode, research: !!s.research };
  }

  /** The editor on a new setup, filled in from the message box. Nothing is saved until Save. */
  startNew(): void {
    const { setup } = this.host.getState();
    this.patch({ edit: { id: "", name: "", ...this.now(), ...(setup?.work ? { work: setup.work } : {}) }, isNew: true, error: undefined, notice: undefined });
  }

  edit(id: string): void {
    const setup = this.all().find((x) => x.id === id);
    if (setup) this.patch({ edit: setup, isNew: false, error: undefined, notice: undefined });
  }

  cancelEdit(): void {
    if (!this.host.getState().setupsSheet.saving) this.patch({ edit: undefined, isNew: undefined, error: undefined });
  }

  /** The editor's "Use this chat's choices": the message box's model, effort and modes, in place of the ones saved. */
  takeNow(): void {
    const { edit, saving } = this.host.getState().setupsSheet;
    if (!edit || saving) return;
    const { model: _m, effort: _e, interactionMode: _i, mode: _p, research: _r, ...rest } = edit;
    this.patch({ edit: { ...rest, ...this.now() } });
  }

  /** Read again before each write, so a setup saved in another window is not lost. */
  private async write(change: (list: Setup[]) => Setup[]): Promise<Setup[]> {
    const stored = await this.host.kv.get<unknown>(SETUPS_KEY);
    const odd = leftOut(stored, (row) => readSetups([row]).length > 0, "Your setups");
    const list = change(readSetups(stored));
    await this.host.kv.set(SETUPS_KEY, [...list, ...odd]);
    if (!this.host.isDisposed()) this.host.set({ setups: list });
    return list;
  }

  /** Save the editor. A new setup is also used in this chat, unless a task is running in it. */
  async save(typed: { name: string; maxSteps?: number; costBudgetUsd?: number; apps: readonly string[]; work?: SetupWork | null }): Promise<void> {
    const { edit, isNew, saving } = this.host.getState().setupsSheet;
    if (!edit || saving) return;
    const name = setupName(typed.name);
    if (!name) { this.patch({ error: "Give the setup a name." }); return; }
    const { maxSteps: _s, costBudgetUsd: _c, apps: _a, ...kept } = edit;
    const setup: Setup = {
      ...kept, id: edit.id || this.host.newId(), name,
      ...(typed.maxSteps !== undefined ? { maxSteps: typed.maxSteps } : {}),
      ...(typed.costBudgetUsd !== undefined ? { costBudgetUsd: typed.costBudgetUsd } : {}),
      ...(typed.apps.length ? { apps: [...typed.apps] } : {}), ...(typed.work ? { work: typed.work } : {}),
    };
    if (typed.work === null) delete setup.work;
    const clash = (list: Setup[]) => list.some((x) => x.id !== setup.id && x.name.toLowerCase() === name.toLowerCase());
    this.patch({ saving: true, error: undefined });
    try {
      let refused = "";
      await this.write((list) => {
        if (clash(list)) refused = `You already have a setup called ${name}. Choose another name.`;
        else if (!list.some((x) => x.id === setup.id) && list.length >= SETUP_LIMITS.count) refused = `You can keep ${SETUP_LIMITS.count} setups. Delete one first.`;
        return refused ? list : list.some((x) => x.id === setup.id) ? list.map((x) => (x.id === setup.id ? setup : x)) : [...list, setup];
      });
      if (this.host.isDisposed()) return;
      if (refused) { this.patch({ saving: false, error: refused }); return; }
      this.patch({ saving: false, edit: undefined, isNew: undefined, notice: `${name} saved.` });
      const s = this.host.getState();
      if ((isNew || s.setup?.id === setup.id) && !s.session.running && !s.conv?.bot) await this.choose(setup.id);
    } catch (e) {
      this.patch({ saving: false, error: `Could not save this setup: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  /** Move a setup to another model. The rest of it stays. */
  async setModel(id: string, model: string): Promise<void> {
    let found = false;
    await this.write((list) => list.map((x) => { if (x.id !== id) return x; found = true; return { ...x, model }; }));
    if (!found) throw new Error("That setup no longer exists.");
  }

  /**
   * One change of how a setup works, after the person said yes to it. A change to one of Mini's own makes it theirs. False when there was
   * nothing to change. A chat that uses it goes by the new words from its next task on.
   */
  async improve(id: string, change: (spec: WorkSpec) => WorkSpec | undefined): Promise<boolean> {
    await this.load();
    let made = false;
    await this.write((list) => {
      const was = withOwn(list).find((x) => x.id === id), spec = was?.work && change(specOf(was.work));
      if (!was?.work || !spec) return list;
      const { own: _own, ...work } = was.work, next: Setup = { ...was, work: { ...work, spec } };
      made = true;
      return list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? next : x)) : [...list, next];
    });
    const s = this.host.getState();
    if (made && s.setup?.id === id && !s.session.running) await this.choose(id);
    return made;
  }

  /** Delete it from the list. A chat that uses it keeps its limits until another choice is made there. */
  async remove(id: string): Promise<void> {
    const setup = this.host.getState().setups.find((x) => x.id === id);
    if (!setup || this.host.getState().setupsSheet.saving) return;
    this.patch({ saving: true, error: undefined });
    try {
      await this.write((list) => list.filter((x) => x.id !== id));
      this.patch({ saving: false, edit: undefined, isNew: undefined, notice: isOwnId(id) ? `${setup.name} is as it came with Mini again.` : `${setup.name} deleted. Chats that use it keep its limits.` });
    } catch (e) {
      this.patch({ saving: false, error: `Could not delete this setup: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  /** Build a standalone `.mini-setup.json` file for a saved, app-brought, or Mini setup. */
  exportFile(setupOrId: string | Setup): ExportSetupResult {
    const target = typeof setupOrId === "string" ? this.all().find((x) => x.id === setupOrId) : setupOrId;
    if (!target) return { ok: false, message: "That setup could not be found." };
    return makeSetupFile(target);
  }

  /** Parse a picked `.mini-setup.json` file and open the review screen before saving anything. */
  beginImport(text: string, fileName: string): void {
    if (this.host.getState().setupsSheet.saving) return;
    const parsed = parseSetupFile(text);
    if (!parsed.ok) {
      this.patch({ importing: undefined, error: parsed.message, notice: undefined });
      return;
    }
    this.patch({ edit: undefined, isNew: undefined, importing: { setup: parsed.setup, notes: parsed.notes, fileName }, error: undefined, notice: undefined });
  }

  cancelImport(): void {
    if (!this.host.getState().setupsSheet.saving) this.patch({ importing: undefined, error: undefined });
  }

  /** Save a reviewed imported setup under `nameInput`, refusing clashes and limits cleanly. */
  async confirmImport(nameInput: string): Promise<void> {
    const { importing, saving } = this.host.getState().setupsSheet;
    if (!importing || saving) return;
    const name = setupName(nameInput);
    if (!name) { this.patch({ error: "Give the setup a name." }); return; }
    const setup: Setup = { ...importing.setup, id: this.host.newId(), name };
    const clash = (list: Setup[]) => list.some((x) => x.name.toLowerCase() === name.toLowerCase());
    this.patch({ saving: true, error: undefined });
    try {
      let refused = "";
      await this.write((list) => {
        if (clash(list)) refused = `You already have a setup called ${name}. Choose another name.`;
        else if (list.length >= SETUP_LIMITS.count) refused = `You can keep ${SETUP_LIMITS.count} setups. Delete one first.`;
        return refused ? list : [...list, setup];
      });
      if (this.host.isDisposed()) return;
      if (refused) { this.patch({ saving: false, error: refused }); return; }
      this.patch({ saving: false, importing: undefined, error: undefined, notice: `${name} imported.` });
    } catch (e) {
      if (!this.host.isDisposed()) this.patch({ saving: false, error: `Could not import this setup: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  /** Use a setup in the open chat (or the new one), or none. The chat keeps it, so it holds when the chat is opened again.
   * `justWork`: Mini picked it for a task, so only how to work comes along. */
  async choose(id: string | undefined, justWork = false): Promise<boolean> {
    const s = this.host.getState();
    const found = id === undefined ? undefined : this.all().find((x) => x.id === id), setup = found && justWork ? onlyWork(found) : found;
    if ((id !== undefined && !setup) || s.conv?.bot) return false;
    if (s.session.running) { this.host.set({ info: RUNNING }); return false; }
    const conv = s.conv?.id;
    const own = this.around();
    if (conv) {
      try {
        await this.host.editConv((c) => {
          if (setup) c.setup = setup;
          else delete c.setup;
          const does = setup?.interactionMode ?? own.interactionMode, asks = setup?.mode ?? own.mode;
          if (does) c.interactionMode = does;
          // Kept on the chat like a pick in the Mode menu, so the chat comes back asking as much as the setup says.
          if (asks === this.host.defaults().mode) delete c.permission;
          else c.permission = asks;
          return undefined;
        });
      } catch (e) {
        this.host.set({ error: `Could not change this chat's setup: ${e instanceof Error ? e.message : String(e)}` });
        return false;
      }
      if (this.host.isDisposed() || this.host.getState().conv?.id !== conv) return true;
    }
    this.shownFor = conv;
    this.leave(true);
    if (setup) this.apply(setup);
    const { after } = this;
    this.after = undefined;
    if (setup && after?.id === setup.id && !conv) await this.host.begin?.(setup, after.start, after.canvas);
    return true;
  }

  /**
   * A chat is on screen, or a new one: show the setup it has. `settled`: what it does and how much it asks are on screen already,
   * from the chat itself or, for a new chat, from the person's defaults; only a new chat asked for again still has the setup's.
   */
  follow(conv: Pick<Conversation, "id" | "bot" | "setup"> | undefined, settled = !!conv): void {
    const s = this.host.getState();
    const has = conv?.bot ? undefined : conv?.setup;
    if (conv && this.shownFor === conv.id) return;
    const same = has?.id === s.setup?.id;
    this.shownFor = conv?.id;
    if (same) return;
    // The new chat became this chat: its first run saved the setup, and the choices on screen are already these.
    this.leave(!settled);
    const now = has && this.all().find((x) => x.id === has.id);
    if (has) this.apply(now ? (isOnlyWork(has) ? onlyWork(now) : now) : has, has);
  }

  /**
   * The person's choices without the setup on screen: the ones from before it, except one they changed since, which is theirs.
   * With no setup, what is on screen. A run in another chat starts from these too (`Controller.runOptions`).
   */
  around(): Choices {
    const s = this.host.getState();
    const { before } = this;
    const { model, effort, thinking, interactionMode, mode, research } = s;
    const now: Choices = { model, effort, thinking, interactionMode, mode, research };
    const setup = s.setup;
    if (!setup || !before) return now;
    return {
      model: setup.model && model === setup.model ? before.model : model,
      ...(setup.effort && effort === setup.effort ? { effort: before.effort, thinking: before.thinking } : { effort, thinking }),
      interactionMode: setup.interactionMode && interactionMode === setup.interactionMode ? before.interactionMode : interactionMode,
      mode: setup.mode && mode === setup.mode ? before.mode : mode,
      research: setup.research !== undefined && !!research === setup.research ? before.research : research,
    };
  }

  /** Put the person's own choices back. `ways`: also what it does and how much it asks, unless those are already right (`follow`). */
  private leave(ways: boolean): void {
    const s = this.host.getState();
    if (!s.setup) { this.before = undefined; return; }
    const { model, interactionMode, mode, ...rest } = this.around();
    this.before = undefined;
    this.host.set({ setup: undefined });
    if (model !== s.model) this.host.setModel(model);
    this.host.set({ ...rest, ...(ways ? { interactionMode, mode } : {}) });
  }

  /** `was`: the chat was opened with this setup, as it was then. The chat already says what it does and how much it asks. */
  private apply(setup: Setup, was?: Setup): void {
    const s = this.host.getState();
    const ways = was ? this.host.defaults() : s;
    this.before = {
      model: s.model, effort: s.effort, thinking: s.thinking, research: s.research,
      interactionMode: setup.interactionMode ? ways.interactionMode : s.interactionMode, mode: setup.mode ? ways.mode : s.mode,
    };
    // A setup changed since may make its chats ask more; what the person picked in one is never loosened by it.
    const stricter = was && setup.mode && setup.mode !== was.mode ? stricterMode(s.mode, setup.mode) : s.mode;
    const known = !setup.model || !s.modelsLoaded || s.models.some((m) => modelKey(m) === setup.model);
    if (setup.model && known) this.host.setModel(setup.model);
    this.host.set({
      setup,
      ...(setup.effort ? { effort: setup.effort, thinking: thinkingFor(setup.effort) } : {}),
      mode: was ? stricter : setup.mode ?? s.mode,
      ...(setup.research !== undefined ? { research: setup.research } : {}),
      ...(!was && setup.interactionMode ? { interactionMode: setup.interactionMode } : {}),
      ...(known ? {} : { info: `The model in ${setup.name} is not available now, so this chat keeps its own.` }),
    });
  }
}
