// The Dashboard's state, held in signals so that a refresh redraws one widget and nothing else:
// the document (layout), edit mode, the widget declarations, and one state signal per widget instance.
import { batch, computed, signal, type Signal } from "@preact/signals";
import { asDashError, type HostApi } from "./client";
import { applyMap } from "./core/mapping";
import { normalizeWidgetData, emptyData } from "./core/data";
import { DOC_KEY, addInstance, appKey, defaultDoc, dropUnusedCustoms, newCustom, reconcilePristine, removeInstance, sanitizeDoc, setInput, setOrder, setSize, uid, upsertCustom } from "./core/doc";
import { INBOX_KEY, applyInbox } from "./core/inbox";
import { builtinSpec } from "./core/builtins";
import { NO_POLICY, chooseDoc, parsePolicy, parseTeamLayout, resolveInline, type DashPolicy, type TeamLayout } from "./core/orgPolicy";
import { Scheduler, type Clock } from "./core/scheduler";
import type { ActionRef, CustomWidget, Doc, Instance, OpenTarget, Size, WidgetData, WidgetDecl } from "./core/types";

export interface Kv { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; delete?(key: string): Promise<void> }
export interface WState<T = unknown> { status: "loading" | "ok" | "error"; data?: T; error?: string; code?: string; at?: number; busy?: boolean }

export interface StoreOptions { host: HostApi; kv: Kv; clock?: Clock; saveDelayMs?: number; now?: () => number; /** This app's own settings (`mini.settings`): the person's choices. */ settings?: Record<string, unknown> }

export class Store {
  readonly doc = signal<Doc | null>(null);
  readonly editing = signal(false);
  readonly decls = signal<WidgetDecl[]>([]);
  readonly declsNote = signal<string | undefined>(undefined);
  readonly loadError = signal<string | undefined>(undefined);
  /** Minute clock for the greeting and the Clock widget; frozen while hidden. */
  readonly minute = signal(Date.now());
  /** Last thing announced to screen readers (moves, resizes, adds). */
  readonly announce = signal("");
  readonly toastText = signal<string | undefined>(undefined);
  /** The instance whose keyboard focus must survive a re-render. */
  focusId: string | null = null;
  /** The organization's published Dashboard policy (D4). Absent outside an org. */
  readonly policy = signal<DashPolicy>(NO_POLICY);
  /** The person's own settings (manifest `settings`). */
  readonly mine = signal<Record<string, unknown>>({});
  /** Approve / Deny on "Needs you": the org's choice when it made one, else the person's. */
  readonly inline = computed(() => resolveInline(this.policy.value.inlineApprovals, this.mine.value.inlineApprovals));
  /** The organization fixed this dashboard: members cannot change it. */
  readonly fixed = signal(false);
  /** The dashboard on screen is the team's, not yet the person's own (it is not saved until they change something). */
  private fromTeam = false;
  private team: TeamLayout | null = null;
  private stored: Doc | null = null;

  readonly host: HostApi;
  readonly scheduler: Scheduler;
  private kv: Kv;
  private states = new Map<string, Signal<WState>>();
  private registered = new Map<string, string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private saveDelay: number;
  private now: () => number;
  private epoch = 0;

  constructor(o: StoreOptions) {
    this.host = o.host; this.kv = o.kv; this.mine.value = o.settings ?? {}; this.saveDelay = o.saveDelayMs ?? 400; this.now = o.now ?? Date.now;
    this.scheduler = new Scheduler({ clock: o.clock });
  }

  // ---------------------------------------------------------------- loading
  /** Read the dashboard of the current workspace (kv is per workspace), the apps' widgets, and the agent's inbox. */
  async load(): Promise<void> {
    const epoch = ++this.epoch;
    this.scheduler.pause();
    for (const id of [...this.registered.keys()]) this.scheduler.remove(id);
    this.registered.clear(); this.states.clear();
    this.loadError.value = undefined;
    let stored: Doc | null = null;
    try { stored = sanitizeDoc(await this.kv.get(DOC_KEY)); }
    catch (e) { this.loadError.value = asDashError(e).message; }
    await this.refreshDecls(false);
    await this.readOrg();
    if (epoch !== this.epoch) return;
    this.stored = stored;
    const chosen = chooseDoc(stored, this.team, this.decls.value);
    this.fixed.value = chosen.fixed;
    this.fromTeam = chosen.fromTeam;
    if (chosen.fixed) this.editing.value = false;
    let doc: Doc;
    if (chosen.fromTeam && chosen.doc) { doc = chosen.doc; this.doc.value = doc; }
    else {
      doc = stored ? reconcilePristine(stored, this.decls.value) : defaultDoc(this.decls.value);
      if (!stored || doc !== stored) { this.doc.value = doc; this.saveSoon(); }
    }
    const inbox = await this.pullInbox(doc);
    if (epoch !== this.epoch) return;
    doc = inbox ?? doc;
    batch(() => { this.doc.value = doc; });
    this.sync();
    this.scheduler.resume();
  }

  /** When the apps' widgets were last asked for: coming back to the window re-asks, but at most every 20 seconds. */
  private declsAt = 0;
  async refreshDecls(resync = true, force = true): Promise<void> {
    if (!force && this.now() - this.declsAt < 20_000) return;
    this.declsAt = this.now();
    try {
      const w = await this.host.widgets();
      batch(() => { this.decls.value = w.decls; this.declsNote.value = w.note; });
      const doc = this.doc.value;
      if (doc && resync && this.fromTeam && !doc.edited) {
        // The team's dashboard follows the apps that are installed here.
        const next = chooseDoc(this.stored, this.team, w.decls).doc;
        if (next && JSON.stringify(next.items.map((i) => i.id)) !== JSON.stringify(doc.items.map((i) => i.id))) { this.doc.value = next; this.sync(); }
      } else if (doc && resync) {
        const next = reconcilePristine(doc, w.decls);
        if (next !== doc) { this.doc.value = next; this.saveSoon(); }
        // A widget whose app came or went changes what its instance can load: `sync` notices through the declaration.
        this.sync();
      }
    } catch (e) { this.declsNote.value = asDashError(e).message; }
  }

  /** The org's policy and the team layout. Fail-soft: outside an org, offline, or on a host without these routes there are none. */
  private async readOrg(): Promise<void> {
    const [pol, cfg] = await Promise.all([
      (this.host.policy?.() ?? Promise.resolve(null)).catch(() => null),
      (this.host.orgConfig?.() ?? Promise.resolve(null)).catch(() => null),
    ]);
    this.policy.value = parsePolicy(pol);
    this.team = cfg ? parseTeamLayout(cfg.values) : null;
  }

  /** The person changed their settings. */
  setMine(settings: Record<string, unknown>): void { this.mine.value = settings ?? {}; }

  /** Specs the Agent queued with `dashboard.widget.add.v1` become widgets. */
  async pullInbox(base?: Doc): Promise<Doc | null> {
    if (this.fixed.value) return null; // the specs wait in the inbox: this dashboard is the organization's
    try {
      const inbox = await this.kv.get(INBOX_KEY);
      if (!Array.isArray(inbox) || !inbox.length) return null;
      const cur = base ?? this.doc.value;
      if (!cur) return null;
      const { doc, added } = applyInbox(cur, inbox);
      await this.kv.set(INBOX_KEY, []);
      if (!added.length) return null;
      if (!base) { this.doc.value = doc; this.sync(); }
      this.saveSoon();
      this.say(added.length === 1 ? `Added “${added[0]}” from the Agent` : `Added ${added.length} widgets from the Agent`);
      return doc;
    } catch { return null; }
  }

  // ---------------------------------------------------------------- saving
  saveSoon(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.flush(); }, this.saveDelay);
  }
  /** Write now (also on hide), one write at a time, last one wins. */
  flush(): Promise<void> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const doc = this.doc.value;
    // The team's dashboard is not the person's own until they change something; a fixed one never is.
    if (!doc || this.fixed.value || (this.fromTeam && !doc.edited)) return this.saving;
    this.saving = this.saving.then(() => this.kv.set(DOC_KEY, doc)).catch((e) => this.say(`Couldn't save your dashboard: ${asDashError(e).message}`));
    return this.saving;
  }

  // ---------------------------------------------------------------- edits
  private edit(fn: (d: Doc) => Doc): void {
    const d = this.doc.value; if (!d) return;
    if (this.fixed.value) { this.say("Your organization sets this dashboard, so it can't be changed here."); return; }
    const next = fn(d);
    if (next === d) return;
    this.doc.value = next;
    this.sync();
    this.saveSoon();
  }
  say(text: string): void { this.toastText.value = text; this.announce.value = text; }

  add(inst: Omit<Instance, "id">, custom?: CustomWidget): string {
    const id = uid();
    this.edit((d) => addInstance(custom ? upsertCustom(d, custom) : d, { ...inst, id }));
    return id;
  }
  remove(id: string): void { this.edit((d) => dropUnusedCustoms(removeInstance(d, id))); }
  reorder(ids: string[]): void { this.edit((d) => setOrder(d, ids)); }
  resize(id: string, size: Size): void { this.edit((d) => setSize(d, id, size)); }
  setSettings(id: string, input: Record<string, unknown> | undefined): void { this.edit((d) => setInput(d, id, input)); }
  rename(id: string, title: string): void { this.edit((d) => ({ ...d, edited: true, items: d.items.map((i) => (i.id === id ? { ...i, title: title || undefined } : i)) })); }
  replaceDoc(next: Doc): void { if (this.fixed.value) return; this.fromTeam = false; this.doc.value = { ...next, edited: true }; this.sync(); this.saveSoon(); }
  resetToDefault(): void {
    if (this.fixed.value) return;
    // With a team layout, "default" is the team's; the person's own saved dashboard goes away so it stays that way after a reload.
    const t = chooseDoc(null, this.team, this.decls.value);
    if (t.fromTeam && t.doc) {
      this.doc.value = t.doc; this.fromTeam = true; this.stored = null; this.sync();
      void (this.kv.delete ? this.kv.delete(DOC_KEY) : this.kv.set(DOC_KEY, t.doc)).catch(() => {});
      return;
    }
    this.fromTeam = false;
    this.doc.value = defaultDoc(this.decls.value); this.sync(); this.saveSoon();
  }
  saveCustom(w: CustomWidget): void {
    const d = this.doc.value; if (!d || this.fixed.value) return;
    this.fromTeam = false;
    this.doc.value = upsertCustom(d, w);
    // A changed source or map reloads every instance of it.
    for (const i of d.items) if (i.ref.t === "custom" && i.ref.id === w.id) { this.registered.delete(i.id); this.scheduler.remove(i.id); }
    this.sync(); this.saveSoon();
  }
  newCustomWidget = newCustom;

  // ---------------------------------------------------------------- what a widget is
  decl(inst: Instance): WidgetDecl | undefined { return inst.ref.t === "app" ? this.decls.value.find((w) => w.appId === (inst.ref as { app: string }).app && w.id === (inst.ref as { widget: string }).widget) : undefined; }
  custom(inst: Instance): CustomWidget | undefined { return inst.ref.t === "custom" ? this.doc.value?.customs[inst.ref.id] : undefined; }

  /** The allowed sizes of an instance's widget. */
  sizesOf(inst: Instance): Size[] {
    if (inst.ref.t === "builtin") return builtinSpec(inst.ref.id)?.sizes ?? ["m"];
    if (inst.ref.t === "app") return this.decl(inst)?.sizes ?? ["s", "m", "l", "xl"];
    return ["s", "m", "l", "xl"];
  }
  titleOf(inst: Instance): string {
    if (inst.title) return inst.title;
    if (inst.ref.t === "builtin") return builtinSpec(inst.ref.id)?.title ?? "Widget";
    if (inst.ref.t === "app") return this.decl(inst)?.title ?? "Widget";
    return this.custom(inst)?.title ?? "Widget";
  }
  refreshSecOf(inst: Instance): number {
    if (inst.ref.t === "builtin") return builtinSpec(inst.ref.id)?.refreshSec ?? 0;
    if (inst.ref.t === "app") return this.decl(inst)?.refreshSec ?? 300;
    return this.custom(inst)?.refreshSec ?? 300;
  }

  state(id: string): Signal<WState> {
    let s = this.states.get(id);
    if (!s) this.states.set(id, (s = signal<WState>({ status: "loading" })));
    return s;
  }

  // ---------------------------------------------------------------- loading widget data
  /** Keep the scheduler in step with the document: new instances start loading, removed ones stop. */
  sync(): void {
    const doc = this.doc.value; if (!doc) return;
    const live = new Set(doc.items.map((i) => i.id));
    for (const id of [...this.registered.keys()]) if (!live.has(id)) { this.scheduler.remove(id); this.registered.delete(id); this.states.delete(id); }
    for (const inst of doc.items) {
      // Re-register when what the widget loads changed (its settings, or its declaration arrived).
      const sig = JSON.stringify([inst.ref, inst.input ?? null, this.refreshSecOf(inst), this.decl(inst)?.action ?? null, this.custom(inst) ?? null]);
      if (this.registered.get(inst.id) === sig) continue;
      this.registered.set(inst.id, sig);
      this.scheduler.add(inst.id, this.refreshSecOf(inst), () => this.load1(inst.id));
    }
  }

  refresh(id: string): void { this.scheduler.refresh(id); }
  refreshAll(): void { this.scheduler.refreshAll(); void this.pullInbox(); }

  private async load1(id: string): Promise<void> {
    const inst = this.doc.value?.items.find((i) => i.id === id); if (!inst) return;
    const st = this.state(id);
    st.value = { ...st.value, busy: true, status: st.value.data === undefined && st.value.status !== "error" ? "loading" : st.value.status };
    try {
      const data = await this.fetchData(inst);
      st.value = { status: "ok", data, at: this.now() };
    } catch (e) {
      const d = asDashError(e);
      st.value = { ...st.value, busy: false, status: "error", error: d.message, code: d.code };
      throw e;
    }
  }

  private async fetchData(inst: Instance): Promise<unknown> {
    const r = inst.ref;
    if (r.t === "builtin") return this.loadBuiltin(r.id);
    if (r.t === "app") {
      const d = this.decl(inst);
      if (!d) {
        if (this.decls.value.length || this.declsNote.value === undefined) throw new Error("This widget's app is not installed any more. Remove the widget, or install the app again.");
        throw new Error("Dashboard cannot see the apps' widgets right now. Try again in a moment.");
      }
      return normalizeWidgetData(await this.host.invokeRead(d.action, inst.input ?? {}));
    }
    const c = this.custom(inst);
    if (!c) throw new Error("This widget's definition is missing. Remove it and build it again.");
    const out = await this.host.invokeRead(c.source.action, c.source.input ?? {});
    const data = applyMap(c.template, c.map, out);
    return data.updatedAt ? data : { ...data, updatedAt: this.now() };
  }

  async loadBuiltin(id: string): Promise<unknown> {
    switch (id) {
      case "needs-you": return this.host.requests();
      case "activity": return this.host.activity(30);
      case "summary": {
        const [summary, activity] = await Promise.all([this.host.summary(), this.host.activity(200).catch(() => null)]);
        const midnight = new Date(this.now()); midnight.setHours(0, 0, 0, 0);
        return { summary, widgets: this.decls.value.length, today: activity ? activity.filter((a) => a.at >= midnight.getTime()).length : null, capped: activity ? activity.length >= 200 : false };
      }
      default: return null;
    }
  }

  // ---------------------------------------------------------------- doing things
  open(t: OpenTarget): void {
    try { this.host.openView({ app: t.app, view: t.view ?? "main", params: t.params }); } catch (e) { this.say(asDashError(e).message); }
  }

  /** An item's button: the person pressed it, so approvals are waited for and the widget refreshes after. */
  async runAction(instId: string, a: ActionRef): Promise<boolean> {
    try {
      await this.host.invokePerson(a.id, a.input ?? {});
      this.refresh(instId);
      return true;
    } catch (e) { this.say(asDashError(e).message); return false; }
  }

  empty(text: string): WidgetData { return emptyData(text); }

  // ---------------------------------------------------------------- visibility
  private hiddenBy = new Set<string>();
  setHidden(reason: string, hidden: boolean): void {
    const was = this.hiddenBy.size > 0;
    if (hidden) this.hiddenBy.add(reason); else this.hiddenBy.delete(reason);
    const is = this.hiddenBy.size > 0;
    if (is === was) return;
    if (is) { this.scheduler.pause(); void this.flush(); }
    else { this.minute.value = this.now(); this.scheduler.resume(); void this.pullInbox(); void this.refreshDecls(true, false); }
  }
  get hidden(): boolean { return this.hiddenBy.size > 0; }
  focused(): void { if (!this.hidden) { this.minute.value = this.now(); this.scheduler.onFocus(); void this.pullInbox(); void this.refreshDecls(true, false); } }

  dispose(): void { this.scheduler.dispose(); if (this.saveTimer) clearTimeout(this.saveTimer); }
}

export { appKey };
