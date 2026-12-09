// @vitest-environment happy-dom
// Which code each route fetches: the island never loads the app or a section, a section loads when it is opened and only
// if the role may open it, and a failed fetch shows an error that retries.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { answerLaunch, type AnswerLaunch } from "./answerLaunch";
import type { Session } from "./session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ modules: [] as string[], failNext: new Set<string>(), view: "main" }));

vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  boot: async () => ({ view: { id: loaded.view, params: { section: "home" } } }),
}));

/** A section module that records that it was fetched, can fail once, and reads the session like a real section does. */
async function sectionModule(name: string) {
  if (loaded.failNext.delete(name)) throw new Error(`chunk ${name} failed`);
  const { useSession } = await import("./session"); // the registry's copy, so it reads the provider the app mounts
  loaded.modules.push(name);
  const View = () => h("section", null, `${name} of ${useSession().org.name}`);
  return { [name]: View, Workspaces: ({ manage }: { manage?: boolean }) => h("section", null, manage ? "admin workspaces" : "workspaces") };
}

const root = document.createElement("div");
/** Wait for the open section's text: the fetch is real async module loading, so the first pass is the loading state. */
const mainText = async (want: string | RegExp) => {
  await vi.waitFor(() => expect(root.querySelector("main")?.textContent).toMatch(want));
  return root.querySelector("main")!;
};

function session(role: string, section: string): Session {
  return {
    account: "acct", role, isOperator: false, isAdmin: role === "admin", seesAdmin: role === "admin",
    org: { id: "org1", name: "Acme", role }, me: { orgs: [{ id: "org1", name: "Acme", role }] }, nav: { section, params: {} },
    badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, go: vi.fn(), switchOrg: vi.fn(), portalHost: "", liveOn: false, liveAt: 0,
  } as unknown as Session;
}

beforeEach(() => {
  vi.resetModules(); // a fresh section cache and a fresh main.tsx per test
  loaded.modules.length = 0;
  loaded.failNext.clear();
  document.body.append(root);
  vi.doMock("./Island", () => { loaded.modules.push("Island"); return { IslandView: () => h("p", null, "island view") }; });
  vi.doMock("./app", () => { loaded.modules.push("app"); return { App: () => h("p", null, "app view") }; });
  for (const name of ["Home", "Members", "Approvals", "Workspaces"]) vi.doMock(`./sections/${name}`, () => sectionModule(name));
});
afterEach(() => { render(null, root); root.remove(); });

describe("entry", () => {
  const start = async (view: string) => {
    loaded.view = view;
    document.body.innerHTML = '<div id="app"></div>';
    await import("./main");
    await vi.waitFor(() => expect(document.querySelector("#app p")).not.toBeNull());
    return document.querySelector("#app p")!.textContent;
  };

  it("loads only the island for the island view", async () => {
    expect(await start("island")).toBe("island view");
    expect(loaded.modules).toEqual(["Island"]);
  });

  it("loads the app, not the island, for the main view", async () => {
    expect(await start("main")).toBe("app view");
    expect(loaded.modules).toEqual(["app"]);
  });
});

describe("sections", () => {
  const mount = async (s: Session, answer?: AnswerLaunch) => {
    vi.doUnmock("./app");
    const { SessionProvider } = await import("./session");
    const { Shell } = await import("./app");
    act(() => render(h(SessionProvider, { session: s }, h(Shell, { session: s, pendingSection: null, clearPending: () => {}, answer })), root));
  };

  it("opens one answer only for the matching Portal organisation", async () => {
    const id = `snap_${"a".repeat(64)}`;
    const denied = session("member", "home");
    await mount(denied, { id, org: "other-org" });
    expect(denied.go).not.toHaveBeenCalled();
    act(() => render(null, root));
    const permitted = session("member", "home");
    await mount(permitted, { id, org: "org1" });
    await vi.waitFor(() => expect(permitted.go).toHaveBeenCalledExactlyOnceWith("shared", { tab: "snapshots", snapshot: id }));
  });

  it("fetches only the open section, and the section still reads the session", async () => {
    await mount(session("member", "home"));
    await mainText("Home of Acme");
    expect(loaded.modules).toEqual(["Home"]);
  });

  it("does not fetch a section the role may not open, and shows Home instead", async () => {
    await mount(session("member", "members"));
    await mainText("Home of Acme");
    expect(loaded.modules).not.toContain("Members");
  });

  it("opens an admin section for an admin and fetches it once", async () => {
    await mount(session("admin", "members"));
    await mainText("Members of Acme");
    expect(loaded.modules).toEqual(["Members"]);
  });

  it("serves both Workspaces routes from one chunk", async () => {
    await mount(session("admin", "adminws"));
    await mainText("admin workspaces");
    await mount(session("admin", "workspaces"));
    await mainText(/^workspaces$/);
    expect(loaded.modules).toEqual(["Workspaces"]);
  });

  it("shows a loading state, then an error with Try again, and retries the fetch", async () => {
    loaded.failNext.add("Approvals");
    await mount(session("admin", "approvals"));
    expect(root.querySelector("main [role=status]")).not.toBeNull(); // loading first
    const main = await mainText("This section could not be loaded");
    expect(loaded.modules).toEqual([]);
    const retry = Array.from(main.querySelectorAll("button")).find((b) => b.textContent === "Try again")!;
    act(() => { retry.click(); });
    expect(main.querySelector('[role="status"]')).not.toBeNull();
    await mainText("Approvals of Acme");
    expect(loaded.modules).toEqual(["Approvals"]);
  });
});

it("matches an answer launch only in the original account, workspace and project", () => {
  const id = `snap_${"a".repeat(64)}`;
  const context = { account: "acct", org: "acct/org1", workspace: "acct/workspace", project: "acct/project" };
  const request = { section: "shared", account: "acct", org: "org1", workspace: context.workspace, project: context.project, answerSnapshot: id };
  expect(answerLaunch(request, context)).toEqual({ id, org: "org1" });
  expect(answerLaunch(request, { ...context, project: "acct/other" })).toBeUndefined();
  expect(answerLaunch(request, { ...context, workspace: "acct/other" })).toBeUndefined();
  expect(answerLaunch(request, { ...context, account: "other" })).toBeUndefined();
  expect(answerLaunch({ ...request, answerSnapshot: "public-token" }, context)).toBeUndefined();
});
