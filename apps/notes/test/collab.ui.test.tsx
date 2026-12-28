// @vitest-environment happy-dom
// Notes over `mini.collab` (design § 10 phase 8): team sync and presence, view-only roles, and personal isolation.
// The rooms are the SDK's real ones; only the transport (a relay standing in for the portal) and `mini.kv` are faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { showWords } from "./showWords";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabRole, type CollabScope, type WireOp, type WirePresence } from "@mini/types";

const mocks = vi.hoisted(() => ({
  state: { collab: undefined as unknown, context: { workspace: "ws_1", account: "acc_1" } as { workspace: string; account?: string; org?: string; project?: string } },
  toast: vi.fn(),
  /** What this device's storage holds, and the view's listeners (the last one of each). */
  stored: new Map<string, unknown>(), on: new Map<string, (value: unknown) => void>(),
  toastError: vi.fn(),
  /** What Notes does with files carried over from Files, while it takes them. */
  files: undefined as import("@mini/sdk/fileDrop").TakeFiles | undefined,
  openView: vi.fn(),
  sidebar: new Map<string, (value: { id: string; action: string }) => Promise<unknown>>(),
  /** What Notes named as the item it shows, newest last; and how Mini hands it a teammate's key. */
  shared: { shown: [] as unknown[], open: undefined as ((key: string) => unknown) | undefined, waiting: undefined as string | undefined },
  request: vi.fn<(method: string, path: string, body?: unknown) => Promise<unknown>>(),
  api: {
    list: vi.fn(async () => [{ id: "n_local", text: "Only mine", title: "Only mine", pinned: false, createdAt: 1, updatedAt: 1 }]),
    trash: vi.fn(async () => [] as (Note & { trashedAt: number })[]), restore: vi.fn<(id: string, ws: string) => Promise<Note>>(), search: vi.fn(async () => []), create: vi.fn(), update: vi.fn(), remove: vi.fn(), revisions: vi.fn(async () => []), restoreRevision: vi.fn(),
  },
}));
vi.mock("../src/api", () => ({ api: mocks.api, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get context() { return mocks.state.context; }, get collab() { return mocks.state.collab; },
    request: mocks.request,
    kv: { get: async (key: string) => mocks.stored.get(key), set: async (key: string, value: unknown) => { mocks.stored.set(key, structuredClone(value)); }, list: async () => [] },
    settings: {}, view: { params: {}, slot: "pane" },
    on: (name: string, cb: (value: unknown) => void) => { mocks.on.set(name, cb); return () => {}; }, handle: () => () => {}, sidebar: { on: (name: string, cb: (value: { id: string; action: string }) => Promise<unknown>) => {
      mocks.sidebar.set(name, cb);
      return () => { mocks.sidebar.delete(name); };
    } },
    ui: { setTitle: vi.fn(), toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView },
    files: { take: (how: import("@mini/sdk/fileDrop").TakeFiles) => { mocks.files = how; return () => { mocks.files = undefined; }; } },
    shared: {
      show: (item: unknown) => { mocks.shared.shown.push(item); },
      onOpen: (cb: (key: string) => unknown) => {
        mocks.shared.open = cb;
        if (mocks.shared.waiting !== undefined) { cb(mocks.shared.waiting); mocks.shared.waiting = undefined; }
        return () => { mocks.shared.open = undefined; };
      },
    },
  },
}));
import { createCollabRoom, type CollabDriver, type CollabDriverContext, type CollabDriverEvent, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { useCopyActions, type CollabRefs } from "../src/ui/useCollabSession";
import { App } from "../src/App";
import { BRIEF_ROOM, validSection, type BriefArrangement, type Section } from "../src/brief";
import { copyRoom, NOTE_ENTRY_BYTES, type NotesArrangement, type NotesRoom } from "../src/collab";
import { titleOf, type Note } from "../src/core";
import { enter, leave } from "./focus";

/** What was asked of the host, but for its list of installed apps: the More menu reads that to know whether Creative is here. */
const sentToHost = () => mocks.request.mock.calls.filter(([, path]) => path !== "/api/v1/apps?context=current");
/** The value, or the test fails here saying it was missing. */
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as any;
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));

function teamScope(role: CollabRole, self = { id: "usr_me", name: "Me" }): CollabScope {
  const project = mocks.state.context.project;
  const kind = project ? "project" : "workspace";
  const ids = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1", ...(project ? { projectId: project } : {}) };
  return { kind, key: collabScopeKey(kind, ids), ...ids, label: { workspace: "Design", org: "Acme" }, role, capabilities: capabilitiesFor(role, kind), self };
}

/** One "portal" for every team room: numbers ops and passes them, and presence, to the other members. */
function relay() {
  let head = 0;
  const members = new Set<{ deliver: (m: CollabDriverEvent) => void }>();
  const log: WireOp[] = [];
  const traffic = { loads: 0, sends: 0 };
  let refuseNext = false;
  let actorless = false;
  let generation = 0;
  let setHold: { id: string; enter: () => void; wait: Promise<void> } | undefined;
  return {
    log, traffic,
    holdSet(id: string) {
      let entered!: () => void, release!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      const wait = new Promise<void>(resolve => { release = resolve; });
      setHold = { id, enter: entered, wait };
      return { started, release };
    },
    /** Hold the next write, whatever it is, on its way to the portal. */
    holdNext() { return this.holdSet("*"); },
    setStatus(status: "offline" | "live") { for (const member of members) member.deliver({ k: "status", status }); },
    refuseNextWrite() { refuseNext = true; },
    replayNextWithoutSession() { actorless = true; },
    replaceWithSameRows() { generation++; for (const member of members) member.deliver({ k: "resync" }); },
    driver: (ctx: CollabDriverContext): CollabDriver => {
      const listeners = new Set<(m: CollabDriverEvent) => void>();
      let seen = generation;
      const me = { deliver: (m: CollabDriverEvent) => [...listeners].forEach((cb) => cb(copy(m))) };
      members.add(me);
      const others = (m: CollabDriverEvent) => { for (const x of members) if (x !== me) x.deliver(m); };
      return {
        async load() { traffic.loads++; const generationChanged = seen !== generation; seen = generation; return { ops: copy(log), head, ...(generationChanged ? { generationChanged: true as const } : {}) }; },
        async send(ops) {
          traffic.sends++;
          const holding = setHold;
          if (holding && ops.some(op => op.op === "set" && (holding.id === "*" || op.id === holding.id))) {
            setHold = undefined;
            holding.enter();
            await holding.wait;
          }
          if (refuseNext) {
            refuseNext = false;
            return { head, applied: [], rejected: ops.map((_, i) => ({ i, code: "storage", message: "Test write refused" })) };
          }
          const numbered = ops.map((op) => ({ ...copy(op), seq: ++head }) as WireOp);
          log.push(...numbered);
          const session = actorless ? "" : ctx.session;
          actorless = false;
          others({ k: "ops", head, session, ops: numbered, origin: "remote" });
          return { head, applied: numbered.map((op, i) => ({ i, seq: must(op.seq) })), rejected: [] };
        },
        presence(p: WirePresence) { others({ k: "presence", peer: p }); },
        listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
        close() { members.delete(me); },
      };
    },
  };
}

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

const beside = new WeakMap<object, ReturnType<typeof relay>>();
/** A `mini.collab` whose team rooms go through `net`, with a `mini.kv` of its own (one device). */
function fakeCollab(scope: CollabScope, net: ReturnType<typeof relay>) {
  let cur = scope;
  const subs = new Set<(s: CollabScope) => void>();
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => cur, onScope(cb) { subs.add(cb); return () => { subs.delete(cb); }; }, workspace: () => "ws_1", appId: () => "dev.mini.notes" };
  const rooms: string[] = [];
  /** What is kept of the notes is in a room beside them, with a log of its own. */
  const through = (name: string) => {
    if (!name.endsWith("-past")) return net.driver;
    const kept = beside.get(net) ?? relay();
    beside.set(net, kept);
    return kept.driver;
  };
  const collab: MiniCollab = {
    scope: () => cur,
    teamScope: () => cur.kind === "personal" && scope.kind !== "personal" ? scope : cur.kind === "personal" ? undefined : cur,
    onScope: host.onScope,
    room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => {
      rooms.push(name);
      if (opts.scope === "team") {
        const team = collab.teamScope?.();
        if (!team) throw new Error("No team room.");
        return createCollabRoom({ ...host, scope: () => collab.teamScope?.() ?? cur,
          onScope: cb => host.onScope(() => cb(collab.teamScope?.() ?? cur)) }, name, { ...opts, driver: through(name) });
      }
      const personal = cur.kind === "personal" || opts.scope === "personal";
      return createCollabRoom(host, name, personal ? opts : { ...opts, driver: through(name) });
    }) as MiniCollab["room"],
    setMode: vi.fn(),
  };
  return { collab, host, kv, rooms, setScope(s: CollabScope) { cur = s; [...subs].forEach((cb) => cb(s)); } };
}

const host = document.createElement("div");
document.body.append(host);
const opened: { close(): void }[] = [];
let net: ReturnType<typeof relay>;
beforeEach(() => { net = relay(); mocks.state.context = { workspace: "ws_1", account: "acc_1", org: undefined, project: undefined }; });
afterEach(() => { render(null, host); opened.splice(0).forEach((r) => r.close()); mocks.state.collab = undefined; mocks.api.trash.mockReset().mockResolvedValue([]); vi.clearAllMocks(); });

const tick = async (ms = 10) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const mount = async (scope: CollabScope) => {
  const c = fakeCollab(scope, net);
  mocks.state.collab = c.collab;
  await act(async () => { render(<App />, host); });
  await tick();
  return c;
};
/** A teammate on another device. */
const teammate = async (name = "Asha", role: CollabRole = "member", maxEntryBytes?: number) => {
  const c = fakeCollab(teamScope(role, { id: `usr_${name.toLowerCase()}`, name }), net);
  const room = await c.collab.room<Note, NotesArrangement>("notes", { maxEntryBytes }) as NotesRoom;
  opened.push(room);
  return room;
};
const note = (id: string, text: string, pinned = false, at = 1): Note => ({ id, text, pinned, createdAt: at, updatedAt: at });
const byLabel = (label: string, root: ParentNode = host) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const byText = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
/** The note toolbar's More button, and a row of the menu it opens (portalled: looked up in `document`). */
const more = () => host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]');
const moreRow = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="More"] [role="menuitem"]')].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const titles = () => [...host.querySelectorAll(".item .title")].map((e) => e.textContent);
const textarea = () => must(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]'));
const type = async (text: string) => {
  const ta = textarea();
  await act(async () => { enter(ta); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { leave(ta); });
  await tick();
};
/** Offered once Notes knows that Board cannot be added to from here. */
const review = async () => { await vi.waitFor(() => expect(byText("Review task title")).toBeTruthy()); await click(byText("Review task title")); };
const click = async (b: Element | null | undefined) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await tick(); };
const polite = () => host.querySelector('[role="status"][aria-live="polite"]')?.textContent ?? "";

describe("Notes in a team workspace", () => {
  it("keeps both choices and the original draft when combined text cannot fit a shared note", async () => {
    const asha = await teammate("Asha", "member", NOTE_ENTRY_BYTES);
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    const mine = "私".repeat(12_000);
    const theirs = "界".repeat(12_000);
    await act(() => {
      const ta = textarea();
      ta.value = mine;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", theirs));
    await vi.waitFor(() => expect(byText("Keep both")).toBeTruthy());
    const writes = net.log.length;
    await click(byText("Keep both"));
    expect(host.querySelector('[data-testid="conflict-banner"]')?.textContent).toContain("Both versions together are too long");
    expect(textarea().value).toBe(mine);
    expect(net.log).toHaveLength(writes);
    expect(asha.get("n_a")?.value.text).toBe(theirs);
    await click(byText("Keep mine"));
    expect(asha.get("n_a")?.value.text).toBe(mine);
  });

  it("an answered conflict gives the keyboard to the note's text", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "Mine";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", "Theirs"));
    await vi.waitFor(() => expect(byText("Keep theirs")).toBeTruthy());
    const seen = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    act(() => (byText("Keep theirs") as HTMLElement).focus());
    await click(byText("Keep theirs"));
    seen.mockRestore();
    expect(host.querySelector('[data-testid="conflict-banner"]')).toBeNull();
    expect(document.activeElement).toBe(textarea());
  });

  it("does not announce that a conflict choice was kept when its save was refused", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "My private edit";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", "Teammate edit"));
    await vi.waitFor(() => expect(byText("Keep mine")).toBeTruthy());
    net.refuseNextWrite();
    await click(byText("Keep mine"));
    expect(asha.get("n_a")?.value.text).toBe("Teammate edit");
    expect(textarea().value).toBe("My private edit");
    expect(polite()).not.toContain("Kept your version.");
  });

  it("keeps the latest local draft when choosing a Notes conflict outcome", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "My first edit";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", "Teammate edit"));
    await vi.waitFor(() => expect(byText("Keep mine")).toBeTruthy());
    const keep = byText("Keep mine");
    if (!keep) throw new Error("Missing conflict choice");
    await act(() => {
      const ta = textarea();
      ta.value = "My latest edit after conflict";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      keep.click();
    });
    await vi.waitFor(() => expect(polite()).toContain("Kept your version."));
    expect(asha.get("n_a")?.value.text).toBe("My latest edit after conflict");
    expect(textarea().value).toBe("My latest edit after conflict");
  });

  it.each([false, true])("distinguishes a cleared note from a removed one in conflict review (deleted: %s)", async deleted => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Previously shared note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "Keep my unsaved text";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    if (deleted) await asha.remove("n_a");
    else await asha.update("n_a", note("n_a", ""));
    const banner = () => host.querySelector('[data-testid="conflict-banner"]');
    await vi.waitFor(() => expect(banner()).not.toBeNull());
    expect(textarea().value).toBe("Keep my unsaved text");
    const comparison = banner()?.querySelector('[aria-label="Their version"]');
    if (deleted) {
      expect(comparison).toBeNull();
      expect(byText("Accept deletion")).toBeTruthy();
      expect(byText("Keep theirs")).toBeUndefined();
    } else {
      expect(comparison?.textContent).toContain("Empty note");
      expect(byText("Accept deletion")).toBeUndefined();
      const writes = net.log.length;
      await click(byText("Keep theirs"));
      expect(banner()).toBeNull();
      expect(textarea().value).toBe("");
      expect(asha.get("n_a")?.value.text).toBe("");
      expect(net.log).toHaveLength(writes);
    }
  });

  it("updates a Notes conflict review when the teammate edits again", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "Unsaved local draft";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", "Teammate first revision"));
    const review = () => host.querySelector('[aria-label="Their version"]')?.textContent ?? "";
    await vi.waitFor(() => expect(review()).toContain("Teammate first revision"));
    await asha.update("n_a", note("n_a", "Teammate current revision"));
    await tick();
    expect(review()).toContain("Teammate current revision");
    expect(textarea().value).toBe("Unsaved local draft");
    const writes = net.log.length;
    await click(byText("Keep theirs"));
    expect(textarea().value).toBe("Teammate current revision");
    expect(asha.get("n_a")?.value.text).toBe("Teammate current revision");
    expect(net.log).toHaveLength(writes);
  });

  it.each(["edit", "delete", "named edit"] as const)("attributes a shared Notes conflict to the current event only: %s", async change => {
    const asha = await teammate();
    const bea = await teammate("Bea");
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    asha.setPresence({ selection: ["n_other"], editing: "n_other" });
    await vi.waitFor(() => expect(host.querySelector(".presence-stack")?.textContent).toContain("A"));
    await asha.update("n_other", note("n_other", "Unrelated note"));
    await vi.waitFor(() => expect(polite()).toContain("Asha changed 1 note"));

    await act(() => {
      const ta = textarea();
      ta.value = "Keep my unsaved note";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const current = asha.get("n_a");
    if (!current) throw new Error("Missing original note");
    if (change !== "named edit") net.replayNextWithoutSession();
    if (change === "delete") await bea.remove("n_a");
    else await (change === "named edit" ? asha : bea).update("n_a", note("n_a", "Current remote note"));
    const conflict = () => host.querySelector('[data-testid="conflict-banner"]');
    await vi.waitFor(() => expect(conflict()).not.toBeNull());
    expect(conflict()?.textContent).toContain(change === "delete" ? "Someone deleted this note" : change === "named edit" ? "Asha edited this note" : "Someone edited this note");
    expect(textarea().value).toBe("Keep my unsaved note");
    if (change !== "delete") expect(conflict()?.querySelector('[aria-label="Their version"]')?.textContent).toContain("Current remote note");
    expect(byText("Keep mine")).toBeTruthy();
    expect(byText(change === "delete" ? "Accept deletion" : "Keep theirs")).toBeTruthy();
    expect(net.log).toHaveLength(3);
  });

  it("keeps the Notes conflict draft and review when edit access is lost", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    const c = await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "Local draft should survive";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", "Teammate revision"));
    await vi.waitFor(() => expect(byText("Keep mine")).toBeTruthy());
    const old = byText("Keep mine");
    if (!old) throw new Error("Missing conflict choice");
    const writes = net.log.length;
    await act(() => { c.setScope(teamScope("guest")); old.click(); });
    await tick();
    expect(asha.get("n_a")?.value.text).toBe("Teammate revision");
    expect(net.log).toHaveLength(writes);
    expect(textarea().value).toBe("Local draft should survive");
    expect(byText("Keep mine")?.disabled).toBe(true);
    expect(byText("Keep both")?.disabled).toBe(true);
    expect(byText("Keep theirs")?.disabled).toBe(false);
    await act(() => { c.setScope(teamScope("member")); });
    await vi.waitFor(() => expect(byText("Keep mine")?.disabled).toBe(false));
    await click(byText("Keep mine"));
    expect(asha.get("n_a")?.value.text).toBe("Local draft should survive");
    expect(net.log).toHaveLength(writes + 1);
  });

  it("does not publish unfinished Notes text when the editor blurs or the save timer fires", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    const ta = textarea();
    const writes = net.log.length;
    await act(() => {
      ta.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      ta.value = "確";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      leave(ta);
    });
    await tick(750);
    expect(asha.get("n_a")?.value.text).toBe("Base note");
    expect(net.log).toHaveLength(writes);
    await act(() => {
      ta.value = "確認しました。";
      ta.dispatchEvent(new Event("compositionend", { bubbles: true }));
      leave(ta);
    });
    await vi.waitFor(() => expect(asha.get("n_a")?.value.text).toBe("確認しました。"));
    expect(net.log).toHaveLength(writes + 1);
  });

  it("keeps a Notes conflict choice private until the input method finishes", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    const ta = textarea();
    await act(() => {
      ta.value = "Local draft";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", note("n_a", "Teammate update"));
    await vi.waitFor(() => expect(byText("Keep mine")).toBeTruthy());
    const keep = byText("Keep mine");
    if (!keep) throw new Error("Missing conflict choice");
    const writes = net.log.length;
    await act(() => {
      ta.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      ta.value = "確";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      keep.click();
    });
    await tick();
    expect(asha.get("n_a")?.value.text).toBe("Teammate update");
    expect(net.log).toHaveLength(writes);
    await act(() => {
      ta.value = "確認しました。";
      ta.dispatchEvent(new Event("compositionend", { bubbles: true }));
      keep.click();
    });
    await vi.waitFor(() => expect(asha.get("n_a")?.value.text).toBe("確認しました。"));
    expect(net.log).toHaveLength(writes + 1);
  });

  it("keeps the Notes editor open if Preview is pressed during composition", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    const ta = textarea();
    const preview = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(tab => tab.textContent === "Preview");
    if (!preview) throw new Error("Missing Preview mode");
    await act(() => {
      ta.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      ta.value = "確";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      preview.click();
    });
    expect(textarea()).toBe(ta);
    expect(asha.get("n_a")?.value.text).toBe("Base note");
    await act(() => {
      ta.value = "確認しました。";
      ta.dispatchEvent(new Event("compositionend", { bubbles: true }));
      leave(ta);
      preview.click();
    });
    expect(host.querySelector('textarea[aria-label="Note text"]')).toBeNull();
    await vi.waitFor(() => expect(asha.get("n_a")?.value.text).toBe("確認しました。"));
  });

  it("syncs notes and the pinned order between teammates", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Asha's plan"));
    await mount(teamScope("member"));
    expect(mocks.api.list).not.toHaveBeenCalled();
    expect(host.querySelector(".collab-pill")?.textContent).toContain("Design · Can edit");
    expect(titles()).toEqual(["Asha's plan"]);

    // a teammate's new note shows up without a reload
    await asha.update("n_b", note("n_b", "Second", false, 2));
    await tick();
    expect(titles()).toEqual(["Second", "Asha's plan"]);

    // my new note reaches the teammate
    await click(byLabel("New note"));
    await type("Mine\nhello team");
    const mine = asha.entries().find((e) => e.value.text === "Mine\nhello team");
    expect(mine).toBeTruthy();

    // pinning is shared: the note's flag and the shared order of pinned notes
    await click(byLabel("Pin note"));
    expect(asha.get(must(mine).id)?.value.pinned).toBe(true);
    expect(asha.arrangement().pinned).toEqual([must(mine).id]);
    await asha.batch([{ op: "set", id: "n_a", value: { ...note("n_a", "Asha's plan"), pinned: true } }, { op: "arr", key: "pinned", value: ["n_a", must(mine).id] }]);
    await tick();
    expect(titles().slice(0, 2)).toEqual(["Asha's plan", "Mine"]);

    // a teammate's edit to the note I have open replaces the text while I have nothing unsaved
    await asha.update(must(mine).id, { ...must(asha.get(must(mine).id)).value, text: "Mine\nedited by Asha" });
    await tick();
    expect(textarea().value).toBe("Mine\nedited by Asha");
  });

  it.each(["link now has a destination", "only an unrelated note arrived"] as const)("reviews a missing shared wiki link when %s", async scenario => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const asha = await teammate();
    await asha.update("n_source", note("n_source", "# Source plan\n\n[[Release notes]]"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await click(byText("Preview"));
    await click(host.querySelector(".md-wiki.missing"));
    const confirm = must(byText("Create note"));
    const exists = scenario === "link now has a destination";
    const other = exists ? "# Release NOTES\n\nAsha's confirmed draft" : "# Deployment status";
    await asha.update("n_teammate", note("n_teammate", other, false, 2));
    await vi.waitFor(() => expect(titles()).toContain(titleOf(other)));
    const previous = { ...net.traffic };

    await click(confirm);
    const destinations = asha.entries().filter(row => titleOf(row.value.text).toLowerCase() === "release notes");
    expect(destinations).toHaveLength(1);
    expect(destinations[0]?.pending).not.toBe(true);
    if (exists) {
      expect(destinations[0]?.id).toBe("n_teammate");
      expect(net.traffic).toEqual(previous);
      expect(host.querySelector(".preview h1")?.textContent).toBe("Source plan");
      expect(mocks.toast).toHaveBeenCalledWith("A note with that title is now available. Open the link again.");
      await click(host.querySelector(".md-wiki"));
      expect(host.querySelector(".preview")?.textContent).toContain("Asha's confirmed draft");
      expect(net.traffic.sends).toBe(previous.sends);
    } else {
      expect(destinations[0]?.id).not.toBe("n_teammate");
      expect(net.traffic.sends).toBe(previous.sends + 1);
      expect(textarea().value).toBe("Release notes\n\n");
    }
  });

  it("rechecks the shared wiki destination after the existing source save finishes", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const asha = await teammate();
    const original = "# Source plan\n\n[[Release notes]]";
    const edited = `${original}\n\nKeep the reviewed source edit.`;
    await asha.update("n_source", note("n_source", original));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await click(byText("Split"));
    const held = net.holdSet("n_source");
    try {
      await act(() => {
        const field = textarea();
        field.value = edited;
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await click(host.querySelector(".md-wiki.missing"));
      await click(byText("Create note"));
      await held.started;
      expect(asha.get("n_source")?.value.text).toBe(original);
      await asha.update("n_teammate", note("n_teammate", "# Release notes\n\nAsha's confirmed destination", false, 2));
      await vi.waitFor(() => expect(titles()).toContain("Release notes"));
    } finally { held.release(); }
    await vi.waitFor(() => expect(asha.get("n_source")?.value.text).toBe(edited));
    await tick();
    expect(asha.entries().filter(row => titleOf(row.value.text) === "Release notes").map(row => row.id)).toEqual(["n_teammate"]);
    expect(textarea().value).toBe(edited);
    expect(mocks.toast).toHaveBeenCalledWith("A note with that title is now available. Open the link again.");
    expect(net.log).toHaveLength(3); // Initial source, Asha's destination, B's already-started source save.
  });

  it("does not toggle a teammate's inserted task through a stale Split preview", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const asha = await teammate();
    const before = "# Release\n\n- [ ] Review plan";
    const inserted = "# Release\n\n- [ ] Check fixtures\n- [ ] Review plan";
    await asha.update("n_a", note("n_a", before));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await click(byText("Split"));
    const checkbox = (label: string) => [...host.querySelectorAll(".preview .md-task")]
      .find(row => row.textContent?.trim() === label)?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const oldReview = must(checkbox("Review plan"));
    expect(oldReview.disabled).toBe(false);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => { await asha.update("n_a", note("n_a", inserted)); });
      expect(textarea().value).toBe(inserted);
      expect(checkbox("Check fixtures")).toBeUndefined();
      expect(checkbox("Review plan")).toBe(oldReview);
      const afterAsha = { ...net.traffic };
      await act(async () => { oldReview.click(); });
      expect(asha.get("n_a")?.value.text).toBe(inserted);
      expect(net.traffic).toEqual(afterAsha);
      expect(oldReview.disabled).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(120); });
      const currentReview = must(checkbox("Review plan"));
      expect(must(checkbox("Check fixtures")).checked).toBe(false);
      expect(currentReview.disabled).toBe(false);
      await act(async () => { currentReview.click(); });
      expect(asha.get("n_a")?.value.text).toBe(inserted.replace("[ ] Review plan", "[x] Review plan"));
      expect(net.traffic.sends).toBe(afterAsha.sends + 1);
    } finally { vi.useRealTimers(); }
  });

  it.each(["before repaint", "after repaint"] as const)("retires a still-visible checklist when the active project changes (%s)", async moment => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const asha = await teammate();
    const text = "# Release\n\n- [ ] Review plan";
    await asha.update("n_a", note("n_a", text));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await click(byText("Split"));
    const control = must(host.querySelector<HTMLInputElement>('.preview input[type="checkbox"]'));
    expect(control.disabled).toBe(false);
    const traffic = { ...net.traffic };

    await act(async () => {
      mocks.state.context = { ...mocks.state.context, project: "proj_next" };
      if (moment === "before repaint") control.click();
    });
    if (moment === "after repaint") {
      await click(byText("Preview"));
      await click(host.querySelector('.preview input[type="checkbox"]'));
    }
    expect(asha.get("n_a")?.value.text).toBe(text);
    expect(net.traffic).toEqual(traffic);
  });

  it("copies just one reviewed Board task title from the exact observed shared note revision", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    try {
      const asha = await teammate();
      const text = "Release plan\nInternal meeting notes\n- [ ] Check fixtures\n- [ ] Check fixtures\n- [x] Already done\n```md\n- [ ] Example only\n```";
      await asha.update("n_a", note("n_a", text));
      await asha.update("n_b", note("n_b", "Other plan\n- [ ] Other task"));
      await mount(teamScope("member"));
      await click(host.querySelector(".item [title='Release plan']") ?? [...host.querySelectorAll(".item")].find(row => row.textContent?.includes("Release plan")));
      await review();
      const select = () => must(host.querySelector<HTMLSelectElement>('select[aria-label="Unchecked item"]'));
      const choose = async (line: string) => act(() => { select().value = line; select().dispatchEvent(new Event("change", { bubbles: true })); });
      expect([...select().options].map(o => o.textContent)).toEqual(["Choose an item", "Line 3: Check fixtures", "Line 4: Check fixtures"]);
      await choose("4");
      const oldCopy = must(byText("Copy task title"));
      expect(clipboard).not.toHaveBeenCalled();
      const revised = text.replace("- [ ] Check fixtures\n- [ ] Check fixtures", "- [ ] Check fixtures\n- [x] Check fixtures");
      await act(async () => {
        await asha.update("n_a", note("n_a", revised, false, 2));
        oldCopy.click();
      });
      await vi.waitFor(() => expect(textarea().value).toBe(revised));
      expect(clipboard).not.toHaveBeenCalled();

      const count = net.log.length;
      await review();
      await choose("3");
      await click(byText("Copy task title"));
      expect(clipboard).toHaveBeenCalledExactlyOnceWith("Check fixtures");
      expect(host.textContent).toContain("No task was created");
      expect(net.log).toHaveLength(count);
      expect(asha.get("n_a")?.value.text).toBe(revised);
      expect(mocks.openView).not.toHaveBeenCalled();
      expect(sentToHost()).toEqual([]);
    } finally { clipboard.mockRestore(); }
  });

  it("moves keyboard focus with explicit task title review open and close only", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    try {
      const asha = await teammate();
      const text = "Release plan\n- [ ] Check fixtures";
      await asha.update("n_a", note("n_a", text));
      await mount(teamScope("member"));
      await click(host.querySelector(".item"));
      const count = net.log.length;
      await vi.waitFor(() => expect(byText("Review task title")).toBeTruthy());
      const open = must(byText("Review task title"));
      open.focus();
      await click(open);
      expect(document.activeElement).toBe(host.querySelector('select[aria-label="Unchecked item"]'));
      const close = must(byText("Close task title review"));
      close.focus();
      await click(close);
      expect(document.activeElement).toBe(byText("Review task title"));

      textarea().focus();
      await review();
      expect(document.activeElement).toBe(textarea());
      await click(byText("Close task title review"));
      expect(document.activeElement).toBe(textarea());
      await review();
      await act(async () => { await asha.update("n_a", note("n_a", `${text}\nRemote edit`, false, 2)); });
      await vi.waitFor(() => expect(byText("Review task title")).toBeTruthy());
      expect(document.activeElement).toBe(textarea());
      expect(clipboard).not.toHaveBeenCalled();
      expect(mocks.openView).not.toHaveBeenCalled();
      expect(sentToHost()).toEqual([]);
      expect(net.log).toHaveLength(count + 1); // only the teammate's deliberate synthetic update
    } finally { clipboard.mockRestore(); }
  });

  it("does not transfer a reviewed title after the active project changes or use a whole-note fallback", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Denied"));
    try {
      const asha = await teammate();
      await asha.update("n_a", note("n_a", "Release plan\n- [ ] Check fixtures"));
      await mount(teamScope("member"));
      await click(host.querySelector(".item"));
      const selectItem = async () => {
        await review();
        const input = must(host.querySelector<HTMLSelectElement>('select[aria-label="Unchecked item"]'));
        await act(() => { input.value = "2"; input.dispatchEvent(new Event("change", { bubbles: true })); });
      };
      await selectItem();
      const selectWholeNote = vi.spyOn(textarea(), "select");
      await click(byText("Copy task title"));
      expect(clipboard).toHaveBeenCalledExactlyOnceWith("Check fixtures");
      expect(host.textContent).toContain("Could not copy the title");
      expect(selectWholeNote).not.toHaveBeenCalled();
      expect(mocks.openView).not.toHaveBeenCalled();
      const held = must(byText("Copy task title"));
      await act(() => { mocks.state.context = { ...mocks.state.context, project: "other" }; held.click(); });
      expect(clipboard).toHaveBeenCalledTimes(1);
    } finally { clipboard.mockRestore(); }
  });


  it.each(["keyboard", "different focus", "unfocused pane", "pointer", "failure"] as const)(
    "keeps keyboard continuity after a copied task title, %s",
    async mode => {
      mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
      let resolve!: () => void, reject!: (error: Error) => void;
      const hold = new Promise<void>((release, fail) => { resolve = release; reject = fail; });
      const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(hold);
      try {
        const asha = await teammate();
        await asha.update("n_a", note("n_a", "Release plan\n- [ ] Check exact fixture title\n- [ ] Leave other title"));
        await mount(teamScope("member"));
        await click(host.querySelector(".item"));
        const sent = net.log.length;
        await vi.waitFor(() => expect(byText("Review task title")).toBeTruthy());
        const begin = must(byText("Review task title"));
        begin.focus();
        await click(begin);
        const pick = must(host.querySelector<HTMLSelectElement>('select[aria-label="Unchecked item"]'));
        await act(() => { pick.value = "2"; pick.dispatchEvent(new Event("change", { bubbles: true })); });
        const copy = must(byText("Copy task title"));
        copy.focus();
        const press = async () => {
          await act(() => { copy.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: mode === "pointer" ? 1 : 0 })); });
        };
        await press();
        await press();
        expect(clipboard).toHaveBeenCalledExactlyOnceWith("Check exact fixture title");
        expect(copy.getAttribute("aria-busy")).toBe("true");
        expect(copy.hasAttribute("disabled")).toBe(mode === "pointer");
        if (mode !== "pointer") expect(document.activeElement).toBe(copy);
        if (mode === "different focus") textarea().focus();
        const docFocus = mode === "unfocused pane" ? vi.spyOn(document, "hasFocus").mockReturnValue(false) : null;
        try {
          if (mode === "failure") {
            await act(async () => { reject(new Error("Fixture clipboard refusal")); await hold.catch(() => {}); });
            await vi.waitFor(() => expect(host.textContent).toContain("Could not copy the title"));
            expect(document.activeElement).toBe(copy);
            expect(copy.getAttribute("aria-busy")).toBeNull();
          } else {
            await act(async () => { resolve(); await hold; });
            await vi.waitFor(() => expect(host.textContent).toContain("No task was created."));
            expect(document.activeElement).toBe(mode === "keyboard" ? byText("Review task title")
              : mode === "different focus" ? textarea() : document.body);
          }
        } finally { docFocus?.mockRestore(); }
        expect(sentToHost()).toEqual([]);
        expect(mocks.openView).not.toHaveBeenCalled();
        expect(net.log).toHaveLength(sent);
        expect(clipboard).toHaveBeenCalledTimes(1);
      } finally { clipboard.mockRestore(); }
    },
  );

  it("retires a Notes task-title review on room replacement even when the same numbered row comes back", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    try {
      const asha = await teammate();
      const noteText = "Release plan\n- [ ] Check fixtures";
      await asha.update("n_a", note("n_a", noteText));
      const seq = must(asha.get("n_a")).seq;
      await mount(teamScope("member"));
      await click(host.querySelector(".item"));
      const choose = async () => {
        await review();
        const select = must(host.querySelector<HTMLSelectElement>('select[aria-label="Unchecked item"]'));
        await act(() => { select.value = "2"; select.dispatchEvent(new Event("change", { bubbles: true })); });
      };
      await choose();
      const obsolete = must(byText("Copy task title"));
      await act(() => net.replaceWithSameRows());
      await vi.waitFor(() => expect(byText("Review task title")).toBeTruthy());
      await act(() => obsolete.click());
      expect(clipboard).not.toHaveBeenCalled();
      expect(asha.get("n_a")).toMatchObject({ seq, value: { text: noteText } });
      await choose();
      await click(byText("Copy task title"));
      expect(clipboard).toHaveBeenCalledExactlyOnceWith("Check fixtures");
    } finally { clipboard.mockRestore(); }
  });

  it.each(["viewer", "dirty", "personal copy"] as const)("does not offer Board task title copy from an unsupported %s note", async (mode) => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: "proj_1" };
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Release plan\n- [ ] Check fixtures"));
    await mount(teamScope(mode === "viewer" ? "viewer" : "member"));
    await click(host.querySelector(".item"));
    if (mode === "dirty") {
      await vi.waitFor(() => expect(byText("Review task title")).toBeTruthy());
      const editor = textarea();
      await act(() => {
        editor.value = "Release plan\n- [ ] Not yet saved";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(asha.get("n_a")?.value.text).toBe("Release plan\n- [ ] Check fixtures");
    }
    if (mode === "personal copy") {
      await click(host.querySelector(".collab-pill"));
      await click(byText("Switch to my personal copy"));
      await click(host.querySelector(".item"));
    }
    expect(byText("Review task title")).toBeUndefined();
  });

  it("shows who is here and who is editing, and tells teammates what I have open", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Plan"));
    await mount(teamScope("member"));
    asha.setPresence({ selection: ["n_a"], editing: "n_a" });
    await tick(150);
    expect(host.querySelector(".presence-stack")?.textContent).toContain("A");
    expect(host.querySelector(".collab-pill")?.getAttribute("aria-label")).toContain("1 person here");
    // on the note in the list
    expect(host.querySelector(".peer-outline")?.textContent).toContain("Asha is editing");
    // and in the editor once I open it
    await click(host.querySelector(".item"));
    expect(host.querySelector(".peer-editing")?.textContent).toBe("Editing: Asha");

    await act(async () => { enter(textarea()); });
    await tick(150);
    const me = asha.presence().find((p) => p.id === "usr_me");
    expect(me).toMatchObject({ name: "Me", selection: ["n_a"], editing: "n_a" });
    await act(async () => { leave(textarea()); });
    await tick(150);
    expect(asha.presence().find((p) => p.id === "usr_me")?.editing).toBeUndefined();
  });
});

describe("A note's kind in a team workspace", () => {
  const kindButton = () => [...host.querySelectorAll<HTMLButtonElement>(".editor .bar button")].find((b) => /Change kind/.test(b.getAttribute("aria-label") ?? ""));
  const menuItem = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"][aria-label="Change kind"] [role="menuitem"]')].find((m) => m.textContent === name);
  const pick = async (name: string) => { await click(kindButton()); await click(menuItem(name)); };
  /** A plain note's kind is changed from the toolbar's More menu. */
  const pickFromMore = async (name: string) => { await click(more()); await click(moreRow("More…")); await click(moreRow("Change kind…")); await click(menuItem(name)); };

  it("changes a shared note's kind for everyone, and a plain note keeps no `kind` key", async () => {
    const asha = await teammate();
    await asha.update("n_a", { ...note("n_a", "Article"), kind: "clip" });
    await asha.update("n_b", note("n_b", "Plain", false, 2));
    await mount(teamScope("member"));
    await click([...host.querySelectorAll(".item")].find((r) => r.querySelector(".title")?.textContent === "Article"));
    expect(must(kindButton()).textContent).toBe("Clip");
    expect(must(kindButton()).disabled).toBe(false);

    await pick("Bookmark");
    expect(asha.get("n_a")?.value.kind).toBe("bookmark");
    expect(asha.get("n_a")?.value.text).toBe("Article");
    expect(must(kindButton()).textContent).toBe("Bookmark");

    await pick("Note");
    expect("kind" in must(asha.get("n_a")).value).toBe(false);
    expect(kindButton()).toBeUndefined();

    // a plain note can be given a kind here too
    await click([...host.querySelectorAll(".item")].find((r) => r.querySelector(".title")?.textContent === "Plain"));
    await click(more());
    await click(moreRow("More…"));
    expect(must(moreRow("Change kind…")).disabled).toBe(false);
    await click(more());
    await pickFromMore("Recipe");
    expect(asha.get("n_b")?.value.kind).toBe("recipe");
    expect(mocks.api.update).not.toHaveBeenCalled();
  });

  it("a teammate's change of kind shows on the open note, and is no conflict with my unsaved text", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Base note"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await act(() => {
      const ta = textarea();
      ta.value = "Base note\nmy edit";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await asha.update("n_a", { ...must(asha.get("n_a")).value, kind: "transcript" });
    await tick();
    expect(byText("Keep mine")).toBeUndefined();
    expect(textarea().value).toBe("Base note\nmy edit");
    expect(must(kindButton()).textContent).toBe("Transcript");

    // my save is made on their version: my text, their kind
    await act(async () => { leave(textarea()); });
    await vi.waitFor(() => expect(asha.get("n_a")?.value.text).toBe("Base note\nmy edit"));
    expect(asha.get("n_a")?.value.kind).toBe("transcript");
    expect(byText("Keep mine")).toBeUndefined();
    expect(must(kindButton()).textContent).toBe("Transcript");
  });

  it("a viewer sees the kind but cannot change it; in their personal copy they can, and the team's stays", async () => {
    const asha = await teammate();
    await asha.update("n_a", { ...note("n_a", "Article"), kind: "clip" });
    await mount(teamScope("viewer"));
    await click(host.querySelector(".item"));
    expect(must(kindButton()).textContent).toBe("Clip");
    expect(must(kindButton()).disabled).toBe(true);

    const sent = net.log.length;
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    await click(host.querySelector(".item"));
    // the copy starts with the team's kinds
    expect(must(kindButton()).textContent).toBe("Clip");
    expect(must(kindButton()).disabled).toBe(false);
    await pick("Notebook");
    expect(must(kindButton()).textContent).toBe("Notebook");
    expect(net.log.length).toBe(sent);
    expect(asha.get("n_a")?.value.kind).toBe("clip");
  });

  it("a file dropped on a team note is refused in words and its place never reaches the team; a personal copy takes it", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Release plan"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    const drop = async () => { let out: unknown; await act(async () => { out = await mocks.files?.onFiles({ files: [{ path: "HR/Salaries.xlsx", name: "Salaries.xlsx", kind: "file" }] }); }); await tick(); return out; };
    const sent = net.log.length;
    expect(await drop()).toEqual({ ok: false, reason: "Other people read this note, so your file was not added to it." });
    expect(textarea().value).toBe("Release plan");
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    await click(host.querySelector(".item"));
    expect(await drop()).toEqual({ ok: true });
    expect(textarea().value).toContain("[Salaries.xlsx](HR/Salaries.xlsx)");
    await vi.waitFor(() => expect(net.log.length).toBe(sent));
    expect(JSON.stringify(net.log)).not.toContain("Salaries");
  });
});


const beforeReading = "Release plan\nAlpha handoff";
const laterReading = "Release plan\nBeta handoff";
const newestReading = "Release plan\nGamma handoff";
const compareLabel = "View changes since opening";
const reviewDialog = () => host.querySelector(".shared-note-changes");
const displayedComparison = () => [...(reviewDialog()?.querySelectorAll("pre") ?? [])].map(block => block.textContent);

async function openProjectNoteAsReader(role: CollabRole = "viewer", project = "proj_1", offline = false) {
  mocks.state.context = { workspace: "ws_1", account: "acc_1", org: "org_1", project: project || undefined };
  const asha = await teammate();
  await asha.update("n_b", note("n_b", "Release plan\nUnrelated note", false, 1));
  await asha.update("n_a", note("n_a", beforeReading, false, 2));
  const c = await mount(teamScope(role));
  if (offline) {
    await act(() => { net.setStatus("offline"); });
    await vi.waitFor(() => expect(polite()).toContain("Offline."));
  }
  await click(host.querySelector(".item"));
  if (role === "viewer") await showWords(host);
  expect(textarea().value).toBe(beforeReading);
  return { asha, c };
}

it.each(["focused refresh", "unfocused refresh", "newer focus"] as const)("keeps the exact shared note comparison stable and preserves focus for %s", async focus => {
  const { asha, c } = await openProjectNoteAsReader();
  expect(textarea().readOnly).toBe(true);
  expect(byText(compareLabel)).toBeUndefined();

  await asha.update("n_b", note("n_b", "Release plan\nOther project note update", false, 3));
  await asha.update("n_a", note("n_a", beforeReading, true, 4));
  await tick();
  expect(byText(compareLabel)).toBeUndefined();

  await asha.update("n_a", note("n_a", laterReading, true, 5));
  await vi.waitFor(() => expect(textarea().value).toBe(laterReading));
  const firstTraffic = { ...net.traffic }, rooms = [...c.rooms], saved = [...c.kv.store];
  await click(byText(compareLabel));
  expect(displayedComparison()).toEqual([beforeReading, laterReading]);
  expect(textarea().value).toBe(laterReading);
  expect(net.traffic).toEqual(firstTraffic);
  expect(c.rooms).toEqual(rooms);
  expect([...c.kv.store]).toEqual(saved);
  expect(mocks.api.revisions).not.toHaveBeenCalled();
  expect(sentToHost()).toEqual([]);
  expect(mocks.openView).not.toHaveBeenCalled();

  await asha.update("n_a", note("n_a", newestReading, true, 6));
  await vi.waitFor(() => expect(textarea().value).toBe(newestReading));
  expect(reviewDialog()?.textContent).toContain("A newer change arrived.");
  expect(displayedComparison()).toEqual([beforeReading, laterReading]);
  const secondTraffic = { ...net.traffic };
  const latest = must(byText("Compare latest received text"));
  const close = must(byText("Close comparison"));
  if (focus === "unfocused refresh") textarea().focus();
  else latest.focus();
  if (focus === "newer focus") await act(() => { latest.click(); textarea().focus(); });
  else await click(latest);
  expect(document.activeElement).toBe(focus === "focused refresh" ? close : textarea());
  expect(displayedComparison()).toEqual([beforeReading, newestReading]);
  expect(reviewDialog()?.textContent).not.toContain("A newer change arrived.");
  expect(net.traffic).toEqual(secondTraffic);
  expect(mocks.api.revisions).not.toHaveBeenCalled();
  expect(sentToHost()).toEqual([]);
});

it.each(["Close", "Escape", "other focus", "parked", "matching text"] as const)("releases the comparison without losing the reading position on %s", async action => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  // A bare <body> is not a focus target in Chromium; the dialog cleanup must not simulate focusing one here.
  const bodyFocus = vi.spyOn(document.body, "focus").mockImplementation(() => {});
  try {
    const { asha, c } = await openProjectNoteAsReader();
    await asha.update("n_a", note("n_a", laterReading, true, 5));
    await vi.waitFor(() => expect(textarea().value).toBe(laterReading));
    const original = must(byText(compareLabel));
    original.focus();
    await click(original);
    expect(displayedComparison()).toEqual([beforeReading, laterReading]);
    const closer = must(byText("Close comparison"));
    closer.focus();
    if (action === "matching text") {
      await asha.update("n_a", note("n_a", beforeReading, true, 6));
      await vi.waitFor(() => expect(textarea().value).toBe(beforeReading));
    }
    if (action === "other focus") textarea().focus();
    if (action === "parked") focus.mockReturnValue(false);
    const traffic = { ...net.traffic }, saved = [...c.kv.store];
    if (action === "Escape") {
      await act(() => { closer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await tick();
    } else await click(closer);
    expect(reviewDialog()).toBeNull();
    if (action === "matching text") {
      expect(byText(compareLabel)).toBeUndefined();
      expect(document.activeElement).toBe(document.body);
    } else {
      const opener = must(byText(compareLabel));
      expect(opener).not.toBe(original);
      expect(document.activeElement).toBe(action === "other focus" ? textarea() : action === "parked" ? document.body : opener);
    }
    expect(textarea().readOnly).toBe(true);
    expect(net.traffic).toEqual(traffic);
    expect([...c.kv.store]).toEqual(saved);
    expect(mocks.api.revisions).not.toHaveBeenCalled();
    expect(sentToHost()).toEqual([]);
  } finally {
    bodyFocus.mockRestore();
    focus.mockRestore();
  }
});

it.each(["editable at opening", "personal fork", "workspace without a project", "offline at opening"] as const)("does not invent a confirmed reader opening from %s", async condition => {
  const { asha, c } = await openProjectNoteAsReader(condition === "editable at opening" ? "member" : "viewer", condition === "workspace without a project" ? "" : "proj_1", condition === "offline at opening");
  if (condition === "editable at opening") {
    c.setScope(teamScope("viewer"));
    await vi.waitFor(() => expect(textarea().readOnly).toBe(true));
  }
  if (condition === "offline at opening") await act(() => { net.setStatus("live"); });
  if (condition === "personal fork") {
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    await click(host.querySelector(".item"));
    expect(textarea().readOnly).toBe(false);
  }
  await asha.update("n_a", note("n_a", laterReading, true, 5));
  await tick();
  expect(byText(compareLabel)).toBeUndefined();
  expect(reviewDialog()).toBeNull();
  expect(mocks.api.revisions).not.toHaveBeenCalled();
});

it("never reveals earlier text from a still-visible comparison button after the project has changed", async () => {
  const { asha } = await openProjectNoteAsReader();
  await asha.update("n_a", note("n_a", laterReading, false, 5));
  await vi.waitFor(() => expect(textarea().value).toBe(laterReading));
  const held = must(byText(compareLabel));
  const traffic = { ...net.traffic };
  await act(() => {
    mocks.state.context = { ...mocks.state.context, project: "other_project" };
    expect(held.isConnected).toBe(true);
    held.click();
  });
  expect(reviewDialog()).toBeNull();
  expect(net.traffic).toEqual(traffic);
  expect(mocks.api.revisions).not.toHaveBeenCalled();
  expect(sentToHost()).toEqual([]);
});

it.each(["room replacement", "other note", "read loss", "actor change", "project change", "deleted note"] as const)("retires confirmed comparison on %s", async change => {
  const { asha, c } = await openProjectNoteAsReader();
  await asha.update("n_a", note("n_a", laterReading, false, 5));
  await vi.waitFor(() => expect(textarea().value).toBe(laterReading));
  const control = byText(compareLabel);
  await click(control);
  expect(displayedComparison()).toEqual([beforeReading, laterReading]);
  if (change === "room replacement") await act(() => { net.replaceWithSameRows(); });
  else if (change === "other note") await click([...host.querySelectorAll(".item")][1]);
  else if (change === "read loss") {
    const scope = teamScope("viewer");
    await act(() => { c.setScope({ ...scope, capabilities: { ...scope.capabilities, canRead: false } }); });
  } else if (change === "actor change") {
    await act(() => { c.setScope(teamScope("viewer", { id: "usr_else", name: "A different reader" })); });
  } else if (change === "project change") {
    await act(() => {
      mocks.state.context = { ...mocks.state.context, project: "proj_other" };
      c.setScope(teamScope("viewer"));
    });
  } else await asha.remove("n_a");
  await vi.waitFor(() => expect(reviewDialog()).toBeNull());
  const traffic = { ...net.traffic };
  await act(() => { control?.click(); });
  expect(reviewDialog()).toBeNull();
  expect(byText(compareLabel)).toBeUndefined();
  expect(net.traffic.sends).toBe(traffic.sends);
  expect(mocks.api.revisions).not.toHaveBeenCalled();
  if (change === "room replacement" || change === "actor change") {
    await asha.update("n_a", note("n_a", newestReading, false, 6));
    await vi.waitFor(() => expect(textarea().value).toBe(newestReading));
    expect(byText(compareLabel)).toBeUndefined();
  }
});

describe("To-dos in one place (labs)", () => {
  beforeEach(async () => { (await import("@mini/sdk")).mini.settings.labsTodos = true; });
  afterEach(async () => { delete (await import("@mini/sdk")).mini.settings.labsTodos; });
  const todo = (words: string) => [...host.querySelectorAll<HTMLElement>(".todo-row")].find((r) => r.textContent?.includes(words));

  it("lists the team's to-dos and ticks one in the shared note, on top of a teammate's newest text", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Plan\n- [ ] Book the room\n- [ ] Tell Ravi"));
    await mount(teamScope("member"));
    await click(host.querySelector(".todo-way button"));
    expect(todo("Book the room")).toBeTruthy();
    await asha.update("n_a", note("n_a", "Plan\nfor May\n- [ ] Tell Ravi\n- [ ] Book the room", false, 2));
    await tick();
    await click(todo("Book the room")?.querySelector("input"));
    expect(asha.get("n_a")?.value.text).toBe("Plan\nfor May\n- [ ] Tell Ravi\n- [x] Book the room");
    await click(todo("Book the room")?.querySelector(".todo-undo"));
    expect(asha.get("n_a")?.value.text).toBe("Plan\nfor May\n- [ ] Tell Ravi\n- [ ] Book the room");
    expect(mocks.api.update).not.toHaveBeenCalled();
  });

  it("a viewer reads them and opens the note, and cannot tick", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Plan\n- [ ] Book the room"));
    await mount(teamScope("viewer"));
    await click(host.querySelector(".todo-way button"));
    const box = must(todo("Book the room")?.querySelector<HTMLInputElement>("input"));
    expect(box.disabled).toBe(true);
    await click(todo("Book the room")?.querySelector(".todo-open"));
    await showWords(host);
    expect(textarea().value).toBe("Plan\n- [ ] Book the room");
    expect(asha.get("n_a")?.value.text).toBe("Plan\n- [ ] Book the room");
  });
});

describe("Notes for a view-only role", () => {
  for (const role of ["viewer", "guest"] as const) {
    it(`${role}: shows the note, marks the editor read-only and sends nothing`, async () => {
      const asha = await teammate();
      await asha.batch([{ op: "set", id: "n_a", value: note("n_a", "Beta", false, 2) }, { op: "set", id: "n_b", value: note("n_b", "Alpha", false, 1) }]);
      const sent = net.log.length;
      mocks.state.context = { ...mocks.state.context, org: "org_1" };
      const c = await mount(teamScope(role));
      expect(host.querySelector(".collab-pill")?.textContent).toContain("View only");
      expect(host.querySelector('[role="note"]')?.textContent).toContain("View only. You can still arrange your own view.");
      expect(must(byLabel("New note")).disabled).toBe(true);

      await click(host.querySelector(".item"));
      // It opens laid out, for reading; its own words are one press away, and the next note opens the way they picked.
      expect(host.querySelector(".editor textarea")).toBeNull();
      expect(host.querySelector(".panes")?.textContent).toContain("Beta");
      await showWords(host);
      expect(textarea().getAttribute("aria-readonly")).toBe("true");
      expect(textarea().readOnly).toBe(true);
      await click(more());
      // Every row, those behind "More…" too: a reader copies the note and makes flashcards of it, and changes nothing.
      await click(moreRow("More…"));
      expect(moreRow("Copy as Markdown")).toBeTruthy();
      expect(moreRow("Make flashcards")).toBeTruthy();
      // The Portal takes a page from somebody who may only read here, and none from a guest.
      expect(!!moreRow("Publish to your organisation…")).toBe(role === "viewer");
      expect(moreRow("Delete note")).toBeUndefined();
      expect(moreRow("Change kind…")).toBeUndefined();
      await click(more());
      expect(must(byLabel("Pin note")).disabled).toBe(true);
      await type("Beta\nI should not be able to write this");
      expect(net.log.length).toBe(sent);
      expect(asha.get("n_a")?.value.text).toBe("Beta");
      expect(host.querySelector(".foot")?.textContent).not.toContain("Not saved");

      // my own view can still be sorted; it is stored on this device and never sent
      expect(titles()).toEqual(["Beta", "Alpha"]);
      await click(byLabel("Sort my view by title"));
      expect(titles()).toEqual(["Alpha", "Beta"]);
      expect(polite()).toBe("Sorted by title, for you only.");
      expect(net.log.length).toBe(sent);
      expect(asha.arrangement().sort).toBeUndefined();
      expect([...c.kv.store.keys()].some((k) => k.endsWith("/a/sort"))).toBe(true);

      // the note can be dismissed
      await click(byLabel("Dismiss the view-only note"));
      expect(host.querySelector('[role="note"]')).toBeNull();
    });
  }

  it("announces a change of access politely and unlocks the editor", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Plan"));
    const c = await mount(teamScope("viewer"));
    await click(host.querySelector(".item"));
    expect(host.querySelector(".editor textarea")).toBeNull();

    await act(async () => { c.setScope(teamScope("member")); });
    await tick();
    expect(polite()).toBe("Your access changed. You can edit as member.");
    expect(host.querySelector('[role="note"]')).toBeNull();
    expect(textarea().getAttribute("aria-readonly")).toBeNull();
    await type("Plan\nnow I can write");
    expect(asha.get("n_a")?.value.text).toBe("Plan\nnow I can write");

    await act(async () => { c.setScope(teamScope("guest")); });
    await tick();
    expect(polite()).toBe("Your access changed to view only.");
    expect(host.querySelector('[role="note"]')).toBeTruthy();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("");
  });
});

describe("How your notes connect (labs)", () => {
  beforeEach(async () => { (await import("@mini/sdk")).mini.settings.labsConnections = true; });
  afterEach(async () => { delete (await import("@mini/sdk")).mini.settings.labsConnections; });
  const until = async (ok: () => unknown) => { for (let i = 0; i < 60 && !ok(); i++) { await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); await tick(); } expect(ok()).toBeTruthy(); };
  const tidy = async () => {
    await click(host.querySelector(".links-way button"));
    await until(() => host.querySelector(".links-middle"));
    await click([...host.querySelectorAll('[role="tab"]')].find((b) => b.textContent?.startsWith("To tidy")));
    await until(() => host.querySelector(".links-item"));
  };

  it("reads the team's notes and changes a link in the shared note, on top of a teammate's newest text, with Undo", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "n_a", value: note("n_a", "Plan\nSee the [[Budgte]].") }, { op: "set", id: "n_b", value: note("n_b", "Budget") }]);
    await mount(teamScope("member"));
    await tidy();
    await asha.update("n_a", note("n_a", "Plan for May\nSee the [[Budgte]] first.", false, 2));
    await tick();
    await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Change to “Budget”"));
    await until(() => asha.get("n_a")?.value.text === "Plan for May\nSee the [[Budget]] first.");
    await click(host.querySelector(".links-notice .btn"));
    await until(() => asha.get("n_a")?.value.text === "Plan for May\nSee the [[Budgte]] first.");
    expect(mocks.api.update).not.toHaveBeenCalled(); expect(mocks.api.list).not.toHaveBeenCalled();
  });

  /** The card with the note a link of the open note leads to. */
  const look = async (words: string) => {
    await click([...host.querySelectorAll(".item")].find((i) => i.textContent?.includes("Plan")));
    await click([...host.querySelectorAll(".editor button")].find((b) => b.textContent === "Preview"));
    await until(() => host.querySelector(".preview .md-wiki"));
    const link = [...host.querySelectorAll<HTMLElement>(".preview .md-wiki")].find((b) => b.textContent === words);
    if (!link) throw new Error("no link");
    link.getBoundingClientRect = () => ({ left: 100, top: 100, right: 180, bottom: 120, width: 80, height: 20, x: 100, y: 100, toJSON() {} }) as DOMRect;
    await until(() => { link.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); return document.querySelector(".link-peek"); });
    return document.querySelector(".link-peek") as HTMLElement;
  };

  it("a linked note in the card: a member ticks its to-do in the shared note", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "n_a", value: note("n_a", "Plan\nSee the [[Budget]].") }, { op: "set", id: "n_b", value: note("n_b", "Budget\n- [ ] Ask Maya") }]);
    await mount(teamScope("member"));
    const card = await look("Budget");
    await click(card.querySelector("input[type=checkbox]"));
    await until(() => asha.get("n_b")?.value.text === "Budget\n- [x] Ask Maya");
    expect(mocks.api.update).not.toHaveBeenCalled();
  });

  it("a viewer reads a linked note in the card, and can neither tick nor create", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "n_a", value: note("n_a", "Plan\nSee the [[Budget]] and [[Coach]].") }, { op: "set", id: "n_b", value: note("n_b", "Budget\n- [ ] Ask Maya") }]);
    await mount(teamScope("viewer"));
    const card = await look("Budget");
    expect(card.textContent).toContain("Ask Maya"); expect(card.querySelector<HTMLInputElement>("input[type=checkbox]")?.disabled).toBe(true);
    await click(card.querySelector('[aria-label="Close"]'));
    const none = await look("Coach");
    expect(none.textContent).toContain("No note has this title yet."); expect(none.textContent).not.toContain("Create it");
  });

  it("a viewer sees how the notes connect, with no count and no fix", async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "n_a", value: note("n_a", "Plan\nSee the [[Budgte]].") }, { op: "set", id: "n_b", value: note("n_b", "Budget") }]);
    await mount(teamScope("viewer"));
    await tidy();
    expect(host.querySelector(".links-way .rail-count")).toBeNull();
    expect(host.querySelector(".links-item")?.textContent).toContain("Perhaps “Budget” is meant.");
    expect([...host.querySelectorAll(".links-item button")].map((b) => b.className)).toEqual(["links-place"]);
    expect(host.textContent).toContain("View only: these can be tidied by someone who can edit the notes.");
  });
});

describe("A note for today (labs)", () => {
  beforeEach(async () => { (await import("@mini/sdk")).mini.settings.labsToday = true; });
  afterEach(async () => { delete (await import("@mini/sdk")).mini.settings.labsToday; });
  it("is not offered in a team workspace", async () => {
    await mount(teamScope("member"));
    expect(host.querySelector(".list-head")).toBeTruthy();
    expect(host.querySelector(".day-way")).toBeNull();
  });
  it("is offered for this device's own notes", async () => {
    await mount(personalCollabScope("ws_1", { workspace: "Design" }));
    expect(host.querySelector(".day-way")).toBeTruthy();
  });
});

describe("One of my own notes, asked for in a team workspace (a meeting's notes, from Schedule)", () => {
  const ask = async (noteId: string) => { await act(async () => { mocks.on.get("command")?.({ name: "view.params", args: { noteId } }); }); await tick(30); };
  const bar = () => host.querySelector(".own-notes");
  beforeEach(() => {
    mocks.stored.set("note:n_local", note("n_local", "Only mine"));
    mocks.api.update.mockImplementation(async (id: string, p: { text: string }) => ({ ...note(id, p.text, false, 2), title: p.text }));
  });
  afterEach(() => { mocks.stored.clear(); mocks.api.update.mockReset(); });

  it("opens it among my own notes, says only I see them, and goes back to the team's", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Shared plan"));
    await mount(teamScope("member"));
    await click(host.querySelector(".item"));
    await ask("n_local");
    expect(textarea().value).toBe("Only mine");
    expect(titles()).toEqual(["Only mine"]);
    expect(bar()?.textContent).toContain("Your own notes, on this device. Only you see them.");
    expect(byText("Project brief")).toBeUndefined();
    expect(asha.presence().flatMap((p) => p.selection ?? [])).toEqual([]);
    await type("Only mine, with more");
    await vi.waitFor(() => expect(mocks.api.update).toHaveBeenCalledWith("n_local", { text: "Only mine, with more" }, "ws_1", expect.any(Number)));
    expect(asha.entries().map((e) => e.id)).toEqual(["n_a"]);
    await click(byText("Back to the team's notes"));
    expect(bar()).toBeNull();
    expect(titles()).toEqual(["Shared plan"]);
    expect(byText("Project brief")).toBeTruthy();
  });
  it("a viewer may write in it, and a team's note asked for next shows the team's again", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Shared plan"));
    await mount(teamScope("viewer"));
    await ask("n_local");
    expect(textarea().readOnly).toBe(false);
    await ask("n_a");
    expect(bar()).toBeNull();
    expect(host.textContent).toContain("Shared plan");
    expect(byText("Back to the team's notes")).toBeUndefined();
  });
  const start = async (args: object) => { await act(async () => { mocks.on.get("command")?.({ name: "view.params", args }); }); await tick(60); };
  it("a viewer who asks for a new note writes one of their own, and nothing reaches the team", async () => {
    mocks.api.create.mockImplementation(async (text: string) => ({ id: "n_new", note: note("n_new", text) }));
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Shared plan"));
    await mount(teamScope("viewer"));
    await start({ startWith: "note" });
    expect(bar()?.textContent).toContain("Only you see them.");
    expect(textarea().readOnly).toBe(false);
    await type("A thought of mine");
    await vi.waitFor(() => expect(mocks.api.create).toHaveBeenCalled());
    expect(asha.entries().map((e) => e.id)).toEqual(["n_a"]);
    await click(byText("Back to the team's notes"));
    expect(titles()).toEqual(["Shared plan"]);
    mocks.api.create.mockReset();
  });
  it("the named note beside a page is a viewer's own as well, and the view-only line offers one", async () => {
    await mount(teamScope("viewer"));
    await start({ startWith: "note", title: "Notes from the web" });
    expect(textarea().value).toBe("Notes from the web\n\n");
    await click(byText("Back to the team's notes"));
    await click(byText("Note of my own"));
    await tick(60);
    expect(bar()).toBeTruthy();
    expect(textarea().value).toBe("");
  });
  it("a member's new note stays among the team's", async () => {
    await mount(teamScope("member"));
    await start({ startWith: "note" });
    expect(bar()).toBeNull();
    expect(textarea().readOnly).toBe(false);
  });
  it("leaves the team's notes in sight for a note that is nowhere, or in Trash", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Shared plan"));
    mocks.stored.set("note:n_old", { ...note("n_old", "Old"), trashedAt: 5 });
    await mount(teamScope("member"));
    for (const id of ["n_gone", "n_old"]) {
      await ask(id);
      expect(bar()).toBeNull();
      expect(titles()).toEqual(["Shared plan"]);
      expect(host.textContent).toContain("That note no longer exists.");
    }
  });
});

describe("Personal isolation", () => {
  it("reviews a personal note against the team brief and only sends the confirmed text once", async () => {
    const expected = teamScope("member");
    const c = await mount(expected);
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    const personal = personalCollabScope("ws_1", { workspace: "Design" });
    await act(async () => { c.setScope(personal); });
    await tick();
    await click(byLabel("New note"));
    await type("# Private first brief\nKeep this draft.");
    await vi.waitFor(() => expect(titles()).toContain("Private first brief"));
    const sent = net.log.length;
    await click(more());
    await click(byText("More…"));
    await click(byText("Share as project brief…"));
    await vi.waitFor(() => expect(byText("Keep it personal")).toBeTruthy());
    expect(c.collab.scope().kind).toBe("personal");
    expect(sentToHost()).toEqual([]);
    await click(byText("Keep it personal"));
    expect(sentToHost()).toEqual([]);
    await click(byText("Back to notes"));
    await click(more());
    await click(byText("More…"));
    await click(byText("Share as project brief…"));
    await vi.waitFor(() => expect(byText("Share with Design")).toBeTruthy());
    let sections: Section[] = [];
    mocks.request.mockImplementation(async (method, _path, body) => {
      if (method === "POST") {
        sections = (body as { sections: Section[] }).sections;
        return {};
      }
      return { v: 1, room: BRIEF_ROOM, entries: Object.fromEntries(sections.map((value, i) => [value.id, { value, seq: i + 1, by: expected.self?.id ?? "" }])) };
    });
    await click(byText("Share with Design"));
    await vi.waitFor(() => expect(sentToHost()).toHaveLength(2));
    expect(sentToHost()[0]).toEqual(["POST", "/api/v1/collab/workspace/ws_1/notes.brief/notes-brief-initialize-v1?account=acc_1&org=org_1", { sections }]);
    expect(sentToHost()[1]?.[0]).toBe("GET");
    expect(sections).toEqual([{ id: expect.any(String), heading: "Private first brief", body: "Keep this draft." }]);
    expect(net.log).toHaveLength(sent);
    expect(c.collab.scope().kind).toBe("personal");
    await click(byText("Back to notes"));
    expect(textarea().value).toBe("# Private first brief\nKeep this draft.");
  });


  it("my personal copy starts from the team's notes and stays apart from them", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Team plan"));
    const c = await mount(teamScope("member"));

    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    expect(c.collab.setMode).toHaveBeenCalledWith("personal");
    expect(host.querySelector(".collab-pill")?.textContent).toContain("My copy");
    expect(polite()).toBe("My personal copy of Design. Only you can see changes here.");
    expect(titles()).toEqual(["Team plan"]);
    // the shell answers with a personal scope for the same workspace: the copy stays open
    await act(async () => { c.setScope(personalCollabScope("ws_1", { workspace: "Design" })); });
    await tick();
    expect(titles()).toEqual(["Team plan"]);

    // my changes stay on this device
    const sent = net.log.length;
    await click(host.querySelector(".item"));
    await type("Team plan\nmy private edit");
    await click(byLabel("New note"));
    await type("Private idea");
    expect(net.log.length).toBe(sent);
    expect(asha.entries().map((e) => e.value.text)).toEqual(["Team plan"]);

    // and the team's changes do not reach the copy
    await asha.update("n_c", note("n_c", "Team only", false, 9));
    await tick();
    expect(titles().sort()).toEqual(["Private idea", "Team plan"]);

    // back to the team: its notes, untouched by the copy
    await act(async () => { c.setScope(teamScope("member")); });
    await click(host.querySelector(".collab-pill"));
    await click(byText("Back to team"));
    expect(c.collab.setMode).toHaveBeenLastCalledWith("team");
    expect(titles().sort()).toEqual(["Team only", "Team plan"]);
    expect(polite()).toBe("Team workspace: Design. You can edit as member.");

    // the copy is kept: switching again shows my edits, not a fresh copy
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    expect(titles().sort()).toEqual(["Private idea", "Team plan"]);
  });

  it("asks before a new personal copy takes the place of one with changes, and leaves it when the answer is no", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Team plan"));
    await mount(teamScope("member"));
    const pill = async (words: string) => { await click(host.querySelector(".collab-pill")); await click(byText(words)); };
    const ask = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
    await pill("Start a new personal copy"); await tick();
    await pill("Back to team");
    // Nothing of mine in it: a new copy asks nothing.
    await pill("Start a new personal copy"); await tick();
    expect(ask()).not.toContain("Replace your personal copy?");
    await click(host.querySelector(".item"));
    await type("Private idea");
    await pill("Back to team");
    await pill("Start a new personal copy"); await tick();
    expect(ask()).toContain("You changed a note in it.");
    expect(titles()).toEqual(["Team plan"]);
    await click(byText("Open my copy")); await tick();
    expect(titles()).toEqual(["Private idea"]);
    await pill("Back to team");
    await pill("Start a new personal copy"); await tick();
    await click(byText("Replace it")); await tick();
    expect(titles()).toEqual(["Team plan"]);
    expect(host.querySelector(".collab-pill")?.textContent).toContain("My copy");
  });

  it("keeps a personal copy for each project of a workspace", async () => {
    mocks.state.context = { workspace: "ws_1", account: "acc_1", project: "Garden" };
    const c = await mount(teamScope("member")), names: string[] = [], room = c.collab.room;
    c.collab.room = ((name: string, o?: CollabRoomOptions<Note>) => { names.push(name); return room(name, o); }) as MiniCollab["room"];
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy")); await tick();
    const own = copyRoom({ kind: "project", projectId: "Garden" });
    // Its own, then the one name that all copies of a workspace once had.
    expect(names).toEqual([own, "notes.personal"]);
    expect(own).toMatch(/^notes\.personal\.[a-z0-9]+$/);
    expect(copyRoom({ kind: "project", projectId: "Kitchen" })).not.toBe(own);
    expect(copyRoom({ kind: "workspace" })).toBe("notes.personal");
  });

  it("a viewer can write in their personal copy", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Team plan"));
    await mount(teamScope("viewer"));
    const sent = net.log.length;
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    expect(host.querySelector('[role="note"]')).toBeNull();
    await click(host.querySelector(".item"));
    expect(textarea().getAttribute("aria-readonly")).toBeNull();
    await type("Team plan\nmy notes on it");
    expect(titles()).toEqual(["Team plan"]);
    expect(host.querySelector(".foot")?.textContent).toContain("Saved");
    expect(net.log.length).toBe(sent);
  });

  it("a personal workspace keeps its notes in local storage and opens no room", async () => {
    mocks.state.context = { workspace: "local:ws_1", account: undefined };
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Team plan"));
    const c = await mount(personalCollabScope("local:ws_1", { workspace: "My space" }));
    expect(c.rooms).toEqual([]);
    expect(mocks.api.list).toHaveBeenCalled();
    expect(titles()).toEqual(["Only mine"]);
    // Alone, the bar that would only say "Personal" is not drawn.
    expect(host.querySelector(".collab-pill")).toBeNull();
    expect(host.querySelector(".presence-stack")).toBeNull();
    expect(host.querySelector('[role="note"]')).toBeNull();
    await asha.update("n_b", note("n_b", "More team", false, 5));
    await tick();
    expect(titles()).toEqual(["Only mine"]);
  });

  it("moving from a team workspace to a personal one closes the room and announces it", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Team plan"));
    const c = await mount(teamScope("member"));
    expect(titles()).toEqual(["Team plan"]);
    mocks.state.context = { workspace: "local:ws_2", account: undefined };
    await act(async () => { c.setScope(personalCollabScope("local:ws_2", { workspace: "My space" })); });
    await tick(30);
    expect(titles()).toEqual(["Only mine"]);
    expect(polite()).toBe("Personal space. Only you can see changes here.");
  });
});

it("closes a project brief and its open editor when Notes changes project", async () => {
  const initial = teamScope("member");
  const c = await mount(initial);
  const seeded = await c.collab.room<Section, BriefArrangement>(BRIEF_ROOM, { validate: validSection });
  await seeded.update("sec_first_project", { id:"sec_first_project", heading:"Original project plan", body:"Only this first project." });
  seeded.close();
  await click(byText("Project brief"));
  await vi.waitFor(() => expect(byLabel("Edit Original project plan")).toBeTruthy());
  await click(byLabel("Edit Original project plan"));
  const draft = "Private unsent text from the original project.";
  const area = must(host.querySelector<HTMLTextAreaElement>(".brief-editor textarea"));
  await act(() => { area.value = draft; area.dispatchEvent(new Event("input", { bubbles:true })); });
  const ids = { account: initial.account, orgId: must(initial.orgId), workspaceId: must(initial.workspaceId), projectId: "other-project" };
  const changed = { ...initial, ...ids, kind:"project" as const, key: collabScopeKey("project", ids), label:{ workspace: "Design", project:"Other project" } };
  await act(() => { c.setScope(changed); });
  await tick();
  expect(host.querySelector('[aria-label="Project brief"]')).toBeNull();
  expect(host.textContent).not.toContain("Only this first project.");
  expect(host.querySelector("textarea")?.value).not.toBe(draft);
  expect(net.log.some(op => JSON.stringify(op).includes(draft))).toBe(false);
  await click(byText("Project brief"));
  await vi.waitFor(() => expect(host.querySelector(".brief h2")).not.toBeNull());
  expect(host.querySelector(".brief-editor textarea")).toBeNull();
  await act(() => { c.setScope(initial); });
  await vi.waitFor(() => expect(host.querySelector(".brief")).toBeNull());
  await click(byText("Project brief"));
  await vi.waitFor(() => expect(host.querySelector<HTMLTextAreaElement>(".brief-editor textarea")?.value).toBe(draft));
  expect(net.log.some(op => JSON.stringify(op).includes(draft))).toBe(false);
  await click(byText("Cancel"));
  await click(byText("Back to notes"));
  await click(byText("Project brief"));
  await vi.waitFor(() => expect(byLabel("Edit Original project plan")).toBeTruthy());
  expect(host.querySelector(".brief-editor textarea")).toBeNull();
});

it("does not reopen an earlier team's personal copy after changing workspace", async () => {
  const asha = await teammate();
  await asha.update("n_a", note("n_a", "Earlier team fixture"));
  const c = await mount(teamScope("member"));
  const source = await c.collab.room<Note, NotesArrangement>("notes");
  opened.push(source);
  const copy = await source.fork("notes.personal");
  opened.push(copy);
  const originalRoom = c.collab.room;
  let finish = () => {};
  const pending = new Promise<NotesRoom>(resolve => { finish = () => resolve(copy); });
  const select = vi.fn((name: string, options?: CollabRoomOptions<Note>) => name === "notes.personal" ? pending : originalRoom(name, options));
  c.collab.room = select as MiniCollab["room"];
  try {
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    expect(select.mock.calls.some(([name]) => name === "notes.personal")).toBe(true);
    await act(() => {
      mocks.state.context = { workspace: "ws_2", account: undefined };
      c.setScope(personalCollabScope("ws_2", { workspace: "Next workspace" }));
    });
    await vi.waitFor(() => expect(titles()).toEqual(["Only mine"]));
    await act(async () => { finish(); await pending; });
    await tick();
    expect(titles()).toEqual(["Only mine"]);
    expect(c.collab.setMode).not.toHaveBeenCalledWith("personal");
    expect(copy.status).toBe("closed");
  } finally { finish(); }
});

it("keeps a late personal Trash restore out of the active team list", async () => {
  const asha = await teammate();
  await asha.update("n_team", note("n_team", "Team plan"));
  const restored = { ...note("n_deleted", "Private deleted note"), title: "Private deleted note" };
  mocks.api.trash.mockResolvedValue([{ ...restored, trashedAt: 17 }]);
  let finish: (note: Note) => void = () => { throw new Error("Restore did not start"); };
  mocks.api.restore.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const c = await mount(personalCollabScope("ws_1", { workspace: "Design" }));
  await click(host.querySelector(".trash-open"));
  await click(host.querySelector(".item"));
  await click(byText("Restore"));
  expect(mocks.api.restore).toHaveBeenCalledWith("n_deleted", "ws_1");
  await act(() => c.setScope(teamScope("member")));
  await vi.waitFor(() => expect(titles()).toEqual(["Team plan"]));
  await act(async () => { finish(restored); });
  expect(titles()).toEqual(["Team plan"]);
  expect(host.textContent).not.toContain("Private deleted note");
  expect(asha.get("n_deleted")).toBeUndefined();
});

it("does not put a privately unpinned sidebar note in the active team list", async () => {
  const asha = await teammate();
  await asha.update("n_team", note("n_team", "Team plan"));
  const c = await mount(personalCollabScope("ws_1", { workspace: "Design" }));
  const sidebarAction = mocks.sidebar.get("action");
  if (!sidebarAction) throw new Error("Missing sidebar actions");
  let finish: (value: Note) => void = () => { throw new Error("Unpin did not start"); };
  mocks.api.update.mockImplementationOnce(() => new Promise<Note>(resolve => { finish = resolve; }));
  const unpin = sidebarAction({ id: "n_local", action: "unpin" });
  expect(mocks.api.update).toHaveBeenCalledWith("n_local", { pinned: false }, "ws_1");
  await act(() => c.setScope(teamScope("member")));
  await vi.waitFor(() => expect(titles()).toEqual(["Team plan"]));
  await act(async () => {
    const unpinned = { ...note("n_local", "Only mine"), title: "Only mine" };
    finish(unpinned);
    expect(await unpin).toEqual({ done: false });
  });
  expect(titles()).toEqual(["Team plan"]);
  expect(asha.get("n_local")).toBeUndefined();
});

it("does not return to team from an old personal copy after the active workspace changes", async () => {
  let release = (_ok: boolean) => {};
  const held = new Promise<boolean>(resolve => { release = resolve; });
  const flush = vi.fn().mockReturnValueOnce(held).mockResolvedValue(true);
  const setMode = vi.fn();
  mocks.state.collab = { setMode };
  const oldClose = vi.fn(), nextClose = vi.fn();
  const old = { close: oldClose } as unknown as NotesRoom;
  const next = { close: nextClose } as unknown as NotesRoom;
  const currentTeam = { status: "live" } as NotesRoom;
  const scope = teamScope("member");
  const refs: CollabRefs = {
    roomRef: { current: old }, teamRoom: { current: { status: "live" } as NotesRoom },
    scopeRef: { current: scope }, copyRef: { current: true }, connectGen: { current: 0 }, lastBy: { current: undefined },
  };
  const workspace = { current: "ws_1" };
  const resetView = vi.fn(), use = vi.fn(), connect = vi.fn(async () => {}), load = vi.fn(async () => {});
  const announce = vi.fn(), setPersonalCopy = vi.fn(), setError = vi.fn();
  function Probe() {
    const { backToTeam } = useCopyActions(refs, { workspace, flush, resetView, use, connect, load, announce,
      setPersonalCopy, setError, sortBy: () => "recent" });
    return <button type="button" onClick={() => void backToTeam()}>Back to team fixture</button>;
  }
  await act(() => render(<Probe />, host));
  await click(byText("Back to team fixture"));
  expect(flush).toHaveBeenCalledTimes(1);
  await act(async () => {
    mocks.state.context = { account: "acc_2", workspace: "ws_2" };
    workspace.current = "ws_2";
    refs.connectGen.current++;
    refs.roomRef.current = next;
    refs.teamRoom.current = currentTeam;
    refs.scopeRef.current = { ...scope, key: "ws_2", workspaceId: "ws_2", account: "acc_2" };
    release(true); await held;
  });
  expect(nextClose).not.toHaveBeenCalled();
  expect(oldClose).not.toHaveBeenCalled();
  expect(resetView).not.toHaveBeenCalled();
  expect(setMode).not.toHaveBeenCalled();
  expect(use).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
  expect(refs.copyRef.current).toBe(true);
  await click(byText("Back to team fixture"));
  expect(nextClose).toHaveBeenCalledTimes(1);
  expect(setMode).toHaveBeenCalledExactlyOnceWith("team");
  expect(use).toHaveBeenCalledExactlyOnceWith(currentTeam);
  expect(load).toHaveBeenCalledTimes(1);
});

it("does not mistake an offline shared Notes cache for an empty library", async () => {
  await mount(teamScope("viewer"));
  await vi.waitFor(() => expect(host.querySelector(".list")?.textContent).toContain("No notes yet"));
  await act(() => net.setStatus("offline"));
  expect(host.querySelector(".list")?.textContent).toContain("No cached notes to show");
  expect(host.textContent).not.toContain("No notes here yet");
  expect(host.querySelector(".list")?.textContent).not.toContain("No notes yet");
  expect(net.log).toHaveLength(0);
  await act(() => net.setStatus("live"));
  expect(host.querySelector(".list")?.textContent).toContain("No notes yet");
  const asha = await teammate();
  await asha.update("n_shared", note("n_shared", "A teammate's first note"));
  await vi.waitFor(() => expect(titles()).toEqual(["A teammate's first note"]));
});

describe("Add to a task… from a team note", () => {
  const ADD = "Add to a task…";
  const sent = () => mocks.openView.mock.calls.filter(([o]) => o.app === "dev.mini.teamboard").map(([o]) => o.params);
  const open = async (role: CollabRole = "member") => {
    mocks.request.mockImplementation(async (_m, path) => (path === "/api/v1/apps?context=current" ? [{ id: "dev.mini.teamboard", enabled: true }] : undefined));
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "# Launch plan\nNot for the board"));
    const c = await mount(teamScope(role));
    await click(host.querySelector(".item"));
    return { asha, c };
  };

  it("sends the note's title and the way back, and writes nothing", async () => {
    await open();
    const writes = net.log.length;
    await click(more());
    await click(moreRow(ADD));
    expect(sent()).toEqual([{ addWork: { v: 1, id: expect.stringMatching(/^[a-z0-9]{16}$/), at: expect.any(Number), from: "notes", title: "Launch plan", back: { noteId: "n_a" } } }]);
    expect(net.log).toHaveLength(writes);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("saves what was typed first, so the task gets the title teammates see", async () => {
    const { asha } = await open();
    await act(async () => { const ta = textarea(); ta.value = "# Launch plan, spring\nBody"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(more());
    await click(moreRow(ADD));
    expect(asha.get("n_a")?.value.text).toBe("# Launch plan, spring\nBody");
    expect(sent()).toEqual([{ addWork: expect.objectContaining({ title: "Launch plan, spring" }) }]);
  });

  it("sends nothing when the save is refused, and says why", async () => {
    await open();
    await act(async () => { const ta = textarea(); ta.value = "Changed"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    net.refuseNextWrite();
    await click(more());
    await click(moreRow(ADD));
    expect(sent()).toEqual([]);
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("This note is not saved yet, so it was not added to a task. Save it, then try again.");
  });

  it("a viewer is not offered it, since Board would refuse the link", async () => {
    await open("viewer");
    await click(more());
    expect(moreRow("Copy with formatting")).toBeTruthy();
    expect(moreRow(ADD)).toBeUndefined();
  });

  it("is not offered in my personal copy, nor for a new note: nobody else could open those", async () => {
    await open();
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    await click(host.querySelector(".item"));
    await click(more());
    expect(moreRow("Copy with formatting")).toBeTruthy();
    expect(moreRow(ADD)).toBeUndefined();
    await click(moreRow("Copy with formatting"));
    await click(host.querySelector(".collab-pill"));
    await click(byText("Back to team"));
    await click(byLabel("New note"));
    await click(more());
    expect(moreRow("Export all notes")).toBeTruthy();
    expect(moreRow(ADD)).toBeUndefined();
  });

  it("a task's link to a team note my personal copy does not have says where the note is", async () => {
    const { asha } = await open();
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    await asha.update("n_new", note("n_new", "Written later"));
    await act(async () => { mocks.on.get("command")?.({ name: "view.params", args: { noteId: "n_new" } }); });
    await tick();
    expect(host.textContent).toContain("That note is in your team’s notes, not in your personal copy. Choose Back to team, then open it again.");
    await act(async () => { mocks.on.get("command")?.({ name: "view.params", args: { noteId: "n_gone" } }); });
    await tick();
    expect(host.textContent).toContain("That note no longer exists.");
  });

  it("says that Board is not installed", async () => {
    await open();
    mocks.request.mockImplementation(async () => []);
    await click(more());
    await click(moreRow(ADD));
    expect(sent()).toEqual([]);
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("Board is not installed here. Install it from the Library, then try again.");
  });
});

describe("the open note as one of the team's shared items", () => {
  beforeEach(() => { mocks.shared.shown.length = 0; mocks.shared.waiting = undefined; mocks.stored.clear(); });
  const named = () => mocks.shared.shown.at(-1);
  const send = async (key: string) => { await act(async () => { must(mocks.shared.open)(key); }); await tick(); };
  const errors = () => host.textContent ?? "";
  const openRow = (title: string) => click([...host.querySelectorAll(".item")].find((row) => row.querySelector(".title")?.textContent === title));

  it("names the team note that is open, follows its new title, and names none once it is closed or deleted", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    await mount(teamScope("member"));
    expect(named()).toBeNull();
    await openRow("Launch plan");
    expect(named()).toEqual({ key: "n_a", title: "Launch plan" });
    await asha.update("n_a", note("n_a", "Launch plan, June", false, 2));
    await vi.waitFor(() => expect(named()).toEqual({ key: "n_a", title: "Launch plan, June" }));
    await asha.remove("n_a");
    await vi.waitFor(() => expect(named()).toBeNull());
  });

  it("names a note for a person who can only view, too", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    await mount(teamScope("viewer"));
    await openRow("Launch plan");
    expect(named()).toEqual({ key: "n_a", title: "Launch plan" });
  });

  it("never names a note on this device", async () => {
    await mount(personalCollabScope("ws_1", { workspace: "Home" }));
    await openRow("Only mine");
    expect(textarea().value).toBe("Only mine");
    expect(mocks.shared.shown.every((item) => item === null)).toBe(true);
  });

  it("names a new note only once the team has it", async () => {
    await mount(teamScope("member"));
    const send = net.holdNext();
    await click(byLabel("New note"));
    await act(async () => { const ta = textarea(); ta.value = "Fresh idea"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })); });
    await send.started;
    await tick();
    expect(named()).toBeNull();
    send.release();
    await vi.waitFor(() => expect(named()).toMatchObject({ title: "Fresh idea" }));
  });

  it("names nothing in my personal copy, and a teammate's key goes back to the team's notes", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    await mount(teamScope("member"));
    await openRow("Launch plan");
    await click(host.querySelector(".collab-pill"));
    await click(byText("Switch to my personal copy"));
    await openRow("Launch plan");
    expect(named()).toBeNull();
    await type("Launch plan, my way");
    await send("n_a");
    expect(textarea().value).toBe("Launch plan");
    expect(named()).toEqual({ key: "n_a", title: "Launch plan" });
    expect(asha.get("n_a")?.value.text).toBe("Launch plan");
  });

  it("opens a teammate's key, also when Notes was opened for it", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    await asha.update("n_b", note("n_b", "Budget"));
    mocks.shared.waiting = "n_b";
    await mount(teamScope("member"));
    await vi.waitFor(() => expect(textarea().value).toBe("Budget"));
    await send("n_a");
    expect(textarea().value).toBe("Launch plan");
    expect(named()).toEqual({ key: "n_a", title: "Launch plan" });
  });

  it("saves what is typed before it opens another note", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    await asha.update("n_b", note("n_b", "Budget"));
    await mount(teamScope("member"));
    await openRow("Budget");
    await act(async () => { const ta = textarea(); ta.value = "Budget, final"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await send("n_a");
    expect(textarea().value).toBe("Launch plan");
    expect(asha.get("n_b")?.value.text).toBe("Budget, final");
  });

  it("says so when the note is gone, and never opens a note of the person's own by a teammate's key", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    mocks.stored.set("note:n_own", note("n_own", "Only mine"));
    await mount(teamScope("member"));
    await openRow("Launch plan");
    for (const key of ["n_gone", "n_own"]) {
      await send(key);
      expect(errors()).toContain("That note is no longer in the team's notes.");
      expect(textarea().value).toBe("Launch plan");
    }
  });

  it("switches back to the team when Notes was left on the personal copy", async () => {
    const asha = await teammate();
    await asha.update("n_a", note("n_a", "Launch plan"));
    const team = teamScope("member");
    const c = fakeCollab(team, net);
    c.setScope(personalCollabScope("ws_1", { workspace: "Design" }));
    vi.mocked(c.collab.setMode).mockImplementation(() => { setTimeout(() => c.setScope(team), 5); });
    mocks.state.collab = c.collab;
    mocks.shared.waiting = "n_a";
    await act(async () => { render(<App />, host); });
    await vi.waitFor(() => expect(textarea().value).toBe("Launch plan"));
    expect(c.collab.setMode).toHaveBeenCalledTimes(1);
    expect(errors()).not.toContain("That note is in a team's notes.");
  });

  it("says where the note is when no team's notes are on screen", async () => {
    await mount(personalCollabScope("ws_1", { workspace: "Home" }));
    await send("n_local");
    expect(errors()).toContain("That note is in a team's notes.");
    expect(host.querySelector('textarea[aria-label="Note text"]')).toBeNull();
  });
});

describe("Lists you keep (labs)", () => {
  beforeEach(async () => { (await import("@mini/sdk")).mini.settings.labsKeptLists = true; for (const k of [...mocks.stored.keys()]) if (k.includes("keptLists")) mocks.stored.delete(k); });
  afterEach(async () => { delete (await import("@mini/sdk")).mini.settings.labsKeptLists; });
  const press = async (words: string) => { const b = [...host.querySelectorAll("button")].find((x) => x.textContent === words); expect(b, words).toBeTruthy(); await click(b); };
  for (const role of ["member", "viewer"] as const) it(`a ${role} keeps a list of the room for themselves: it is not in the room`, async () => {
    const asha = await teammate();
    await asha.batch([{ op: "set", id: "n_a", value: note("n_a", "Plan\n#work") }, { op: "set", id: "n_b", value: note("n_b", "Budget\n#works") }]);
    await mount(teamScope(role));
    const chip = [...host.querySelectorAll(".tags button")].find((b) => b.textContent?.startsWith("#work1"));
    await click(chip); await press("Keep this list");
    await act(async () => { host.querySelector(".kept-name")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await tick();
    expect(host.querySelector(".kept-line h2, .picker-name")?.textContent).toBe("#work");
    const keys = [...mocks.stored.keys()].filter((k) => k.includes("keptLists"));
    expect(keys).toHaveLength(1); expect(keys[0]).not.toMatch(/keptLists$/);
    expect(asha.entries().map((e) => e.id).sort()).toEqual(["n_a", "n_b"]);
    expect(host.querySelector<HTMLButtonElement>('.list-head [aria-label^="New note"]')?.getAttribute("aria-label")).toBe(role === "member" ? "New note tagged #work" : "New note");
  });
});
