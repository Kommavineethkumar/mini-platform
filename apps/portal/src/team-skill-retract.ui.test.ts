// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ConfirmHost } from "./kitx";
import { setAccount } from "./portal";
import { Shared } from "./sections/Shared";

const fx = vi.hoisted(() => ({ retract: vi.fn(), base: "fixture", list: vi.fn(async () => [{ name: "release-guide", version: 1, body: "Fixture instructions", publishedAt: 1 }]),
  versions: vi.fn(async (): Promise<{ version: number; description: string; publishedAt: number }[]> => []), read: vi.fn() }));
vi.mock("./session", () => ({ useSession: () => ({
  account: fx.base, role: "admin", nav: { params: { tab: "skills" } },
  me: { user: { id: "viewer" } }, org: { id: "org", name: "Fixture", workspaces: [] },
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
    const search = field()!;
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
