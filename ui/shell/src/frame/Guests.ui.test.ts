// @vitest-environment happy-dom
// The guests of an organisation, in the shell against a small stand-in for the Portal. state/guests.e2e.test.ts does the same on the real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeGuests, guestsSheet } from "../state/guestsStore";
import { confirmDlg, contexts, layout, paletteOpen, status, toasts } from "../state/store";
import { closeWhoSees, openWhoSees } from "../state/whoCanSeeStore";
import { paletteCommands, runCommand } from "./commands";
import { GuestsDialog } from "./GuestsDialog";
import { WhoCanSeeDialog } from "./WhoCanSeeDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type M = { userId: string; name: string; role: string };
const portal = vi.hoisted(() => ({ lists: {} as Record<string, M[]>, me: {} as unknown, sent: [] as string[], asked: [] as string[], down: "" }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, portal: async (_a: string, method: string, path: string, body?: { userId: string; role: string }) => {
    await Promise.resolve();
    if (portal.down && path.includes(portal.down)) throw new m.HostError(502, { code: "no", message: "Portal is away." } as never);
    if (method === "GET") { portal.asked.push(path); return structuredClone(path === "me" ? portal.me : { members: portal.lists[path] ?? [] }); }
    portal.sent.push(`${method} ${path}${body ? ` ${body.role}` : ""}`);
    const [list, id] = path.split("/members"), key = `${list}/members`;
    if (method === "DELETE") portal.lists[key] = (portal.lists[key] ?? []).filter((x) => x.userId !== id.slice(1));
    else if (body) portal.lists[key] = [...(portal.lists[key] ?? []), { userId: body.userId, name: "Gia", role: body.role }];
    return {};
  } } };
});

let root: HTMLElement;
const flush = (ms = 40) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string) => [...must(dialog()).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const card = (name: string) => [...(dialog()?.querySelectorAll(`section[aria-label="${name}"] .who-sees-text`) ?? [])].map((e) => e.textContent);
const G = (userId: string, name: string, role = "guest") => ({ userId, name, role });
const tree = (role: string) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role, workspaces: [{ id: "acc/ws", name: "Design", role: "admin", projects: [] }] }] }],
}) as never;
const offered = () => paletteCommands().find((c) => c.name === "guestAccess")?.available?.() === true;
const open = async () => { await act(async () => { runCommand("guestAccess"); }); await flush(); };

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  Object.assign(portal, { sent: [], asked: [], down: "", me: { orgs: [{ id: "org", workspaces: [{ id: "ws", name: "Design", projects: [{ id: "atlas", name: "Atlas" }] }, { id: "sales", name: "Sales", projects: [] }] }] }, lists: {
    "orgs/org/members?role=guest": [G("u_gia", "Gia"), G("u_hal", "Hal")],
    "workspaces/ws/members": [G("u_me", "Ben", "admin"), G("u_gia", "Gia", "viewer")], "projects/atlas/members": [G("u_gia", "Gia", "viewer")],
  } });
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never; paletteOpen.value = false;
  contexts.value = tree("owner");
  await act(async () => { render(h("div", {}, h(GuestsDialog, {}), h(WhoCanSeeDialog, {})), root); }); await flush();
});
afterEach(async () => { await act(async () => { closeGuests(); closeWhoSees(); render(null, root); confirmDlg.value = null; }); root.remove(); });

describe("the guests of an organisation", () => {
  it("is offered to whoever runs it, and to nobody else", () => {
    expect(offered()).toBe(true);
    contexts.value = tree("member");
    expect(offered()).toBe(false);
    runCommand("guestAccess");
    expect(guestsSheet.value).toBeNull();
  });

  it("names each guest and every place they can open", async () => {
    await open();
    expect(dialog()?.querySelector("h2,h1")?.textContent).toBe("Guests of Acme");
    expect(dialog()?.textContent).toContain("Acme has 2 guests. 1 of them is in a workspace or project.");
    expect(card("Gia")).toEqual(["GiaIn 2 places", "DesignThis workspace, and every project in it", "AtlasProject in Design, which they are in as well"]);
    expect(card("Hal")).toEqual(["HalIn no workspace or project"]);
    // Ending the project alone would end nothing, and Hal has nothing to end.
    expect([!!button("Take Gia out of Design"), !!button("Take Gia out of Atlas"), dialog()?.querySelectorAll('section[aria-label="Hal"] button').length]).toEqual([true, false, 0]);
  });

  it("ends one place once that is confirmed, reads the lists again, and puts it back", async () => {
    await open();
    await click(button("Take Gia out of Design"));
    expect(confirmDlg.value).toMatchObject({ title: "Take Gia out of Design?", body: "Gia can no longer open it, or the projects in it other than Atlas, which they were added to by name.", danger: true });
    expect(portal.sent).toEqual([]);
    await act(async () => { await confirmDlg.value?.run(); }); await flush();
    expect(portal.sent).toEqual(["DELETE workspaces/ws/members/u_gia"]);
    await vi.waitFor(() => expect(card("Gia")).toEqual(["GiaIn 1 place", "AtlasProject in Design"]));
    expect(toasts.value.at(-1)).toMatchObject({ text: "Gia is out of Design", action: "Undo" });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush();
    expect(portal.sent.at(-1)).toBe("POST workspaces/ws/members viewer");
    await vi.waitFor(() => expect(card("Gia")[0]).toBe("GiaIn 2 places"));
  });

  it("ends everything at once, and says so when only a part of it could be done", async () => {
    await open();
    portal.down = "projects/atlas/members/";
    await click(button("Take out of everything…"));
    expect(confirmDlg.value?.title).toBe("Take Gia out of everything?");
    await act(async () => { await confirmDlg.value?.run(); }); await flush();
    expect(toasts.value.at(-1)?.text).toMatch(/^Gia is out of Design, and not out of the rest\. /);
    await vi.waitFor(() => expect(card("Gia")).toEqual(["GiaIn 1 place", "AtlasProject in Design"]));
  });

  it("says nothing of a guest while one list cannot be read, and reads no place when there is no guest", async () => {
    portal.down = "workspaces/sales";
    await open();
    expect(dialog()?.textContent).toContain("Mini could not read what every guest can open");
    expect(dialog()?.textContent).not.toContain("Gia");
    portal.down = ""; await click(button("Try again"));
    expect(card("Gia")).toHaveLength(3);
    await act(async () => { closeGuests(); }); await flush();
    portal.lists["orgs/org/members?role=guest"] = []; portal.asked = [];
    await open();
    expect(dialog()?.textContent).toContain("Acme has no guests");
    expect(portal.asked.every((p) => p.startsWith("orgs/"))).toBe(true);
  });

  it("is a press away from who can see a place that a guest is in", async () => {
    await act(async () => { openWhoSees(); }); await flush();
    await click(button("See what each guest can open…"));
    expect(dialog()?.querySelector("h2,h1")?.textContent).toBe("Guests of Acme");
  });
});
