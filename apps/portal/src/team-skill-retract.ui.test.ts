// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { setAccount } from "./portal";
import { Shared } from "./sections/Shared";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const fx = vi.hoisted(() => ({ workspaces: [] as { id: string; name: string; role: string; projects: never[] }[], retract: vi.fn(), base: "fixture", list: vi.fn(async () => [{ name: "release-guide", version: 1, body: "Fixture instructions", publishedAt: 1 }]),
  versions: vi.fn(async (): Promise<{ version: number; description: string; publishedAt: number }[]> => []), read: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.base, role: "admin", nav: { params: { tab: "skills" } },
  me: { user: { id: "viewer" } }, org: { id: "org", name: "Fixture", workspaces: fx.workspaces },
}), useLive: () => {} }));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  scopedSkills: fx.list,
  scopedSkillVersions: fx.versions,
  scopedSkill: fx.read,
  retractScopedSkill: fx.retract,
}));
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
  .find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
const need = (label: string) => {
  const found = button(label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
};

it.each(["closed", "another account", "current"] as const)("only retracts from the current skill review (%s)", async scenario => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount(fx.base);
  try {
    await act(() => render([h(Shared, {}), h(ConfirmHost, {})], root));
    const row = () => [...root.querySelectorAll<HTMLButtonElement>(".portal-rowbtn")].find(b => b.textContent?.includes("release-guide"));
    await vi.waitFor(() => expect(row()).toBeDefined());
    await act(() => row()?.click());
    await act(() => need("Retract").click());
    await vi.waitFor(() => expect(button("Retract skill")?.disabled).toBe(false));
    const confirm = need("Retract skill");
    if (scenario === "closed") await act(() => render(h(ConfirmHost, {}), root));
    await act(async () => {
      if (scenario === "another account") setAccount("different-account");
      confirm.click();
    });
    if (scenario === "current") expect(fx.retract).toHaveBeenCalledExactlyOnceWith("org", { kind: "org" }, "release-guide");
    else expect(fx.retract).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.retract.mockReset();
  }
});

it("keeps a current team skills filter clearable when the refreshed list becomes short", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const skill = (name: string) => ({ name, version: 1, body: "Fixture instructions", publishedAt: 1 });
  const guide = skill("release-guide");
  fx.list.mockClear().mockResolvedValueOnce([guide, ...Array.from({ length: 6 }, (_, i) => skill(`fixture-skill-${i}`))])
    .mockResolvedValueOnce([guide]);
  setAccount(fx.base);
  const field = () => root.querySelector<HTMLInputElement>('input[placeholder="Search skills"]');
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  try {
    await act(() => render(h(Shared, {}), root));
    await vi.waitFor(() => expect(field()).not.toBeNull());
    const search = must(field(), "skills search");
    await act(() => type(search, "fixture-skill-0"));
    expect(root.textContent).toContain("fixture-skill-0");
    expect(root.textContent).not.toContain("release-guide");
    await act(async () => { window.dispatchEvent(new Event("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(root.textContent).toContain("No skills match"));
    expect(field()).toBe(search);
    expect(search.value).toBe("fixture-skill-0");
    await act(() => type(search, ""));
    expect(root.textContent).toContain("release-guide");
    expect(root.textContent).not.toContain("No skills match");
    expect(field()).toBeNull();
    expect(fx.list.mock.calls).toEqual([["org", { kind: "org" }], ["org", { kind: "org" }]]);
    expect(fx.retract).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.list.mockClear();
  }
});


it("keeps a historical skill body and Copy tied to the exact selected version", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const skill = (version: number, body: string) => ({ name: "release-guide", version, body, publishedAt: 1, description: "Fixture" });
  const first = skill(1, "Exact first instructions");
  const second = skill(2, "Exact second instructions");
  let finish!: (v: typeof first) => void;
  const held = new Promise<typeof first>(resolve => { finish = resolve; });
  fx.list.mockClear().mockResolvedValueOnce([skill(3, "Exact current instructions")]);
  fx.versions.mockReset().mockResolvedValue([3, 2, 1].map(version => ({ version, description: `Revision ${version}`, publishedAt: 1 })));
  fx.read.mockReset().mockResolvedValueOnce(first).mockReturnValueOnce(held).mockResolvedValueOnce(second);
  setAccount(fx.base);
  const pick = (version: number) => {
    const row = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Versions"] button')].find(b => b.textContent?.startsWith(`v${version}`));
    if (!row) throw new Error(`Missing history row ${version}`);
    return act(() => row.click());
  };
  try {
    await act(() => render(h(Shared, {}), root));
    const skillRow = () => [...root.querySelectorAll<HTMLButtonElement>("button.portal-rowbtn")].find(b => b.textContent?.includes("release-guide"));
    await vi.waitFor(() => expect(skillRow()).toBeDefined());
    await act(() => skillRow()?.click());
    await vi.waitFor(() => expect(root.querySelectorAll('[aria-label="Versions"] button')).toHaveLength(3));
    await pick(1);
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Instructions, version 1"]')?.textContent).toBe(first.body));
    await pick(2);
    expect(root.textContent, "Skill history must not label an earlier body as the pending version").not.toContain(first.body);
    expect(button("Copy")).toBeUndefined();
    await act(() => finish(first));
    await vi.waitFor(() => expect(root.textContent).toContain("Portal did not return the selected skill version."));
    expect(root.textContent).not.toContain(first.body);
    expect(button("Copy")).toBeUndefined();
    await act(() => need("Try again").click());
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Instructions, version 2"]')?.textContent).toBe(second.body));
    expect(button("Copy")).toBeDefined();
    expect(fx.read.mock.calls).toEqual([[ "org", { kind: "org" }, "release-guide", 1 ],
      [ "org", { kind: "org" }, "release-guide", 2 ], [ "org", { kind: "org" }, "release-guide", 2 ]]);
    expect(fx.retract).not.toHaveBeenCalled();
  } finally {
    finish(first);
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.list.mockClear();
    fx.versions.mockReset().mockResolvedValue([]);
    fx.read.mockReset();
  }
});

it("keeps a chosen historical skill revision through a same-skill publication", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const skill = (version: number) => ({ name: "release-guide", version, body: `Guide instructions v${version}`, publishedAt: 1 });
  let latest = 3;
  fx.list.mockClear().mockImplementation(async () => [skill(latest)]);
  fx.versions.mockReset().mockImplementation(async () => Array.from({ length: latest }, (_, i) =>
    ({ version: latest - i, description: `Revision ${latest - i}`, publishedAt: 1 })));
  fx.read.mockReset().mockResolvedValue(skill(1));
  setAccount(fx.base);
  const row = (version: number) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Versions"] button')]
    .find(b => b.textContent?.startsWith(`v${version}Revision`));
  const shown = (version: number) => root.querySelector(`[aria-label="Instructions, version ${version}"]`)?.textContent;
  const publishElsewhere = async (version: number) => {
    latest = version;
    await act(async () => { window.dispatchEvent(new Event("mini:portal.invalidate")); });
    await vi.waitFor(() => expect(row(version)).toBeDefined());
  };
  try {
    await act(() => render(h(Shared, {}), root));
    const open = await vi.waitFor(() => {
      const btn = root.querySelector<HTMLButtonElement>("button.portal-rowbtn");
      if (!btn) throw new Error("Missing skill row");
      return btn;
    });
    await act(() => open.click());
    await vi.waitFor(() => expect(row(1)).toBeDefined());
    expect(shown(3)).toBe(skill(3).body);
    await act(() => row(1)!.click());
    await vi.waitFor(() => expect(shown(1)).toBe(skill(1).body));
    await publishElsewhere(4);
    expect(shown(1), "A teammate publication must not replace the explicitly selected instructions").toBe(skill(1).body);
    expect(shown(4)).toBeUndefined();
    expect(row(1)?.getAttribute("aria-pressed")).toBe("true");
    expect(root.textContent).toContain("Agents use v4");
    expect(button("Copy")).toBeDefined();
    await act(() => row(4)!.click());
    expect(shown(4)).toBe(skill(4).body);
    await publishElsewhere(5);
    expect(shown(5)).toBe(skill(5).body);
    // The original selection and the existing invalidation recheck both read only that exact revision.
    expect(fx.read.mock.calls).toEqual(Array.from({ length: 2 }, () => ["org", { kind: "org" }, "release-guide", 1]));
    expect(fx.retract).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.list.mockReset().mockResolvedValue([skill(1)]);
    fx.versions.mockReset().mockResolvedValue([]);
    fx.read.mockReset();
  }
});

it("never shows the skills of the place before as those of the one that was picked", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  setAccount(fx.base);
  fx.workspaces = [{ id: "ws1", name: "Studio", role: "admin", projects: [] }];
  const rows = () => root.querySelectorAll(".portal-rowbtn").length;
  try {
    await act(() => render(h(Shared, {}), root));
    await vi.waitFor(() => expect(rows()).toBe(1));
    fx.list.mockRejectedValue(Object.assign(new Error("The portal is restarting."), { code: "internal", status: 503 }));
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="radio"], button')].find(b => b.textContent === "Workspace")?.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("The portal is restarting."));
    expect(rows()).toBe(0);
  } finally {
    await act(() => render(null, root));
    root.remove();
    setAccount("");
    fx.workspaces = [];
    fx.list.mockReset();
  }
});
