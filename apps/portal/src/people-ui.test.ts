// @vitest-environment happy-dom
// The org chart, the person sheet and staffing as a person meets them: nested lists of buttons that fold, a search that
// keeps each match under its managers, the portal's refusal of a reporting loop shown in its own words, and one request
// per person added, re-roled or removed.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "./session";
import type { Person } from "./types";

const calls = vi.hoisted(() => ({ network: vi.fn(), patch: [] as unknown[], fail: null as null | Error, staffing: [] as unknown[], oldPortal: false, members: vi.fn(), directory: vi.fn(async () => [] as Person[]) }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  members: calls.members,
  people: calls.directory,
  orgTasks: async () => [],
  patchMember: async (_o: string, user: string, body: unknown) => {
    calls.patch.push({ user, body });
    if (calls.fail) throw calls.fail;
    return { userId: user };
  },
  scopeMembers: async () => [{ userId: "bea", name: "Bea", email: "bea@acme.test", role: "admin" }, { userId: "cal", name: "Cal", email: "cal@acme.test", role: "member" }],
  addScopeMember: async (...a: unknown[]) => { calls.staffing.push(["add", ...a]); return calls.oldPortal ? null : []; },
  removeScopeMember: async (...a: unknown[]) => { calls.staffing.push(["remove", ...a]); return calls.oldPortal ? null : []; },
  putScopeMembers: async (...a: unknown[]) => { calls.staffing.push(["put", ...a]); return {}; },
}));

vi.mock("./network", async (orig) => ({
  ...(await orig<typeof import("./network")>()),
  fetchNetwork: calls.network,
}));

const people: Person[] = [
  { userId: "amy", name: "Amy", title: "CEO", managerUserId: null, teams: [] },
  { userId: "bea", name: "Bea", title: "Head of design", managerUserId: "amy", teams: [{ workspaceId: "ws1", name: "Design", role: "admin", lead: true }] },
  { userId: "cal", name: "Cal", title: "Designer", managerUserId: "bea", teams: [{ workspaceId: "ws1", name: "Design", role: "member", lead: false }] },
  { userId: "dee", name: "Dee", title: null, managerUserId: null, teams: [] },
];

const root = document.createElement("div");
beforeEach(() => { document.body.append(root); calls.patch.length = 0; calls.fail = null; calls.staffing.length = 0; calls.oldPortal = false; });
afterEach(() => { act(() => render(null, root)); root.remove(); });

const texts = (sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent?.trim() ?? "");
const button = (name: RegExp) => [...root.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) as HTMLButtonElement;

describe("org chart", () => {
  const mount = async (q = "", onOpen = vi.fn()) => {
    const { OrgChart } = await import("./sections/OrgChart");
    const { buildChart } = await import("./orgchart");
    act(() => render(h(OrgChart, { roots: buildChart(people), q, meId: "dee", onOpen }), root));
    return onOpen;
  };

  it("nests reports under their manager and folds a branch", async () => {
    const onOpen = await mount();
    const chart = root.querySelector('ul[aria-label="Org chart"]');
    if (!chart) throw new Error("Missing org chart");
    expect([...chart.children].map((li) => li.querySelector(".portal-rowbtn span span")?.textContent)).toEqual(["Amy", "Dee (you)"]);
    expect(chart.querySelector("ul ul")?.textContent).toContain("Cal");
    expect(texts(".portal-rowbtn")).toContainEqual(expect.stringContaining("Leads Design"));
    const fold = button(/^Hide the 2 people under Amy/);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    act(() => fold.click());
    expect(root.textContent).not.toContain("Bea");
    expect(button(/^Show the 2 people under Amy/).getAttribute("aria-expanded")).toBe("false");
    act(() => button(/Dee/).click());
    expect(onOpen).toHaveBeenCalledWith(people[3]);
  });

  it("a search shows the matches under their managers, or says nobody matches", async () => {
    await mount("designer");
    expect(texts(".portal-rowbtn span span.ell:first-child")).toEqual(["Amy", "Bea", "Cal"]);
    act(() => render(null, root));
    await mount("zebra");
    expect(root.textContent).toContain("Nobody matches");
  });
});

describe("person sheet", () => {
  const session = (me: string, role: string) => ({
    account: "acct", role, isAdmin: role === "admin" || role === "owner", org: { id: "acct/org1", name: "Acme", role, workspaces: [] },
    me: { user: { id: me, name: me, email: `${me}@acme.test` }, orgs: [] }, people: [], nav: { section: "people", params: {} },
  }) as unknown as Session;
  const mount = async (s: Session, person: Person, onSaved = vi.fn(async () => {})) => {
    const { SessionProvider } = await import("./session");
    const { PersonSheet } = await import("./sections/PersonSheet");
    act(() => render(h(SessionProvider, { session: s }, h(PersonSheet, { person, people, onOpen: vi.fn(), onClose: vi.fn(), onSaved })), root));
    return onSaved;
  };
  const select = (label: string) => [...root.querySelectorAll("label")].find((l) => l.textContent === label)!.parentElement!.querySelector("select") as HTMLSelectElement;
  const input = (label: string) => root.querySelector(`#${[...root.querySelectorAll("label")].find((l) => l.textContent === label)!.getAttribute("for")}`) as HTMLInputElement;

  it("leaves the exact profile email readable in the existing wrapping value", async () => {
    const email = `ordinary-collaborator+${"same".repeat(8)}@handoff.business-unit.north.fixture.invalid`;
    const sender = people[1];
    if (!sender) throw new Error("Missing synthetic person");
    await mount(session("dee", "member"), { ...sender, email });
    const label = [...root.querySelectorAll("span")].find(el => el.textContent === "Email");
    const value = label?.nextElementSibling;
    expect(value?.textContent).toBe(email);
    expect(value?.querySelector(".ell")).toBeNull();
    expect(root.querySelector("a[href^='mailto:']")).toBeNull();
    expect(calls.patch).toEqual([]);
  });

  it("opens a message to exactly this person, and copies their address", async () => {
    const go = vi.fn();
    const copied = vi.fn(async (_text: string) => {});
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
    try {
      await mount({ ...session("dee", "member"), go } as unknown as Session, { ...people[1], userId: "bea", name: "Bea", email: "bea@acme.test" });
      await act(async () => { button(/^Copy email address/).click(); });
      expect(copied).toHaveBeenCalledExactlyOnceWith("bea@acme.test");
      act(() => button(/^Message/).click());
      // The address, not the name: two people can be called Bea.
      expect(go).toHaveBeenCalledExactlyOnceWith("messages", { to: "bea@acme.test" });
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("offers no message to yourself, and no copy where the portal gave no address", async () => {
    await mount(session("bea", "member"), { userId: "bea", name: "Bea", teams: [] });
    expect(button(/^Message/)).toBeUndefined();
    expect(button(/^Copy email address/)).toBeUndefined();
  });

  it("lets an admin pick a manager from everyone not below the person, and shows a loop the portal refuses", async () => {
    await mount(session("dee", "admin"), people[0] as Person);
    expect(root.textContent).toContain("Reports toNobody");
    expect([...select("Manager").options].map((o) => o.value)).toEqual(["", "dee"]);
    const { PortalError } = await import("./host");
    calls.fail = new PortalError("invalid_input", "Bea reports to Amy, so Amy cannot report to Bea.", 400, { code: "manager_cycle" });
    act(() => { const s = select("Manager"); s.innerHTML += '<option value="bea">Bea</option>'; s.value = "bea"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { button(/^Save changes/).click(); });
    expect(calls.patch).toEqual([{ user: "amy", body: { managerUserId: "bea" } }]);
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Bea reports to Amy, so Amy cannot report to Bea.");
  });

  it("lets a person set their own title but not their manager", async () => {
    const onSaved = await mount(session("cal", "member"), people[2]);
    expect(root.textContent).toContain("Reports toBea › Amy");
    expect([...root.querySelectorAll("label")].some((l) => l.textContent === "Manager")).toBe(false);
    act(() => { const i = input("Title"); i.value = "Senior designer"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button(/^Save your details/).click(); });
    expect(calls.patch).toEqual([{ user: "cal", body: { title: "Senior designer" } }]);
    expect(onSaved).toHaveBeenCalled();
  });

  it("saves the latest title and manager once when input, Enter and Save arrive before repaint", async () => {
    const saved = await mount(session("dee", "admin"), people[0] as Person);
    act(() => {
      const field = input("Title");
      const manager = select("Manager");
      field.value = "Founder";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      manager.value = "dee";
      manager.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      const field = input("Title");
      field.value = "Executive chair";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      const manager = select("Manager");
      manager.value = "";
      manager.dispatchEvent(new Event("change", { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      button(/^Save changes/).click();
    });
    expect(calls.patch).toEqual([{ user: "amy", body: { title: "Executive chair" } }]);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it.each(["title", "manager"] as const)("retains the edited %s without reverting a teammate's other update", async field => {
    const s = session("amy", "admin");
    const cal = people[2];
    const onSaved = vi.fn(async () => {});
    await mount(s, cal, onSaved);
    if (field === "title") {
      await act(() => { const node = input("Title"); node.value = "New title"; node.dispatchEvent(new Event("input", { bubbles: true })); });
      await mount(s, { ...cal, managerUserId: "dee" }, onSaved);
    } else {
      await act(() => { const node = select("Manager"); node.value = "amy"; node.dispatchEvent(new Event("change", { bubbles: true })); });
      await mount(s, { ...cal, title: "Teammate title" }, onSaved);
    }
    await act(() => button(/^Save changes/).click());
    expect(calls.patch, "keeps the teammate update out of the local patch").toEqual([{ user: "cal",
      body: field === "title" ? { title: "New title" } : { managerUserId: "amy" },
    }]);
    expect(input("Title").value).toBe(field === "title" ? "New title" : "Teammate title");
    expect(select("Manager").value).toBe(field === "title" ? "dee" : "amy");
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("saves only a finished title from the Portal person sheet", async () => {
    const cal = people.find((person) => person.userId === "cal");
    if (!cal) throw new Error("Missing Cal in the people fixture");
    const saved = await mount(session(cal.userId, "member"), cal);
    const field = input("Title");
    const type = (text: string) => { field.value = text; field.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("Earlier draft title"));
    const save = button(/^Save your details/);
    await act(() => {
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("ka");
      save.click();
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(calls.patch).toEqual([]);
    await act(() => {
      field.value = "設計責任者";
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      expect(calls.patch).toEqual([]);
      save.click(); save.click();
    });
    expect(calls.patch).toEqual([{ user: "cal", body: { title: "設計責任者" } }]);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("does not save a stale enabled button after Close or after entering an invalid title", async () => {
    await mount(session("dee", "admin"), people[0] as Person);
    const typeTitle = (value: string) => {
      const field = input("Title");
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    act(() => typeTitle("Founder"));
    await act(async () => { typeTitle("a".repeat(81)); button(/^Save changes/).click(); });
    expect(calls.patch).toEqual([]);
    act(() => typeTitle("Founder"));
    await act(async () => { button(/^Close$/).click(); button(/^Save changes/).click(); });
    expect(calls.patch).toEqual([]);
  });

  it("is read-only for someone else", async () => {
    await mount(session("dee", "member"), people[1]);
    expect(root.querySelector("input")).toBeNull();
    expect(button(/^Save/)).toBeUndefined();
    expect(root.textContent).toContain("Lead");
  });
});

describe("staffing", () => {
  const session = {
    account: "acct", role: "admin", isAdmin: true, org: { id: "acct/org1", name: "Acme", role: "admin", workspaces: [] },
    me: { user: { id: "amy", name: "Amy", email: "amy@acme.test" }, orgs: [] }, nav: { section: "adminws", params: {} },
    people: [
      { userId: "amy", name: "Amy", email: "amy@acme.test", role: "owner", status: "active" },
      { userId: "bea", name: "Bea", email: "bea@acme.test", role: "member", status: "active" },
      { userId: "cal", name: "Cal", email: "cal@acme.test", role: "member", status: "active" },
      { userId: "dee", name: "Dee", email: "dee@acme.test", role: "member", status: "active", title: "Analyst" },
    ],
  } as unknown as Session;
  const mount = async () => {
    const { SessionProvider } = await import("./session");
    const { ConfirmHost } = await import("./kitx");
    const { MembershipEditor } = await import("./sections/Memberships");
    act(() => render(h(SessionProvider, { session }, h("div", null, h(MembershipEditor, { kind: "project", id: "prj1", editable: true, leadUserId: "cal" }), h(ConfirmHost, null))), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Cal"));
  };
  const choose = (sel: HTMLSelectElement, value: string) => act(() => { sel.value = value; sel.dispatchEvent(new Event("change", { bubbles: true })); });
  const confirm = async () => {
    await vi.waitFor(() => expect([...document.querySelectorAll("button")].some((b) => b.textContent === "Remove")).toBe(true));
    await act(async () => { ([...document.querySelectorAll("button")].find((b) => b.textContent === "Remove") as HTMLButtonElement).click(); });
  };

  it("changes one role, removes one person after asking, and adds one person, each as its own request", async () => {
    await mount();
    expect(root.textContent).toContain("Lead");
    choose(root.querySelector(`select[aria-label="Bea's role"]`) as HTMLSelectElement, "viewer");
    await vi.waitFor(() => expect(calls.staffing).toEqual([["add", "project", "prj1", "bea", "viewer", "admin"]]));
    await vi.waitFor(() => expect(button(/^Remove Cal/).disabled).toBe(false));
    act(() => button(/^Remove Cal/).click());
    await vi.waitFor(() => expect(document.body.textContent).toContain("They stop being its lead."));
    await confirm();
    await vi.waitFor(() => expect(calls.staffing.at(-1)).toEqual(["remove", "project", "prj1", "cal", "member"]));
    const add = [...root.querySelectorAll("select")].find((s) => [...s.options].some((o) => o.textContent === "Dee, Analyst"))!;
    expect([...add.options].map((o) => o.value)).toEqual(["", "amy", "dee"]);
    await vi.waitFor(() => expect(button(/^Remove Bea/).disabled).toBe(false));
    choose(add, "dee");
    await act(async () => { ([...root.querySelectorAll("button")].find((b) => b.textContent === "Add") as HTMLButtonElement).click(); });
    await vi.waitFor(() => expect(calls.staffing.at(-1)).toEqual(["add", "project", "prj1", "dee", "member", null]));
    expect(calls.staffing.some((c) => (c as unknown[])[0] === "put")).toBe(false);
  });

  it("falls back to replacing the list on a portal without the one-person routes", async () => {
    calls.oldPortal = true;
    await mount();
    choose(root.querySelector(`select[aria-label="Cal's role"]`) as HTMLSelectElement, "manager");
    await vi.waitFor(() => expect(calls.staffing.at(-1)).toEqual(["put", "project", "prj1", [{ userId: "bea", role: "admin" }, { userId: "cal", role: "manager" }]]));
  });
});

it("does not present previous People list matches under a changed search", async () => {
  const { SessionProvider } = await import("./session");
  const { People } = await import("./sections/People");
  const session = {
    account: "acct", role: "member", isAdmin: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "me", name: "Me", email: "me@acme.test" }, orgs: [] }, people: [],
    nav: { section: "people", params: {} }, nameOf: (id: string) => id,
  } as unknown as Session;
  const subtitle = () => root.querySelector(".mini-pagehead-title > .muted")?.textContent;
  let finishBeta = () => {};
  calls.members.mockReset().mockImplementation(async (_org: string, filter: { q: string }) =>
    filter.q ? new Promise(resolve => { finishBeta = () => resolve([{ userId: "bea", name: "Bea", email: "bea@acme.test", role: "member", status: "active", joinedAt: 1 }]); })
      : [
        { userId: "amy", name: "Amy", email: "amy@acme.test", role: "member", status: "active", joinedAt: 1 },
        { userId: "cal", name: "Cal", email: "cal@acme.test", role: "member", status: "active", joinedAt: 1 },
      ]);
  try {
    await act(() => render(h(SessionProvider, { session }, h(People, {})), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Amy"));
    const unfiltered = subtitle();
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    if (!search) throw new Error("Missing People search");
    await act(() => { search.value = "Bea"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).not.toContain("Amy");
    await vi.waitFor(() => expect(calls.members).toHaveBeenCalledWith("org1", { q: "Bea", role: "", within: "profile" }));
    expect(root.textContent).not.toContain("Nobody matches");
    expect(subtitle()).toBe("Acme");
    expect(root.textContent).not.toContain("Amy");
    await act(async () => { finishBeta(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Bea"));
    expect(subtitle()).toBe("Acme · 1 matching person shown");
    expect(unfiltered).toBe("Acme · 2 people shown");
    await act(() => button(/^Org chart$/).click());
    expect(subtitle()).toBe("Acme");
    expect(calls.members.mock.calls).toEqual([["org1", { q: "", role: "" }], ["org1", { q: "Bea", role: "", within: "profile" }]]);
    expect(calls.patch).toEqual([]);
    expect(calls.staffing).toEqual([]);
  } finally {
    await act(async () => { finishBeta(); render(null, root); });
    calls.members.mockReset();
  }
});

it("distinguishes two otherwise identical compact People rows using their existing addresses", async () => {
  const { SessionProvider } = await import("./session");
  const { People } = await import("./sections/People");
  const session = {
    account: "compact-people", role: "member", isAdmin: false,
    org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "reader", name: "Reader", email: "reader@acme.test" }, orgs: [] },
    people: [], nav: { section: "people", params: {} }, nameOf: (id: string) => id,
  } as unknown as Session;
  const visible = { name: "Dana Reid", title: "Design reviewer", role: "member", status: "active", joinedAt: 1 };
  const east = { ...visible, userId: "east-dana", email: "dana@east.acme.test" };
  const west = { ...visible, userId: "west-dana", email: "dana@west.acme.test" };
  const other = { ...visible, name: "Another teammate", userId: "other", email: "other@acme.test" };
  const separateRole = { ...visible, role: "admin", name: "Unambiguous", userId: "admin", email: "admin@acme.test" };
  const separateTitle = { ...visible, title: "Engineer", name: "Unambiguous", userId: "engineer", email: "engineer@acme.test" };
  const removed = { ...visible, status: "removed", name: "Another teammate", userId: "removed", email: "removed@acme.test" };
  const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 810));
  let finishSearch!: (people: typeof other[]) => void;
  const searchReply = new Promise<typeof other[]>(resolve => { finishSearch = resolve; });
  calls.members.mockReset()
    .mockResolvedValueOnce([east, west, other, separateRole, separateTitle, removed])
    .mockReturnValueOnce(searchReply);
  calls.directory.mockReset().mockResolvedValue([]);
  try {
    await act(() => render(h(SessionProvider, { session }, h(People, {})), root));
    await vi.waitFor(() => expect(root.querySelectorAll('table[aria-label="People"] tbody tr')).toHaveLength(5));
    const rows = [...root.querySelectorAll('table[aria-label="People"] tbody tr')];
    expect(root.querySelectorAll('table[aria-label="People"] th')).toHaveLength(2);
    expect(rows[0]?.textContent).toContain(east.email);
    expect(rows[0]?.textContent).not.toContain(west.email);
    expect(rows[1]?.textContent).toContain(west.email);
    expect(rows[1]?.textContent).not.toContain(east.email);
    for (const row of rows.slice(2)) expect(row.textContent).not.toContain("@acme.test");
    expect(rows[0]?.textContent).toContain("Design reviewer");
    expect(rows[1]?.textContent).toContain("Design reviewer");
    expect(calls.members.mock.calls).toEqual([["org1", { q: "", role: "" }]]);
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    if (!search) throw new Error("Missing People search");
    await act(() => { search.value = "Another"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).not.toContain(east.email);
    expect(root.textContent).not.toContain(west.email);
    await vi.waitFor(() => expect(calls.members).toHaveBeenCalledTimes(2));
    await act(async () => { finishSearch([other]); await searchReply; });
    expect(root.querySelector('table[aria-label="People"] tbody')?.textContent).toContain(other.name);
    expect(root.textContent).not.toContain(east.email);
    expect(root.textContent).not.toContain(west.email);
    expect(root.textContent).not.toContain(other.email);
    expect(calls.members.mock.calls).toEqual([["org1", { q: "", role: "" }], ["org1", { q: "Another", role: "", within: "profile" }]]);
    expect(calls.directory).toHaveBeenCalledExactlyOnceWith("org1");
    expect(calls.patch).toEqual([]);
    expect(calls.staffing).toEqual([]);
  } finally {
    finishSearch([]);
    measure.mockRestore();
    calls.members.mockReset();
    calls.directory.mockReset().mockResolvedValue([]);
  }
});

it.each(["empty", "removed-only"] as const)("does not present a cached %s People List as a current result", async kind => {
  const { SessionProvider } = await import("./session");
  const { People } = await import("./sections/People");
  const session = {
    account: "people-list-fixture", role: "member", isAdmin: false,
    org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "me", name: "Me", email: "me@acme.test" }, orgs: [] }, people: [],
    nav: { section: "people", params: {} }, nameOf: (id: string) => id,
  } as unknown as Session;
  const amy = { userId: "amy", name: "Amy", email: "amy@acme.test", role: "member", status: "active", joinedAt: 1 };
  const bea = { ...amy, userId: "bea", name: "Bea", email: "bea@acme.test" };
  const cached = kind === "empty" ? [] : [{ ...bea, status: "removed" }];
  let failCheck!: (reason: unknown) => void;
  let finishCheck!: (rows: typeof cached) => void;
  const unavailable = new Promise<never>((_, reject) => { failCheck = reject; });
  const finalCheck = new Promise<typeof cached>(resolve => { finishCheck = resolve; });
  let checks = 0;
  calls.members.mockReset().mockImplementation(async (_org: string, filter: { q: string }) => {
    if (!filter.q) return [amy];
    switch (++checks) {
      case 1: return cached;
      case 2: return unavailable;
      case 3: return [bea];
      default: return finalCheck;
    }
  });
  const invalidate = () => window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["members"] } }));
  try {
    await act(() => render(h(SessionProvider, { session }, h(People, {})), root));
    await vi.waitFor(() => expect(root.textContent).toContain(amy.email));
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    if (!search) throw new Error("Missing People search");
    await act(() => { search.value = "Bea"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(root.textContent).toContain("Nobody matches"));
    await act(() => { invalidate(); });
    expect(checks).toBe(2);
    expect(root.textContent, "Cached absence must not be a People List verdict during recheck").not.toContain("Nobody matches");
    expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
    await act(() => failCheck({ code: "unavailable", message: "People lookup temporarily unavailable" }));
    await vi.waitFor(() => expect(root.textContent).toContain("People lookup temporarily unavailable"));
    expect(root.textContent).not.toContain("Nobody matches");
    await act(() => button(/^Try again$/).click());
    await vi.waitFor(() => expect(root.textContent).toContain(bea.email));
    expect(search.value).toBe("Bea");
    await act(() => { invalidate(); });
    expect(checks).toBe(4);
    expect(root.textContent).toContain(bea.email);
    await act(() => finishCheck(cached));
    await vi.waitFor(() => expect(root.textContent).toContain("Nobody matches"));
    expect(root.textContent).not.toContain(bea.email);
    expect(calls.members.mock.calls).toEqual([["org1", { q: "", role: "" }],
      ...Array.from({ length: 4 }, () => ["org1", { q: "Bea", role: "", within: "profile" }])]);
    expect(calls.patch).toEqual([]);
    expect(calls.staffing).toEqual([]);
  } finally {
    await act(() => { finishCheck(cached); render(null, root); });
    calls.members.mockReset();
  }
});

it("uses the current local Org Chart filter before any debounced member-list read", async () => {
  const { SessionProvider } = await import("./session");
  const { People } = await import("./sections/People");
  const session = {
    account: "acct", role: "member", isAdmin: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "dee", name: "Dee" }, orgs: [] }, people: [],
    nav: { section: "people", params: {} }, nameOf: (id: string) => id,
  } as unknown as Session;
  calls.directory.mockClear().mockResolvedValueOnce(people);
  calls.members.mockReset().mockResolvedValue([]);
  try {
    await act(() => render(h(SessionProvider, { session }, h(People, {})), root));
    await act(() => button(/^Org chart$/).click());
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Org chart"]')?.textContent).toContain("Cal"));
    const chart = () => root.querySelector('[aria-label="Org chart"]')?.textContent;
    const field = root.querySelector<HTMLInputElement>('input[type="search"]');
    if (!field) throw new Error("Missing chart search");
    const type = (value: string) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => button(/^Hide the .* under Amy$/).click());
    expect(chart()).not.toContain("Cal");
    await act(() => type("Cal"));
    expect(chart()).toContain("Cal");
    expect(chart()).toContain("Bea");
    expect(chart()).not.toContain("Dee");
    expect(calls.members.mock.calls).toEqual([["org1", { q: "", role: "" }]]);
    await act(() => type("Nobody like this"));
    expect(root.textContent).toContain("Nobody matches");
    await act(() => type(""));
    expect(chart()).toContain("Dee");
    expect(chart()).not.toContain("Cal");
    expect(calls.directory).toHaveBeenCalledTimes(1);
    expect(calls.patch).toEqual([]);
    expect(calls.staffing).toEqual([]);
  } finally {
    await act(() => render(null, root));
    calls.directory.mockClear();
    calls.members.mockReset();
  }
});


it.each(["empty", "unsupported"] as const)("does not present cached Network %s during a new check", async kind => {
  const { SessionProvider } = await import("./session");
  const { People } = await import("./sections/People");
  const session = {
    account: "network-fixture", role: "member", isAdmin: false, org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "dee", name: "Dee" }, orgs: [] }, people: [],
    nav: { section: "people", params: { view: "network" } }, nameOf: (id: string) => id,
  } as unknown as Session;
  const empty = { people: [], bots: [], links: [], generatedAt: 1, canManage: false, viewerUserId: "dee" };
  const cached = kind === "empty" ? empty : null;
  const previous = kind === "empty" ? "Nobody here yet" : "Network isn't available";
  let reject!: (reason: unknown) => void;
  const pending = new Promise<never>((_, fail) => { reject = fail; });
  calls.directory.mockClear().mockResolvedValueOnce(people);
  calls.members.mockReset().mockResolvedValue([]);
  calls.network.mockReset().mockResolvedValueOnce(cached).mockReturnValueOnce(pending).mockResolvedValueOnce(empty);
  try {
    await act(() => render(h(SessionProvider, { session }, h(People, {})), root));
    await vi.waitFor(() => expect(root.textContent).toContain(previous));
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await vi.waitFor(() => expect(calls.network).toHaveBeenCalledTimes(2));
    expect(root.textContent, "Cached Network absence must be hidden during a new check").not.toContain(previous);
    expect(root.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();
    await act(() => reject({ code: "unavailable", message: "Network temporarily offline" }));
    await vi.waitFor(() => expect(root.textContent).toContain("Network temporarily offline"));
    expect(root.textContent).not.toContain(previous);
    await act(() => button(/^Try again$/).click());
    await vi.waitFor(() => expect(root.textContent).toContain("Nobody here yet"));
    expect(root.textContent).not.toContain("Network temporarily offline");
    expect(calls.network.mock.calls).toEqual([["org1"], ["org1"], ["org1"]]);
    expect(calls.patch).toEqual([]);
    expect(calls.staffing).toEqual([]);
  } finally {
    await act(() => { reject(new Error("Finished synthetic network check")); render(null, root); });
    calls.directory.mockClear();
    calls.members.mockReset();
    calls.network.mockReset();
  }
});

it("narrows People to one team, says how many match, and copies the addresses shown", async () => {
  const { SessionProvider } = await import("./session");
  const { People } = await import("./sections/People");
  const session = {
    account: "team-people", role: "member", isAdmin: false,
    org: { id: "acct/org1", name: "Acme", role: "member", workspaces: [] },
    me: { user: { id: "reader", name: "Reader", email: "reader@acme.test" }, orgs: [] },
    people: [], nav: { section: "people", params: {} }, nameOf: (id: string) => id,
  } as unknown as Session;
  const member = (userId: string, name: string) => ({ userId, name, email: `${userId}@acme.test`, role: "member", status: "active", joinedAt: 1 });
  calls.members.mockReset().mockResolvedValue([member("amy", "Amy"), member("bea", "Bea"), member("cal", "Cal"), member("dee", "Dee")]);
  calls.directory.mockReset().mockResolvedValue([...people.slice(0, 3), { userId: "dee", name: "Dee", title: null, managerUserId: null, teams: [{ workspaceId: "ws2", name: "Support", role: "member", lead: false }] }]);
  const copied = vi.fn(async (_text: string) => {});
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copied } });
  const rows = () => [...root.querySelectorAll('table[aria-label="People"] tbody tr')].map((r) => r.textContent ?? "");
  try {
    await act(async () => { render(h(SessionProvider, { session }, h(People, {})), root); });
    await vi.waitFor(() => expect(rows()).toHaveLength(4));
    const team = () => root.querySelector('select[aria-label="Team"]') as HTMLSelectElement;
    await vi.waitFor(() => expect([...team().options].map((o) => o.textContent)).toEqual(["All teams", "Design", "Support"]));
    await act(async () => { team().value = "ws1"; team().dispatchEvent(new Event("change", { bubbles: true })); });
    expect(rows()).toHaveLength(2);
    expect(root.textContent).toContain("2 matching people shown");
    // Picking a team asks the portal nothing: the directory already says who is in it.
    expect(calls.members).toHaveBeenCalledTimes(1);
    await act(async () => { button(/^More actions/).click(); });
    const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.trim() === "Copy 2 email addresses");
    await act(async () => { row?.click(); });
    expect(copied).toHaveBeenCalledExactlyOnceWith("bea@acme.test, cal@acme.test");
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
