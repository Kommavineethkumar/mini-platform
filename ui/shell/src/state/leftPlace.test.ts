// Taken out of a team while Mini is open: the person is told in a sentence, and gets back what they had typed there and not sent.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextsTree } from "@mini/types";
import { goneLine, goneQuestion, placeGone } from "./leftPlace";

const HOME = { id: "local:ws_1", name: "Personal" }, TEAM = { account: "acc", org: "org", workspace: "acc/ws", project: "prj" };
const tree = (active: object, projects: string[] | null = ["prj"], accounts = true): ContextsTree => ({
  active, local: [HOME], accounts: accounts ? [{ id: "acc", user: { id: "u", name: "Ben", email: "" }, orgs: [{ id: "org", name: "Acme", role: "member",
    workspaces: projects ? [{ id: "acc/ws", name: "Studio", role: "member", projects: projects.map((id) => ({ id, name: "Launch", role: "member" })) }] : [] }] }] : [],
}) as never;
const away = { workspace: HOME.id };

describe("which place is gone", () => {
  it("names the workspace, or the project, that somebody was taken out of", () => {
    expect(placeGone(tree(TEAM), TEAM, tree(away, null))).toBe("Studio");
    expect(placeGone(tree(TEAM), TEAM, tree({ ...TEAM, project: undefined }, []))).toBe("Launch");
  });
  it("is none for a switch, for signing out, and for a workspace of one's own", () => {
    expect(placeGone(tree(TEAM), TEAM, tree(away))).toBeNull();
    expect(placeGone(tree(TEAM), TEAM, tree(away, null, false))).toBeNull();
    expect(placeGone(tree(away), away, tree(TEAM))).toBeNull();
  });
  it("reads a team whose Portal gave no list of projects", () => {
    const bare = tree(TEAM);
    for (const w of bare.accounts[0]!.orgs[0]!.workspaces) delete (w as { projects?: unknown }).projects;
    expect(placeGone(bare, TEAM, tree(away))).toBeNull();
    expect(placeGone(bare, TEAM, tree(away, null))).toBe("Studio");
  });
});

it("shows the start of long words and copies all of them", async () => {
  const writeText = vi.fn(async () => {}), said: boolean[] = [], words = `First line\n${"x".repeat(900)}`;
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const q = goneQuestion("Studio", words, (ok) => said.push(ok));
  expect(q.title).toBe("You are no longer in Studio");
  expect(q.list[0]).toBe("First line");
  expect(q.list.join("").length).toBeLessThan(420);
  await q.run();
  expect(writeText).toHaveBeenCalledWith(words);
  expect(said).toEqual([true]);
  vi.unstubAllGlobals();
});

describe("in the window", () => {
  let answers: Record<string, unknown> = {}, hear: ((e: unknown) => void) | undefined;
  const stub = () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.stubGlobal("location", { search: "", origin: "http://127.0.0.1:7410" });
    vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, matchMedia: undefined, addEventListener() {}, location: { search: "" } });
    vi.stubGlobal("document", { documentElement: { classList: { toggle() {} }, style: {}, dataset: {} }, addEventListener() {}, visibilityState: "visible" });
    vi.stubGlobal("fetch", async (url: string) => ({ ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify(answers[String(url).replace(/^https?:\/\/[^/]+/, "").split("?")[0] ?? ""] ?? []) }));
  };
  // Reading the store takes seconds on a busy computer the first time.
  beforeAll(async () => {
    stub();
    vi.resetModules(); // the bridge listens for the apps' answers when it is first read
    vi.stubGlobal("window", { innerWidth: 1400, innerHeight: 900, location: { search: "" }, addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === "message") hear = fn; } });
    await import("./store");
  }, 60_000);
  beforeEach(stub);
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Ben is in Studio with Board open, where `typed` waits in a box, and is taken out of it. */
  async function takenOut(typed: string) {
    const s = await import("./store"), { registerFrame } = await import("../frame/bridge");
    s.toasts.value = []; s.confirmDlg.value = null;
    s.contexts.value = tree(TEAM);
    const asked: { name?: string; there?: string | undefined }[] = [];
    const win = { postMessage: (m: { type: string; name?: string; id?: string }) => {
      if (m.type !== "command") return;
      asked.push({ name: m.name, there: s.activeContext.peek()?.workspace });
      queueMicrotask(() => hear?.({ source: win, origin: "null", data: { mini: 1, type: "commandResult", re: m.id, output: { text: typed } } }));
    } };
    const f = registerFrame({ itemId: "v_1", appId: "dev.mini.teamboard", win: win as never, hostOrigin: "http://127.0.0.1:7410", context: TEAM as never, handler() {} });
    f.ctx.ready = true;
    answers = { "/api/v1/contexts": tree(away, null) };
    await s.refreshContexts();
    f.unregister();
    return { s, asked };
  }

  it("says that the person is no longer there", async () => {
    const { s, asked } = await takenOut("");
    expect(asked).toEqual([{ name: "typed.words", there: TEAM.workspace }]);
    expect(s.activeContext.value?.workspace).toBe(HOME.id);
    expect(s.toasts.value.map((t) => t.text)).toContain(goneLine("Studio"));
    expect(s.confirmDlg.value).toBeNull();
  });

  it("gives back what was typed and not sent", async () => {
    const { s } = await takenOut("Please check the sizes twice.");
    expect(s.confirmDlg.value).toMatchObject({ title: "You are no longer in Studio", list: ["Please check the sizes twice."], confirm: "Copy text" });
    expect(s.toasts.value.map((t) => t.text)).not.toContain(goneLine("Studio"));
  });
});
