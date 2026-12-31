// @vitest-environment happy-dom
// Asking to join a workspace, with real people: each with their own Mini, one Portal between them (tools/e2e/two-people.ts). The
// one who runs the workspace is an ordinary member of the organisation, so they have no Approvals page.
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

afterEach(() => { vi.doUnmock("@mini/sdk"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("whoever runs a workspace finds on Home who asks to join it, and lets them in there", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: [{ name: "Priya", role: "admin" }, { name: "Ola", elsewhere: true }], apps: [APP] });
  const root = document.body.appendChild(document.createElement("div"));
  let leave = () => {};
  try {
    const priya = t.of("Priya"), ola = t.of("Ola");
    const [p, o] = await Promise.all([priya.mini(APP), ola.mini(APP)]);
    const opens = () => o.portal.request(ola.account, "GET", `workspaces/${t.workspace}`).then(() => true, () => false);
    expect(await opens()).toBe(false);
    const asked = await o.portal.request<{ approvers: string[] }>(ola.account, "POST", `workspaces/${t.workspace}/access-requests`, {});
    expect(asked.approvers, "Ola is told that Priya decides").toContain("Priya");

    vi.resetModules();
    vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: p }));
    const [{ render, h }, { act }, { Home }, { SessionProvider, useBoot }, { WaitingProvider }, { AnnouncementsProvider }, { ConfirmHost, ToastHost }] = await Promise.all([
      import("preact"), import("preact/test-utils"), import("./sections/Home"), import("./session"), import("./waiting"), import("./announcementsApi"), import("./kitx")]);
    leave = () => render(null, root);
    const App = () => {
      const { boot } = useBoot(priya.account, t.org, { section: "home", params: {} }, () => {});
      return boot.state !== "ready" ? null : h(SessionProvider, { session: boot.session, children: h(WaitingProvider, null, h(AnnouncementsProvider, null, h(Home, {}), h(ConfirmHost, null), h(ToastHost, null))) });
    };
    await act(async () => { render(h(App, {}), root); });
    const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name && !b.disabled);
    await until("Ola's request", () => root.textContent?.includes("Ola wants to join Studio"));
    const approve = await until("Approve", () => button("Approve", root));
    await act(async () => approve.click());
    const yes = await until("the question", () => { const d = document.querySelector('[role="dialog"], [role="alertdialog"]'); return d && button("Approve", d); });
    await act(async () => yes.click());
    await until("Ola to be in", opens);
    await until("the word that it is done", () => root.textContent?.includes("Approved Ola’s request to join Studio"));
  } finally { leave(); root.remove(); await t.end(); }
}, 90_000);
