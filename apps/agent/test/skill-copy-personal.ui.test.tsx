// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillInfo } from "../src/core/types";
import { SkillKeepActions } from "../src/ui/controllerSkillKeep";
import { SkillMore, SkillReader } from "../src/ui/SkillKeep";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); document.body.innerHTML = ""; });

const TEAM_SKILL: SkillInfo = {
  id: "team:org_acme:release-notes",
  name: "release-notes",
  description: "Draft release notes for Acme",
  source: "team:org_acme",
  scope: "org",
  shadowed: false,
  state: "on",
};

const OWN_SKILL: SkillInfo = {
  id: "profile:my-notes",
  name: "my-notes",
  description: "My own skill",
  source: "profile",
  shadowed: false,
  state: "on",
};

describe("Team skill Copy to Personal in Agent", () => {
  it("shows Copy to Personal in More menu for team skills only and forwards body to shell", async () => {
    const copySkillToPersonal = vi.fn();
    const peekSkill = vi.fn(async () => ({ ...TEAM_SKILL, body: "1. Check commits.\n2. Summarise." }));
    let state: Record<string, unknown> = { skills: [TEAM_SKILL, OWN_SKILL], skillsSheet: { open: true } };
    const platform = { peekSkill, copySkillToPersonal } as never;
    const skillKeep = new SkillKeepActions({
      platform,
      getState: () => state as never,
      set: (p) => { state = { ...state, ...p }; },
      isDisposed: () => false,
      context: () => ({ workspace: "acct/ws" }),
      loadSkills: async () => {},
    });
    const c = { platform, skillKeep, openSkillEdit: vi.fn(), askResetSkill: vi.fn() } as never;

    await act(async () => { render(<SkillMore c={c} skill={TEAM_SKILL} disabled={false} />, root); });
    const moreBtn = root.querySelector<HTMLButtonElement>('button[aria-label="More for /release-notes"]')!;
    await act(async () => { moreBtn.click(); });
    const copyItem = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.includes("Copy to Personal…")) as HTMLElement | undefined;
    expect(copyItem).toBeTruthy();

    await act(async () => { copyItem!.click(); });
    expect(peekSkill).toHaveBeenCalledWith(TEAM_SKILL.id, { workspace: "acct/ws" });
    expect(copySkillToPersonal).toHaveBeenCalledWith({
      name: "release-notes",
      description: "Draft release notes for Acme",
      body: "1. Check commits.\n2. Summarise.",
      from: "your team (org_acme)",
    });

    // Personal skill does not show Copy to Personal
    render(null, root);
    await act(async () => { render(<SkillMore c={c} skill={OWN_SKILL} origin="own" disabled={false} />, root); });
    const ownMore = root.querySelector<HTMLButtonElement>('button[aria-label="More for /my-notes"]')!;
    await act(async () => { ownMore.click(); });
    expect([...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent?.includes("Copy to Personal"))).toBe(false);
  });

  it("offers Copy to Personal directly inside SkillReader for team skills", async () => {
    const copySkillToPersonal = vi.fn();
    let state: Record<string, unknown> = { skills: [TEAM_SKILL], skillsSheet: { open: true } };
    const platform = { copySkillToPersonal } as never;
    const skillKeep = new SkillKeepActions({
      platform,
      getState: () => state as never,
      set: (p) => { state = { ...state, ...p }; },
      isDisposed: () => false,
      context: () => ({ workspace: "acct/ws" }),
      loadSkills: async () => {},
    });
    const c = { platform, skillKeep } as never;
    const loaded = { ...TEAM_SKILL, body: "1. Read diff." };

    await act(async () => {
      render(<SkillReader c={c} skill={TEAM_SKILL} read={{ id: TEAM_SKILL.id, name: TEAM_SKILL.name, skill: loaded }} />, root);
    });
    const btn = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Copy to Personal…");
    expect(btn).toBeTruthy();
    await act(async () => { btn!.click(); });
    expect(copySkillToPersonal).toHaveBeenCalledWith({
      name: "release-notes",
      description: "Draft release notes for Acme",
      body: "1. Read diff.",
      from: "your team (org_acme)",
    });
  });
});
