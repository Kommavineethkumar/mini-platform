// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { clearPortalGetCache, setAccount } from "./portal";
import { Rollouts } from "./sections/Rollouts";

const must = <T,>(value: T | null | undefined, what: string): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const { request, scope } = vi.hoisted(() => ({ request: vi.fn(), scope: { account: "fixture", org: "org" } }));
vi.mock("./session", () => ({ useSession: () => ({ account: scope.account, org: { id: scope.org }, role: "approver", isOperator: false }) }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request } } }));

afterEach(() => clearPortalGetCache("fixture"));

it("starts one synthetic pilot using the current version and checked workspaces", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("fixture");
  request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { rollout: { id: "synthetic" } };
    if (path.endsWith("/workspaces")) return { workspaces: [{ id: "one", name: "One" }, { id: "two", name: "Two" }, { id: "three", name: "Three" }] };
    return { rollouts: [] };
  });
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const type = (field: HTMLInputElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(<Rollouts />, root));
    await act(() => button("Start a rollout").click());
    await vi.waitFor(() => expect(root.querySelectorAll("input[type=checkbox]")).toHaveLength(3));
    const [one, two, three] = root.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
    const [pkg, version] = root.querySelectorAll<HTMLInputElement>("input.inp");
    if (!one || !two || !three || !pkg || !version) throw new Error("Missing rollout controls");
    await act(() => { type(pkg, "fixture.app"); type(version, "1.0.0"); one.click(); });
    const start = button("Start pilot");
    await act(() => { one.click(); two.click(); three.click(); type(version, "2.0.0"); start.click(); start.click(); });
    await vi.waitFor(() => expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["fixture", "POST", "/orgs/org/rollouts", { subject: { kind: "app", id: "fixture.app" }, toVersion: "2.0.0", pilotWorkspaces: ["two", "three"] }],
    ]));
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("waits for finished rollout text and starts only the exact version and note", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("fixture");
  request.mockImplementation(async (_account, method, path) => {
    if (method === "POST") return { rollout: { id: "synthetic" } };
    if (path.endsWith("/workspaces")) return { workspaces: [{ id: "pilot", name: "Pilot" }] };
    return { rollouts: [] };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const writes = () => request.mock.calls.filter(([, method]) => method === "POST");
  const input = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const compose = (field: HTMLElement, type: string) => field.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
  try {
    await act(() => render(<Rollouts />, root));
    await act(() => button("Start a rollout")?.click());
    const pilot = await vi.waitFor(() => {
      const field = root.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (!field) throw new Error("Missing pilot checkbox");
      return field;
    });
    const [pkg, to, from] = root.querySelectorAll<HTMLInputElement>("input.inp");
    const note = must(root.querySelector<HTMLTextAreaElement>("textarea"), "note");
    await act(() => { input(pkg, "fixture.app"); input(to, "2.0.0"); input(from, "1.0.0"); pilot.click(); });
    const start = must(button("Start pilot"), "start");
    await act(() => { compose(to, "compositionstart"); input(to, "2.0.1"); start.click(); });
    expect(writes()).toEqual([]);
    expect(start.disabled).toBe(true);
    await act(() => { to.value = "2.1.0"; compose(to, "compositionend"); });
    await act(() => { compose(note, "compositionstart"); input(note, "sekkei"); start.click(); });
    expect(writes()).toEqual([]);
    await act(async () => { note.value = "設計レビュー"; compose(note, "compositionend"); });
    await act(async () => { start.click(); start.click(); });
    expect(writes()).toEqual([["fixture", "POST", "/orgs/org/rollouts", {
      subject: { kind: "app", id: "fixture.app" }, toVersion: "2.1.0", fromVersion: "1.0.0", note: "設計レビュー", pilotWorkspaces: ["pilot"],
    }]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("checks an unconfirmed pilot start without sending it again or discarding the draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("fixture");
  const existing = { id: "pilot-rollout", subject: { kind: "app", id: "fixture.app" }, fromVersion: null,
    toVersion: "2.0.0", stage: "pilot", pilots: [{ workspaceId: "other" }], history: [{ stage: "pilot", note: null }] };
  const matching = { ...existing, pilots: [{ workspaceId: "pilot" }] };
  let releaseOlder!: (rows: { rollouts: typeof existing[] }) => void;
  let releaseChecked!: (rows: { rollouts: typeof existing[] }) => void;
  const olderList = new Promise<{ rollouts: typeof existing[] }>(resolve => { releaseOlder = resolve; });
  const laterCheck = new Promise<{ rollouts: typeof existing[] }>(resolve => { releaseChecked = resolve; });
  const refresh = () => window.dispatchEvent(new CustomEvent("mini:portal.invalidate"));
  let read = 0;
  request.mockImplementation(async (account, method, path) => {
    expect(account).toBe("fixture");
    if (method === "POST") throw { status: 503, message: "Synthetic start reply lost" };
    expect(method).toBe("GET");
    if (path.endsWith("/workspaces")) return { workspaces: [{ id: "pilot", name: "Pilot" }] };
    if (++read === 1) return { rollouts: [] };
    if (read === 2) throw { status: 503, message: "Synthetic check unavailable" };
    if (read === 3) return { rollouts: [existing] };
    if (read === 4) return olderList;
    if (read === 5) return { rollouts: [matching] };
    if (read === 6) return laterCheck;
    return { rollouts: [] };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const writes = () => request.mock.calls.filter(([, method]) => method === "POST");
  try {
    await act(() => render(<Rollouts />, root));
    await act(() => button("Start a rollout")?.click());
    const pilot = await vi.waitFor(() => {
      const field = root.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (!field) throw new Error("Missing pilot checkbox");
      return field;
    });
    const [pkg, version] = root.querySelectorAll<HTMLInputElement>("input.inp");
    await act(() => {
      pkg.value = "fixture.app"; pkg.dispatchEvent(new Event("input", { bubbles: true }));
      version.value = "2.0.0"; version.dispatchEvent(new Event("input", { bubbles: true }));
      pilot.click();
    });
    const start = must(button("Start pilot"), "start");
    await act(async () => start.click());
    expect(writes()).toHaveLength(1);
    expect(start.disabled).toBe(true);
    await vi.waitFor(() => expect(button("Check rollout status")).toBeDefined());
    const check = must(button("Check rollout status"), "check");
    await act(async () => { check.click(); check.click(); });
    expect(read).toBe(2);
    await vi.waitFor(() => expect(root.textContent).toContain("Could not check the rollout list"));
    await act(async () => check.click());
    await vi.waitFor(() => expect(root.textContent).toContain("No matching pilot was found"));
    expect(root.textContent).not.toContain("A matching pilot is visible");
    await act(() => { refresh(); });
    expect(read).toBe(4);
    await act(async () => check.click());
    await vi.waitFor(() => expect(root.textContent).toContain("A matching pilot is visible"));
    expect(root.textContent).toContain("This does not confirm which request created it.");
    expect(root.textContent).toContain("fixture.app · 2.0.0");
    expect(root.textContent).not.toContain("No visible rollouts");
    await act(async () => { releaseOlder({ rollouts: [] }); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(root.textContent, "An older rollout read must not erase a checked pilot").toContain("fixture.app · 2.0.0");

    await act(() => check.click());
    expect(read).toBe(6);
    await act(() => { refresh(); });
    await vi.waitFor(() => expect(root.textContent).toContain("No visible rollouts"));
    await act(async () => { releaseChecked({ rollouts: [matching] }); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(root.textContent).toContain("No visible rollouts");
    expect(root.textContent).not.toContain("fixture.app · 2.0.0");
    expect([pkg.value, version.value, pilot.checked]).toEqual(["fixture.app", "2.0.0", true]);
    expect(writes()).toHaveLength(1);
    expect(request.mock.calls.filter(([, method, route]) => method === "GET" && route === "/orgs/org/rollouts")).toHaveLength(7);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("retires the pilot form synchronously on Cancel and resets it when the organization changes", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("fixture");
  request.mockImplementation(async (_account, method, route) => {
    if (method === "POST") return { rollout: { id: "synthetic" } };
    if (route.endsWith("/workspaces")) return { workspaces: [{ id: "pilot", name: "Pilot" }] };
    return { rollouts: [] };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const mustButton = (label: string) => {
    const found = button(label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const prepare = async () => {
    await act(() => mustButton("Start a rollout").click());
    const pilot = await vi.waitFor(() => {
      const field = root.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (!field) throw new Error("Missing pilot checkbox");
      return field;
    });
    const [pkg, version] = root.querySelectorAll<HTMLInputElement>("input.inp");
    if (!pkg || !version) throw new Error("Missing pilot fields");
    await act(() => {
      pkg.value = "fixture.app"; pkg.dispatchEvent(new Event("input", { bubbles: true }));
      version.value = "1.1.0"; version.dispatchEvent(new Event("input", { bubbles: true }));
      pilot.click();
    });
    return mustButton("Start pilot");
  };
  try {
    await act(() => render(<Rollouts />, root));
    const cancelled = await prepare();
    await act(() => { mustButton("Cancel").click(); cancelled.click(); });
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
    await prepare();
    scope.org = "another";
    await act(() => render(<Rollouts />, root));
    expect(button("Start a rollout")).toBeTruthy();
    expect(button("Start pilot")).toBeUndefined();
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
  } finally {
    await act(() => render(null, root));
    root.remove();
    scope.org = "org";
    setAccount("");
    request.mockReset();
  }
});

it("reports the exact latest pilot note even if clicked before repaint", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount("fixture");
  request.mockImplementation(async (_account, method) => method === "POST" ? {} : { rollouts: [{
    id: "rollout", subject: { kind: "app", id: "fixture.app" }, toVersion: "2.0.0",
    stage: "pilot", pilots: [{ workspaceId: "one", name: "One" }], history: [],
  }] });
  try {
    await act(() => render(<Rollouts />, root));
    await vi.waitFor(() => expect(root.querySelector("textarea")).not.toBeNull());
    const note = root.querySelector("textarea");
    const pass = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Report pass");
    if (!note || !pass) throw new Error("Expected the rollout note field and Report pass button");
    await act(() => {
      note.value = "Verified the keyboard flow";
      note.dispatchEvent(new Event("input", { bubbles: true }));
      pass.click();
    });
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["fixture", "POST", "/rollouts/rollout/checks", { workspaceId: "one", ok: true, note: "Verified the keyboard flow" }],
    ]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("retires only unavailable pilot selections during a rollout draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let workspaces = [{ id: "one", name: "One" }, { id: "two", name: "Two" }];
  request.mockImplementation(async (_account, method, route) => {
    if (method === "POST") return { rollout: { id: "synthetic" } };
    return route.endsWith("/workspaces") ? { workspaces } : { rollouts: [] };
  });
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const pilots = () => [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const writes = () => request.mock.calls.filter(([, method]) => method === "POST");
  setAccount("fixture");
  try {
    await act(() => render(<Rollouts />, root));
    await act(() => button("Start a rollout").click());
    await vi.waitFor(() => expect(pilots()).toHaveLength(2));
    const [pkg, version, prior] = root.querySelectorAll<HTMLInputElement>("input.inp");
    const note = root.querySelector<HTMLTextAreaElement>("textarea");
    if (!pkg || !version || !prior || !note) throw new Error("Missing rollout draft controls");
    await act(() => {
      type(pkg, "fixture.app"); type(version, "2.0.0"); type(prior, "1.4.0"); type(note, "Keyboard rehearsal");
      for (const pilot of pilots()) pilot.click();
    });
    expect(button("Start pilot").disabled).toBe(false);
    workspaces = [workspaces[1]];
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(pilots()).toHaveLength(1));
    expect(button("Start pilot").disabled).toBe(true);
    await act(() => button("Start pilot").click());
    expect(writes()).toEqual([]);
    expect(root.textContent).toContain("A selected pilot workspace is no longer available.");
    const recover = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Remove unavailable pilots")
      ?? button("Reset pilot workspaces");
    await act(() => recover.click());
    expect(pilots()[0]?.checked, "Still available pilot should remain checked").toBe(true);
    const restoredWorkspaces = [{ id: "one", name: "One" }, ...workspaces];
    workspaces = restoredWorkspaces;
    await act(() => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(pilots()).toHaveLength(2));
    expect(pilots().map(pilot => pilot.checked)).toEqual([false, true]);
    expect(writes()).toEqual([]);
    expect([pkg.value, version.value, prior.value, note.value]).toEqual(["fixture.app", "2.0.0", "1.4.0", "Keyboard rehearsal"]);
    await act(() => button("Start pilot").click());
    expect(writes()).toEqual([["fixture", "POST", "/orgs/org/rollouts", {
      subject: { kind: "app", id: "fixture.app" }, toVersion: "2.0.0", fromVersion: "1.4.0", note: "Keyboard rehearsal", pilotWorkspaces: ["two"],
    }]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("does not start a rollout while the selected pilot roster is refreshing or failed", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const roster = { workspaces: [{ id: "one", name: "Pilot" }] };
  let fail = (): void => {};
  const held = new Promise<never>((_resolve, reject) => { fail = () => reject(new Error("Fixture roster failed")); });
  let response: typeof roster | Promise<never> = roster;
  request.mockImplementation(async (_account, method, route) => {
    if (method === "POST") return { rollout: { id: "synthetic" } };
    return route.endsWith("/workspaces") ? response : { rollouts: [] };
  });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  setAccount("fixture");
  try {
    await act(() => render(<Rollouts />, root));
    await act(() => button("Start a rollout")?.click());
    const pilot = await vi.waitFor(() => {
      const field = root.querySelector<HTMLInputElement>("input[type=checkbox]");
      if (!field) throw new Error("Missing pilot checkbox");
      return field;
    });
    const [pkg, version] = root.querySelectorAll<HTMLInputElement>("input.inp");
    if (!pkg || !version) throw new Error("Missing rollout draft controls");
    await act(() => {
      pkg.value = "fixture.app"; pkg.dispatchEvent(new Event("input", { bubbles: true }));
      version.value = "2.0.0"; version.dispatchEvent(new Event("input", { bubbles: true }));
      pilot.click();
    });
    const start = button("Start pilot");
    if (!start) throw new Error("Missing Start pilot");
    expect(start.disabled).toBe(false);
    response = held;
    try {
      await act(() => {
        window.dispatchEvent(new CustomEvent("mini:portal.invalidate"));
        start.click();
      });
      expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([]);
      expect(start.disabled).toBe(true);
    } finally {
      await act(async () => { fail(); await held.catch(() => undefined); });
    }
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture roster failed"));
    expect(start.disabled).toBe(true);
    await act(() => start.click());
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([]);
    response = roster;
    await act(() => button("Try again")?.click());
    await vi.waitFor(() => expect(start.disabled).toBe(false));
    expect(pilot.checked).toBe(true);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    request.mockReset();
  }
});

it("distinguishes same-title pilots without exposing their IDs or losing selection on reorder", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const original = [
    { id: "internal_d1", name: "Design", slug: "product-design" },
    { id: "internal_d2", name: "Design", slug: "studio-design" },
    { id: "internal_s2", name: "Studio", slug: "" },
    { id: "internal_s1", name: "Studio", slug: "" },
    { id: "internal_solo", name: "Operations", slug: "operations-short" },
  ];
  let workspaces = original;
  request.mockImplementation(async (_account, method, route) => {
    expect(method).toBe("GET");
    return route.endsWith("/workspaces") ? { workspaces } : { rollouts: [] };
  });
  const controls = () => Array.from(root.querySelectorAll<HTMLInputElement>('fieldset input[type="checkbox"]'));
  const names = () => controls().map(input => input.labels?.[0]?.textContent?.trim());
  const selected = () => controls().filter(input => input.checked).map(input => input.labels?.[0]?.textContent?.trim());
  setAccount("fixture");
  try {
    await act(async () => render(<Rollouts />, root));
    const start = [...root.querySelectorAll("button")].find(b => b.textContent === "Start a rollout");
    if (!start) throw new Error("Missing rollout setup");
    await act(async () => { start.click(); });
    await vi.waitFor(() => expect(controls()).toHaveLength(5));
    const expected = ["Design (product-design)", "Design (studio-design)", "Studio (workspace 2 of 2)", "Studio (workspace 1 of 2)", "Operations"];
    expect(names()).toEqual(expected);
    expect(root.textContent).not.toContain("internal_");
    await act(async () => { controls()[1]?.click(); controls()[2]?.click(); });
    expect(selected()).toEqual([expected[1], expected[2]]);
    workspaces = [...original].reverse();
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(names()).toEqual([...expected].reverse()));
    expect(selected()).toEqual([expected[2], expected[1]]);
    expect(root.textContent).not.toContain("internal_");
    expect(request.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  } finally {
    await act(async () => render(null, root));
    root.remove(); setAccount(""); request.mockReset();
  }
});
