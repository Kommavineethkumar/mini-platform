// A host for the tests: a workspace folder in memory that answers `host.fs` as crates/mini-caps/src/fs.rs does (its codes, its
// refusals, `append`, `rename` that replaces only when told), and the slice of `mini` Tables uses. `fault` breaks a call on purpose.
import type { AppRecordKind, AppRecordsRead } from "@mini/sdk";
import type { SidebarEntry } from "@mini/types";
import { strToU8, strFromU8 } from "./bytes";

const fail = (code: string, message: string, detail?: unknown) => Object.assign(new Error(message), { code, ...(detail ? { detail } : {}) });
interface Node { bytes: Uint8Array; mtime: number; readonly?: boolean; link?: boolean }
type Args = { path?: string; from?: string; to?: string; content?: string; encoding?: string; offset?: number; length?: number; append?: boolean; overwrite?: boolean };

export class FakeHost {
  files = new Map<string, Node>();
  kv = new Map<string, unknown>();
  rows = new Map<string, SidebarEntry>();
  calls: { op: string; path: string }[] = [];
  toasts: { text: string; action?: string; error?: boolean }[] = [];
  opened: unknown[] = [];
  sent: { intent: string; data: Record<string, unknown> }[] = [];
  /** The actions other apps offer, what was asked of them, and what they answer. */
  offered: string[] = [];
  asked: { action: string; input: unknown }[] = [];
  answer: (action: string, input: unknown) => unknown = () => null;
  active = new Set<(on: boolean) => void>();
  /** Whether handing over breaks. */
  sendBreaks = false;
  title = "";
  /** The team's rooms (teamRoom.ts). Undefined: a Mini without them. */
  collab: unknown;
  /** What Mini shows teammates as open here, what was said to be done to it, and who opens an item by its key. */
  onShow: { key: string; title: string } | null = null;
  linkable: { key: string; title: string } | null = null;
  did: { words: string; key?: string; title?: string }[] = [];
  openers = new Set<(key: string) => unknown>();
  /** What the team's own apps share (`mini.appRecords`): the kinds, null where they can't be asked for, and the records of each. */
  made: AppRecordKind[] | null = [];
  madeRecords = new Map<string, AppRecordsRead>();
  /** Refuses the next changes with these words. */
  madeNo = "";
  madeChanges: { app: string; table: string; id: string; fields: Record<string, unknown>; expect?: Record<string, unknown> }[] = [];
  openedItems: { app: string; key: string; context?: unknown }[] = [];
  private madeLook = new Set<() => void>();
  /** Something changed in one of those apps. */
  madeTell(): void { for (const fn of [...this.madeLook]) fn(); }
  settings: Record<string, unknown> = {};
  /** The person's model: none, or what it says to a letter. */
  model: ((letter: { system: string; user: string }, signal?: AbortSignal) => Promise<string>) | undefined;
  letters: { system: string; user: string }[] = [];
  workspace = "ws-a";
  params: Record<string, unknown> = {};
  clock = 1000;
  /** Asked before every file call: throw to refuse it. `after` runs once the call is done, for a lost answer. */
  fault: ((op: string, a: Args) => void) | undefined;
  after: ((op: string, a: Args) => void) | undefined;
  private listeners = new Map<string, Set<(v: never) => void>>();
  private handlers = new Map<string, (v: unknown) => unknown>();
  private sidebar = new Map<string, Set<(v: { id: string; action?: string }) => unknown>>();
  private apply = new Set<(p: Record<string, unknown>) => unknown>();
  private watches = new Set<{ path: string; tell: () => void }>();

  put(path: string, text: string, more: Partial<Node> = {}): void { this.files.set(path, { bytes: strToU8(text), mtime: ++this.clock, ...more }); }
  text(path: string): string | undefined { const n = this.files.get(path); return n && strFromU8(n.bytes); }
  /** Every file left in the folder: a save must not leave its temporary one. */
  names(): string[] { return [...this.files.keys()].sort(); }

  async fs(op: string, a: Args): Promise<unknown> {
    const rel = (p = "") => p.replace(/^\$\{workspace\}\/?/, "");
    const path = rel(a.from ?? a.path);
    this.calls.push({ op, path });
    await Promise.resolve();
    this.fault?.(op, a);
    const node = this.files.get(path), body = () => Uint8Array.from(atob(a.content ?? ""), (c) => c.charCodeAt(0));
    const out = ((): unknown => {
      switch (op) {
        case "stat": return node ? { exists: true, kind: node.link ? "symlink" : "file", size: node.link ? 11 : node.bytes.length, mtime: node.mtime, readonly: !!node.readonly } : { exists: false };
        case "read": {
          if (!node) throw fail("not_found", "file not found");
          const bytes = node.bytes.slice(a.offset ?? 0, (a.offset ?? 0) + (a.length ?? 0));
          return { data: Buffer.from(bytes).toString("base64"), size: node.bytes.length, offset: a.offset, length: bytes.length };
        }
        case "create":
          if (node) throw fail("conflict", "a file with that name already exists");
          this.files.set(path, { bytes: body(), mtime: ++this.clock });
          return {};
        case "write": {
          const was = a.append && node ? node.bytes : new Uint8Array(), add = body(), bytes = new Uint8Array(was.length + add.length);
          bytes.set(was); bytes.set(add, was.length);
          this.files.set(path, { bytes, mtime: ++this.clock });
          return {};
        }
        case "rename": {
          const to = rel(a.to);
          if (!node) throw fail("not_found", "nothing to rename at that path");
          if (this.files.has(to) && !a.overwrite) throw fail("conflict", "something already exists at the destination");
          // The file may be written between the app's last look and this: `before` does that.
          const { was } = a as { was?: { size: number; mtime: number } }, there = this.files.get(to);
          if (was && (there?.bytes.length !== was.size || there.mtime !== was.mtime)) throw Object.assign(fail("conflict", "the file at the destination was changed meanwhile"), { detail: { reason: "changed" } });
          this.files.delete(path); this.files.set(to, node);
          return { ok: true };
        }
        case "remove": if (!this.files.delete(path)) throw fail("not_found", "nothing to remove at that path"); return { ok: true };
        case "list": {
          const at = path ? `${path}/` : "", seen = new Map<string, { name: string; kind: string; size: number; mtime: number }>();
          for (const [p, n] of this.files) {
            if (!p.startsWith(at)) continue;
            const [name = "", ...below] = p.slice(at.length).split("/");
            seen.set(name, below.length ? { name, kind: "dir", size: 0, mtime: 0 } : { name, kind: "file", size: n.bytes.length, mtime: n.mtime });
          }
          if (path && !seen.size) throw fail("not_found", "folder not found");
          return { entries: [...seen.values()] };
        }
        default: throw fail("invalid_input", `host.fs has no operation ${op}`);
      }
    })();
    this.after?.(op, a);
    return out;
  }

  /** What `@mini/sdk` is to the app under test. */
  readonly mini = (() => {
    const host = this;
    const listen = <T>(map: Map<string, Set<T>>, name: string, fn: T) => { const set = map.get(name) ?? new Set<T>(); map.set(name, set.add(fn)); return () => { set.delete(fn); }; };
    const guard = (ws?: string) => { if (ws !== undefined && ws !== host.workspace) throw fail("invalid_input", "storage.kv workspace changed"); };
    const key = (k: string) => `${host.workspace}|${k}`;
    return {
      get context() { return { workspace: host.workspace }; },
      get view() { return { params: host.params, instance: "v1", slot: "full-page" }; },
      get settings() { return host.settings; },
      get collab() { return host.collab; },
      shared: {
        show: (item: { key: string; title: string } | null) => { host.onShow = item; },
        linkable: (item: { key: string; title: string } | null) => { host.linkable = item; },
        onOpen: (fn: (key: string) => unknown) => { host.openers.add(fn); return () => { host.openers.delete(fn); }; },
        openItem: (o: { app: string; key: string; context?: unknown }) => { host.openedItems.push(o); return true; },
        did: (words: string, item?: { key: string; title: string }) => { const at = item ?? host.onShow; if (at) host.did.push({ words, key: at.key, title: at.title }); },
      },
      hostUrl: "http://host",
      appRecords: {
        kinds: (on: (k: AppRecordKind[] | null) => void) => { const look = () => on(structuredClone(host.made)); host.madeLook.add(look); queueMicrotask(look); return () => { host.madeLook.delete(look); }; },
        watch: ({ app, table }: { app: string; table: string }, on: (r: AppRecordsRead) => void) => {
          const look = () => on(structuredClone(host.madeRecords.get(`${app}/${table}`) ?? { state: "none", records: [], mayWrite: false, people: [] }));
          host.madeLook.add(look); queueMicrotask(look); return () => { host.madeLook.delete(look); };
        },
        change: async (c: { app: string; table: string; id: string; fields: Record<string, string | number | boolean>; expect?: Record<string, unknown> }) => {
          host.madeChanges.push(c);
          await Promise.resolve();
          if (host.madeNo) return { ok: false, says: host.madeNo };
          const read = host.madeRecords.get(`${c.app}/${c.table}`);
          if (read) host.madeRecords.set(`${c.app}/${c.table}`, { ...read, records: read.records.map((r) => (r.id === c.id ? { ...r, fields: { ...r.fields, ...c.fields } } : r)) });
          host.madeTell();
          return { ok: true };
        },
      },
      model: {
        catalog: async () => ({ models: host.model ? [{ id: "m", provider: "p" }] : [] }),
        async *complete(req: { system: string; messages: { content: string }[] }, o: { signal?: AbortSignal } = {}) {
          const letter = { system: req.system, user: req.messages[0].content };
          host.letters.push(letter);
          yield { type: "text", text: await host.model?.(letter, o.signal) };
          yield { type: "done" };
        },
      },
      cap: (id: string, op: string, a: Args) => (id === "actions.invoke" ? Promise.resolve({ actions: host.offered.map((x) => ({ id: x })) }) : host.fs(op, a)),
      call: async (action: string, input: unknown) => { host.asked.push({ action, input }); return host.answer(action, input); },
      onActive: (cb: (on: boolean) => void) => { host.active.add(cb); cb(true); return () => { host.active.delete(cb); }; },
      fs: { watch: async (path: string, tell: () => void) => { const w = { path: path.replace("${workspace}/", ""), tell }; host.watches.add(w); return () => { host.watches.delete(w); }; } },
      kv: {
        get: async (k: string, ws?: string) => { guard(ws); return structuredClone(host.kv.get(key(k))); },
        set: async (k: string, v: unknown, ws?: string) => { guard(ws); host.kv.set(key(k), structuredClone(v)); },
        delete: async (k: string, ws?: string) => { guard(ws); host.kv.delete(key(k)); },
        compareExchange: async (k: string, was: unknown, next: unknown, ws?: string) => {
          guard(ws);
          if (JSON.stringify(host.kv.get(key(k))) !== JSON.stringify(was)) return false;
          if (next === undefined) host.kv.delete(key(k)); else host.kv.set(key(k), structuredClone(next));
          return true;
        },
        getPrefix: async (p: string, n = 500, ws?: string) => { guard(ws); return [...host.kv].filter(([k]) => k.startsWith(key(p))).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, n).map(([k, value]) => ({ key: k.slice(host.workspace.length + 1), value: structuredClone(value) })); },
      },
      on: (name: string, fn: (v: never) => void) => listen(host.listeners, name, fn),
      handle: (name: string, fn: (v: unknown) => unknown) => { host.handlers.set(name, fn); return () => { host.handlers.delete(name); }; },
      onViewParams: (fn: (p: Record<string, unknown>) => unknown) => { host.apply.add(fn); void fn(host.params); return () => { host.apply.delete(fn); }; },
      ui: {
        setTitle: (t: string) => { host.title = t; }, openView: (v: unknown) => { host.opened.push(v); },
        toast: (text: string, action?: string) => { host.toasts.push({ text, ...(action ? { action } : {}) }); }, toastError: (text: string) => { host.toasts.push({ text, error: true }); },
      },
      intents: { send: async (r: { intent: string; data: Record<string, unknown> }) => { if (host.sendBreaks) throw new Error("bridge gone"); host.sent.push(r); return { ok: true, status: "ok", handler: "dev.mini.notes/notes.create.v1" }; } },
      sidebar: {
        list: async () => structuredClone([...host.rows.values()]),
        upsert: async (rows: SidebarEntry[]) => { for (const r of rows) { const { ownerInstance = host.rows.get(r.id)?.ownerInstance, ...rest } = r; host.rows.set(r.id, { ...rest, ...(ownerInstance ? { ownerInstance } : {}) }); } return rows.length; },
        remove: async (ids: string[]) => { for (const id of ids) host.rows.delete(id); return ids.length; },
        on: (name: string, fn: (v: { id: string; action?: string }) => unknown) => listen(host.sidebar, name, fn),
      },
    };
  })();

  tell(name: string, v: unknown): void { for (const fn of [...this.listeners.get(name) ?? []]) fn(v as never); }
  async hand(params: Record<string, unknown>): Promise<void> { for (const fn of this.apply) await fn(params); }
  async call(action: string, input?: unknown): Promise<unknown> { const h = this.handlers.get(action); if (!h) throw new Error(`no handler for ${action}`); return h(input); }
  async row(command: string, id: string): Promise<unknown> { let out: unknown; for (const fn of [...this.sidebar.get(command) ?? []]) { const r = await fn({ id }); out ??= r; } return out; }
  /** Presses the button of the last toast. */
  press(): void { this.tell("command", { name: "toast.action", args: { action: this.toasts.at(-1)?.action } }); }
  /** Another app wrote the file: the host says so. */
  async touched(path: string): Promise<void> { for (const w of this.watches) if (w.path === path) w.tell(); }
  reset(): void {
    this.made = []; this.madeRecords.clear(); this.madeNo = ""; this.madeChanges = []; this.openedItems = []; this.madeLook.clear();
    for (const m of [this.files, this.kv, this.rows, this.listeners, this.handlers, this.sidebar]) m.clear();
    this.active.clear(); this.offered = []; this.asked = []; this.answer = () => null; this.apply.clear(); this.watches.clear(); this.calls = []; this.letters = []; this.model = undefined; this.settings = {}; this.toasts = []; this.opened = []; this.sent = []; this.sendBreaks = false; this.params = {}; this.workspace = "ws-a"; this.collab = undefined; this.onShow = this.linkable = null; this.did = []; this.openers.clear(); this.fault = this.after = undefined;
  }
}
