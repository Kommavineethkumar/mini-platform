// "All your projects' check-ins in one page" against a real Portal and host (tools/e2e/two-people.ts), driven by a real browser in
// Mini's own shell when CHROME is set: the projects this person can see and no others, and a press that opens one where it lives.
import { expect, it } from "vitest";
import { team } from "../../../tools/e2e/two-people";
import { closedProjects, latestOf, readProjects } from "../src/across";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard";
const words = (done: string, next: string, blockers: string) => `## Completed\n${done || "None"}\n\n## Up next\n${next || "None"}\n\n## Blockers\n${blockers || "None"}`;

it.skipIf(!process.env.MINI_E2E_BINARY)("lists what each person can see, and opens a project of another workspace", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD], project: "Website" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const second = (await t.admin("POST", `/orgs/${t.org}/workspaces`, { name: "Growth" })).workspace.id as string;
    await t.admin("POST", `/workspaces/${second}/members`, { userId: asha.id, role: "member" });
    const add = async (name: string, ws = t.workspace, who = [asha]) => {
      const id = (await t.admin("POST", `/workspaces/${ws}/projects`, { name })).project.id as string;
      for (const p of who) await t.admin("POST", `/projects/${id}/members`, { userId: p.id, role: "member" });
      return id;
    };
    const mobile = await add("Mobile app", t.workspace, [asha, ben]), launch = await add("Spring launch in Lisbon, Porto and three more cities we have yet to agree on", second), empty = await add("Hiring", second), old = await add("Old site");
    await t.admin("PATCH", `/projects/${old}`, { status: "archived" });
    await asha.call("POST", `/accounts/${asha.account}/refresh`, {});
    const a = await asha.mini(APP), b = await ben.mini(APP);
    const write = (m: typeof a, account: string, id: string, health: string, body: string) => m.portal.request(account, "POST", `projects/${id}/updates`, { health, body, syncProjectHealth: false });
    await write(b, ben.account, t.project!, "on_track", words("- Shipped the new sign-up form\n- Fixed the menu on phones\n- Wrote the help page", "- The pricing page", ""));
    await write(b, ben.account, mobile, "off_track", words("", "- Move the server to the new region before the certificate runs out", "- Waiting on keys from the vendor\n- Legal review"));
    await write(a, asha.account, launch, "at_risk", words("- Booked the venue", "- Send the invitations", "- The budget for catering is not agreed"));

    const seen = async (m: typeof a, account: string) => readProjects(await m.portal.request(account, "GET", "me"), t.org).map(p => p.name);
    expect(await seen(b, ben.account)).toEqual(["Mobile app", "Old site", "Website"]); // nothing of the workspace he is not in
    expect(await seen(a, asha.account)).toHaveLength(5);
    expect(closedProjects(await a.portal.request(asha.account, "GET", `workspaces/${t.workspace}/projects`))).toEqual([old]);
    expect(latestOf(((await a.portal.request(asha.account, "GET", `projects/${mobile}/updates?limit=20`)) as { updates: never[] }).updates)?.health).toBe("off_track");
    await expect(b.portal.request(ben.account, "GET", `projects/${empty}/updates?limit=20`)).rejects.toThrow();

    if (!process.env.CHROME) return;
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
    try {
      await asha.call("PUT", `/apps/${APP}/settings`, { labsAcrossProjects: true });
      for (const [name, width, scheme] of [["wide", 1180, "light"], ["dark", 1180, "dark"], ["narrow", 420, "light"], ["narrow-dark", 420, "dark"]] as const) {
        const page = await browser.newPage({ viewport: { width: 1180, height: 1000 }, colorScheme: scheme });
        page.setDefaultTimeout(20_000);
        await page.goto(asha.url);
        await page.getByRole("button", { name: "Check-ins", exact: true }).first().click();
        const frame = async () => { for (;;) { const f = page.frames().find(x => !x.isDetached() && x.url().includes(`/apps/${APP}/`)); if (f) return f; await page.waitForTimeout(100); } };
        const f = await frame();
        await f.getByRole("tab", { name: "All projects" }).click();
        await f.getByText("4 projects: 1 off track, 1 at risk, 1 quiet, 1 on track.").waitFor();
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForTimeout(700);
        if (process.env.MINI_SHOTS) await page.screenshot({ path: `${process.env.MINI_SHOTS}/across-${name}.png` });
        expect(await f.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        if (name === "wide") {
          await f.getByRole("button", { name: /^Spring launch/ }).focus();
          await page.keyboard.press("Enter");
          for (let i = 0; i < 100 && (await asha.call("GET", "/contexts")).active.project !== launch; i++) await page.waitForTimeout(100);
          expect((await asha.call("GET", "/contexts")).active).toMatchObject({ project: launch, workspace: `${asha.account}/${second}` });
          await page.waitForTimeout(1500);
          if (process.env.MINI_SHOTS) await page.screenshot({ path: `${process.env.MINI_SHOTS}/across-opened.png` });
        }
        await page.close();
      }
    } finally { await browser.close(); }
  } finally { await t.end(); }
}, 240_000);
