// The Board and the Portal's pages of today with a Portal of 26 December, which has never heard of a new task's own key (`clientId`),
// of the task that one was put under (`above`), or of what a form of an organisation was made from (`base`): it does what it did
// before, and refuses nothing for it. docs/dev/TESTING.md, "Old and new Minis together".
import { expect, it } from "vitest";
import type { Task } from "../src/core";
import { hasOlder, team } from "../../../tools/e2e/two-people";

it.skipIf(!hasOlder)("tasks, comments and sign-on settings are saved in an older Portal with the fields it does not know", async () => {
  const t = await team({ people: [{ name: "Asha", role: "org-admin" }], apps: ["dev.mini.teamboard"], project: "Launch", portal: "older" });
  try {
    const asha = t.of("Asha"), a = await asha.mini("dev.mini.teamboard");
    const ask = <T,>(method: string, path: string, body?: object) => a.portal.request<T>(asha.account, method, path, body);
    const add = async (title: string) => (await ask<{ task: Task }>("POST", `projects/${t.project}/tasks`, { title, clientId: `tb-${title}` })).task;
    const [one, two, three] = [await add("One"), await add("Two"), await add("Three")];
    await ask("PATCH", `tasks/${three.id}`, { index: 1, column: three.column, above: one.id, base: { column: three.column } });
    const { tasks } = await ask<{ tasks: Task[] }>("GET", `projects/${t.project}/board`);
    expect(tasks.filter((x) => x.column === one.column).sort((x, y) => x.order - y.order).map((x) => x.title)).toEqual(["One", "Three", "Two"]);
    await ask("POST", `tasks/${two.id}/comments`, { body: "On my way", clientId: "tb-said" });
    expect((await ask<{ comments: { body: string }[] }>("GET", `tasks/${two.id}/comments`)).comments.map((c) => c.body)).toEqual(["On my way"]);

    const org = t.org.split("/").pop(), form = { enabled: false, issuer: "https://idp.acme.test", clientId: "mini", authorizationEndpoint: "https://idp.acme.test/authorize", tokenEndpoint: "https://idp.acme.test/oauth/token", scopes: "openid", defaultRole: "member", jitProvisioning: true };
    await ask("PUT", `orgs/${org}/sso`, { ...form, base: { ...form, issuer: "" } });
    expect((await ask<{ sso: object }>("GET", `orgs/${org}/sso`)).sso).toMatchObject({ issuer: form.issuer, clientId: "mini" });
    const mappings = [{ group: "eng", workspaceId: t.workspace.split("/").pop(), role: "member" }];
    await ask("PUT", `orgs/${org}/idp/mappings`, { mappings, base: { mappings: [] } });
    expect(await ask("GET", `orgs/${org}/idp/mappings`)).toMatchObject({ mappings });
  } finally { await t.end(); }
}, 120_000);
