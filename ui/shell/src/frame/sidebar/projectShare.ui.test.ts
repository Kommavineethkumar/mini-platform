// @vitest-environment happy-dom
// Sharing one thing of a project with the team (labs.projects; docs/design/projects.md, "Sharing"): grouping never sends anything, the
// sheet shows exactly what goes, and one press takes it back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { HostError, api } from "../../api/client";
import { presenting } from "../../state/audience";
import { labProjects } from "../../state/labSignals";
import { addToProject, currentProject, enterProject, leaveProject, newProject, projectsLocked, projectsState } from "../../state/projectsStore";
import { emptyProjects } from "../../state/projects";
import { readSheet, shareSheet, teamShares } from "../../state/projectShareStore";
import { apps, boot, contexts, eventTaps, layout, toasts } from "../../state/store";
import { folded, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { Sidebar } from "../Sidebar";
import { ProjectShareMount } from "./ProjectShare";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null), sidebarCreate: vi.fn() }));
const openUrl = vi.hoisted(() => vi.fn());
vi.mock("../../state/openUrl", async (o) => ({ ...(await o<object>()), openUrl }));

const B = "dev.mini.browser", N = "dev.mini.notes", G = "dev.mini.agent";
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"], default: "pane" }] } }) as never;
const page: SbEntry = { appId: B, id: "a", kind: "tab", title: "Fares", url: "https://fares.test/x?token=abc" };
const note: SbEntry = { appId: N, id: "n", kind: "item", title: "Launch list" };
const chat: SbEntry = { appId: G, id: "c", kind: "chat", title: "A chat" };
const team = [{ id: "a1/p1", name: "Launch" }];
const tree = (active: object) => ({ active, local: [{ id: "local:w1", name: "Personal" }], accounts: [{ id: "a1", user: { id: "u1", name: "Vee" }, orgs: [{ id: "a1/o1", name: "Acme", workspaces: [{ id: "a1/w2", name: "Design", projects: team }] }] }] }) as never;

interface Snap { id: string; kind: string; title: string; projectId: string; createdBy: { id: string; name: string }; createdAt: number; expiresAt: number; bytes: number; content: string }
let server: Snap[] = [], calls: { method: string; path: string; body?: Record<string, unknown> }[] = [], fail: Error | null = null, n = 0;
const put = (by: string, name: string, title: string, content: string) => { const s = { id: `s${++n}`, kind: "note", title, projectId: "p1", createdBy: { id: by, name }, createdAt: Date.now() + n, expiresAt: Date.now() + 1e9, bytes: content.length, content }; server.push(s); return s; };
const sent = () => calls.filter((c) => c.method !== "GET");

let root: HTMLElement;
const draw = () => act(() => render(h("div", {}, h(Sidebar, {} as never), h(ProjectShareMount, {})), root));
const settle = () => act(async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); });
const $ = (s: string) => document.querySelector<HTMLElement>(s);
const press = async (el: Element | null | undefined) => { act(() => { if (!el) throw new Error("not there"); (el as HTMLElement).click(); }); await settle(); };
const button = (words: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === words);
const share = async (e: SbEntry) => {
  act(() => { root.querySelector(`.pj-list [data-entry="${keyOf(e)}"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await press([...document.querySelectorAll("[role=menuitem]")].find((x) => /hare(d)? with the team/.test(x.textContent ?? "")));
};
const team1 = async () => { act(() => { contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }); }); act(() => { sidebarEntries.value = [page, note, chat]; }); draw(); act(() => enterProject("team:a1/p1")); await settle(); act(() => { sidebarEntries.value = [page, note, chat]; }); };

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  server = []; calls = []; fail = null; n = 0;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    calls.push({ method, path, body });
    if (fail) throw fail;
    const id = path.split("/").pop() ?? "";
    if (method === "POST") return { snapshot: { id: put("u1", "Vee", String(body?.title), String(body?.content)).id } };
    if (method === "DELETE") { server = server.filter((s) => s.id !== id); return {}; }
    if (path.startsWith("snapshots/")) return { content: server.find((s) => s.id === id)?.content };
    return { snapshots: server.map(({ content: _, ...s }) => s) };
  }) as never);
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { note: { id: "n", title: "Launch list", text: "Launch list\n- posters" } }, invocation: "i" } as never);
  root = document.createElement("div"); document.body.appendChild(root);
  boot.value = { state: "ready" } as never;
  apps.value = [app(B, "Browser"), app(N, "Notes"), app(G, "Agent")];
  layout.value = { mode: 1, items: [] }; folded.value = new Set(); sidebarLayout.value = "browser";
  contexts.value = tree({ workspace: "local:w1" });
  projectsState.value = emptyProjects(); projectsLocked.value = false; leaveProject();
  sidebarEntries.value = [page, note, chat];
  labProjects.value = true;
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  leaveProject(); shareSheet.value = null; readSheet.value = null; labProjects.value = false; presenting.value = false; toasts.value = []; sidebarEntries.value = []; contexts.value = null;
  vi.unstubAllGlobals(); vi.restoreAllMocks(); openUrl.mockClear();
});

describe("sharing in a team's project", () => {
  it("sends nothing when things are grouped, and nothing until Share is pressed in the sheet", async () => {
    await team1();
    act(() => { addToProject("team:a1/p1", [page, note, chat]); });
    await settle();
    await share(page);
    expect($(".pj-share-sheet")?.textContent).toContain("https://fares.test/x");
    expect($(".pj-share-sheet")?.textContent).not.toContain("abc");
    expect($(".pj-share-sheet")?.textContent).toContain("Everyone in Design can open it");
    expect(sent()).toEqual([]);
    await press(button("Share"));
    expect(sent()).toEqual([{ method: "POST", path: "orgs/o1/snapshots", body: { title: "Fares", kind: "note", visibility: "org", projectId: "p1", expiresInSec: 30 * 86400, content: "Link to a live page (not a copy): https://fares.test/x" } }]);
    expect($(".pj-share-sheet")).toBeNull();
    expect(root.querySelectorAll(".pj-shared").length).toBe(1);
    expect($(".pj-team-row")?.textContent).toContain("You");
  });

  it("offers nothing to a guest of the organisation, whom the Portal takes no share from", async () => {
    await team1();
    act(() => { const t = structuredClone(contexts.value) as unknown as { accounts: { orgs: { role?: string }[] }[] }; for (const o of t.accounts.flatMap((x) => x.orgs)) o.role = "guest"; contexts.value = t as never; });
    act(() => { addToProject("team:a1/p1", [page]); });
    await settle();
    act(() => { root.querySelector(`.pj-list [data-entry="${keyOf(page)}"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const rows = [...document.querySelectorAll("[role=menuitem]")].map((x) => x.textContent ?? "");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((x) => /with the team/.test(x))).toBe(false);
  });

  it("offers nothing for a chat, which only its owner can open", async () => {
    await team1();
    act(() => { addToProject("team:a1/p1", [chat]); });
    await settle();
    act(() => { root.querySelector(`.pj-list [data-entry="${keyOf(chat)}"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect([...document.querySelectorAll("[role=menuitem]")].some((x) => /with the team/.test(x.textContent ?? ""))).toBe(false);
  });

  it("shows the note's own text before it goes, puts a newer copy in the old one's place, and stops", async () => {
    await team1();
    act(() => { addToProject("team:a1/p1", [note]); });
    await settle();
    await share(note);
    expect($(".pj-give-text")?.textContent).toBe("Launch list\n- posters");
    expect([$(".pj-give-text")?.getAttribute("tabindex"), $(".pj-give-text")?.getAttribute("aria-label")]).toEqual(["0", "What is shared"]);
    await press(button("Share"));
    expect(server.map((s) => s.content)).toEqual(["Launch list\n- posters"]);
    vi.mocked(api.invoke).mockResolvedValue({ status: "ok", output: { note: { id: "n", title: "Launch list", text: "Launch list\n- flyers" } }, invocation: "i" } as never);
    await share(note);
    await press(button("Share it as it is now"));
    expect(server.map((s) => s.content)).toEqual(["Launch list\n- flyers"]);
    await share(note);
    await press(button("Stop sharing"));
    expect(server).toEqual([]);
    expect(root.querySelector(".pj-shared")).toBeNull();
    expect(currentProject.value?.items.map((i) => i.id)).toEqual(["n"]);
  });

  it("lists what others shared, opens a link in the Browser and a note as words, and gives no Stop for theirs", async () => {
    put("u2", "Ana", "Venue", "Link to a live page (not a copy): https://venue.test/");
    put("u2", "Ana", "Minutes", "<b>We agreed</b>");
    await team1();
    const [minutes, venue] = [...document.querySelectorAll(".pj-team-row")];
    expect(venue?.textContent).toContain("Ana");
    expect(venue?.querySelector('[aria-label^="Stop sharing"]')).toBeNull();
    await press(venue?.querySelector(".sb-r"));
    expect(openUrl).toHaveBeenCalledWith("https://venue.test/", B);
    await press(minutes?.querySelector(".sb-r"));
    expect($(".pj-read-sheet pre")?.textContent).toBe("<b>We agreed</b>");
    expect([$(".pj-read-sheet pre")?.getAttribute("tabindex"), $(".pj-read-sheet pre")?.getAttribute("aria-label")]).toEqual(["0", "Minutes"]);
    await press(venue?.querySelector('[aria-label^="Keep Venue"]'));
    expect(currentProject.value?.items.map((i) => i.url)).toEqual(["https://venue.test/"]);
    expect(sent()).toEqual([]);
  });

  it("reads the list again when the Portal says it changed", async () => {
    await team1();
    expect($(".pj-team")?.textContent).toContain("Nothing yet");
    put("u2", "Ana", "Venue", "Link to a live page (not a copy): https://venue.test/");
    for (const tap of eventTaps) tap({ type: "portal.invalidate", account: "a1", scopes: ["snapshots"] } as never);
    await act(() => new Promise((r) => setTimeout(r, 180))); await settle();
    expect(document.querySelectorAll(".pj-team-row").length).toBe(1);
  });

  it("says that a thing taken out is still shared", async () => {
    await team1();
    act(() => { addToProject("team:a1/p1", [page]); });
    await settle(); await share(page); await press(button("Share"));
    act(() => { root.querySelector(`.pj-list [data-entry="${keyOf(page)}"]`)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await press([...document.querySelectorAll("[role=menuitem]")].find((x) => x.textContent?.includes("Take out of")));
    expect(toasts.value.some((t) => /still open it/.test(String((t as { text?: string }).text ?? JSON.stringify(t))))).toBe(true);
    expect(server.length).toBe(1);
  });

  it("offers the same beside a thing that is not open", async () => {
    await team1();
    act(() => { addToProject("team:a1/p1", [page]); sidebarEntries.value = []; });
    await settle();
    await press($('.pj-kept [aria-label^="Share with the team"]'));
    expect($(".pj-share-sheet")).not.toBeNull();
    expect(sent()).toEqual([]);
  });

  it("keeps the sheet up and says why when it did not go", async () => {
    await team1();
    act(() => { addToProject("team:a1/p1", [page]); });
    await settle(); await share(page);
    fail = new HostError(403, { code: "forbidden", message: "no" } as never);
    await press(button("Share"));
    expect($(".pj-share-sheet")?.textContent).toContain("Your role in this team can't share things");
    expect(server).toEqual([]);
  });
});

describe("where sharing is not", () => {
  it("asks the Portal nothing with the lab off, in a personal project, or while presenting", async () => {
    draw();
    act(() => { newProject([page], { name: "Trip", enter: true }); });
    await settle();
    expect($(".pj-team")).toBeNull();
    expect(calls).toEqual([]);
    act(() => { presenting.value = true; });
    await team1();
    expect($(".pj-team")).toBeNull();
    expect(calls).toEqual([]);
    act(() => { presenting.value = false; labProjects.value = false; });
    await settle();
    expect(teamShares.value.list).toEqual([]);
  });

  it("from a project of the person's own, names the team's project it goes in", async () => {
    act(() => { contexts.value = tree({ account: "a1", org: "a1/o1", workspace: "a1/w2" }); }); act(() => { sidebarEntries.value = [page]; }); draw();
    act(() => { newProject([page], { name: "Mine", enter: true }); });
    await settle(); await share(page);
    expect($(".pj-share-sheet")?.textContent).toContain("It goes in Launch.");
    await press(button("Share"));
    expect(sent()[0]?.body).toMatchObject({ projectId: "p1" });
  });
});
