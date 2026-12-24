// Each kind of link an app writes today, written on one computer and opened on a teammate's. The two are in the same Portal
// workspace, and each Mini has made its own id for the account in front of it (`<account>/<workspace>`). The links come from the
// apps' own writers and what the shell hands over is read by the apps' own readers, so a link that arrives and is then refused by
// its app fails here too.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { chatLink } from "../../../../apps/agent/src/core/chatLink";
import { encodeLink, linkIsHere, linkOfParams, placeOf } from "../../../../apps/canvas/src/links";
import type { ShapeId } from "../../../../apps/canvas/src/model";
import { inviteLink, invitePlaceOf, readInvite } from "../../../../apps/creative/src/invite";
import { itemLine } from "../../../../sdk/js/src/conversations";
import { LINK_NOT_YOURS, LINK_PARAMS, linkContext, placeParams } from "./openLink";

const store = vi.hoisted(() => ({
  contexts: { value: null as unknown },
  active: { value: null as unknown },
  openView: vi.fn(),
  toast: vi.fn(),
  refreshContexts: vi.fn(async () => {}),
}));
const APPS = vi.hoisted(() => new Map(["canvas", "creative", "agent", "teamboard", "portal", "notes"].map((n) => [`dev.mini.${n}`, {
  id: `dev.mini.${n}`, enabled: true, manifest: { name: n, views: [{ id: "main", outsideLinks: n === "canvas" }], entry: { ui: "ui/index.html" } },
}])));
vi.mock("./store", () => ({
  appById: { value: APPS, peek: () => APPS },
  contexts: store.contexts,
  activeContext: { peek: () => store.active.value },
  launchable: { value: [] },
  openView: store.openView,
  refreshContexts: store.refreshContexts,
  toast: store.toast,
}));
vi.mock("./layoutModeModel", () => ({ surfaceAppFor: () => undefined }));

import { openLink } from "./openUrl";

type Account = ContextsTree["accounts"][number];
/** An account in Studio (`ws_studio`, with the project Launch) as one computer has it, and in whatever else is given. */
const account = (id: string, o: { projects?: string[]; workspaces?: string[] } = {}): Account => ({
  id, portalUrl: "https://portal.example", user: { id: `u_${id}`, email: "a@example.com", name: "A" },
  orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: (o.workspaces ?? ["ws_studio"]).map((w) => ({
    id: `${id}/${w}`, name: `Name of ${w}`, role: "member", projects: (o.projects ?? ["prj_launch"]).map((p) => ({ id: p, name: `Name of ${p}`, role: "member" })),
  })) }],
}) as Account;
const HOME: Context = { workspace: "local:ws_home" };
const tree = (...accounts: Account[]): ContextsTree => ({ local: [{ id: "local:ws_home", name: "Personal" }], accounts, active: HOME });
const studio = (acct: string, project?: string): Context => ({ account: acct, org: "org_1", workspace: `${acct}/ws_studio`, ...(project ? { project } : {}) });

const SENDER = "acct_priya", READER = "acct_ben";
const shapes = ["me:1", "me:2"] as ShapeId[];
/** What each writer gives for something in Studio, or in its project Launch, on the computer where the account is `acct`. */
const LINKS: Record<string, (at: Context) => string | null> = {
  "a frame on a Canvas board": (at) => encodeLink(shapes, null, placeOf(at)),
  "a Creative invite": (at) => inviteLink("s-1a2b", invitePlaceOf(at)),
  "a chat in the Agent": (at) => (at.project ? null : chatLink("conv_0a1b", at.workspace)),
  "a shared item": (at) => itemLink({ app: "dev.mini.notes", key: "Plan.md", workspace: at.workspace, project: at.project }),
  "a task in a message": (at) => itemLine({ kind: "task", id: "tsk_1", workspace: at.workspace, project: at.project }),
  "a project in a message": (at) => itemLine({ kind: "project", id: "prj_launch", workspace: at.workspace, project: at.project }),
};
const cases = Object.entries(LINKS).flatMap(([name, write]) => [undefined, "prj_launch"].flatMap((project) => {
  const text = write(studio(SENDER, project));
  return text === null ? [] : [{ name: `${name}${project ? ", in a project" : ""}`, project, text }];
}));

const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const open = async (text: string, from?: "outside") => { openLink(text, from); await settle(); return store.openView.mock.calls.map((c) => c[0] as { appId: string; params?: Record<string, string>; context?: Context }); };
const refused = async (text: string) => {
  store.toast.mockReset();
  expect(await open(text)).toEqual([]);
  expect(store.toast.mock.calls).toEqual([[LINK_NOT_YOURS, { icon: "warn" }]]);
};
const canvas = (ws: string, prj?: string) => `mini://open?app=dev.mini.canvas&view=main&go=me:1&ws=${ws}${prj ? `&prj=${prj}` : ""}`;

beforeEach(() => {
  store.contexts.value = tree(account(READER));
  store.active.value = HOME;
  store.openView.mockReset();
  store.toast.mockReset();
  store.refreshContexts.mockClear();
});

describe("a link a teammate's Mini wrote", () => {
  it.each(cases)("opens in the reader's own copy of the workspace: $name", async ({ text, project }) => {
    const calls = await open(text);
    expect(store.toast).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.context).toEqual(studio(READER, project));
    expect(JSON.stringify(calls[0])).not.toContain(SENDER);
  });

  it.each(cases)("opens on the computer it was copied on too: $name", async ({ text, project }) => {
    store.contexts.value = tree(account(SENDER));
    expect((await open(text))[0]?.context).toEqual(studio(SENDER, project));
  });

  it("is one the Canvas and Creative then take for the place they are open in", async () => {
    for (const project of [undefined, "prj_launch"]) {
      store.openView.mockReset();
      const [board] = await open(LINKS["a frame on a Canvas board"]?.(studio(SENDER, project)) ?? "");
      const target = linkOfParams(board?.params);
      expect(target?.ids).toEqual(shapes);
      expect(target && linkIsHere(target, placeOf(board?.context))).toBe(true);
      store.openView.mockReset();
      const [session] = await open(LINKS["a Creative invite"]?.(studio(SENDER, project)) ?? "");
      expect(readInvite(session?.params)).toEqual({ session: "s-1a2b", place: invitePlaceOf(session?.context) });
    }
  });

  it("opens from another program too, only in a view that takes such links", async () => {
    expect((await open(LINKS["a frame on a Canvas board"]?.(studio(SENDER)) ?? "", "outside"))[0]?.context).toEqual(studio(READER));
    store.openView.mockReset();
    expect(await open(LINKS["a Creative invite"]?.(studio(SENDER)) ?? "", "outside")).toEqual([]);
  });
});

describe("a link for a place that is not the reader's", () => {
  it("opens nothing, in one sentence that names no workspace and does not say whether it exists", async () => {
    store.contexts.value = tree(account(READER, { workspaces: ["ws_studio", "ws_other"], projects: ["prj_other"] }));
    store.active.value = studio(READER);
    for (const text of [canvas(`${SENDER}/ws_secret`), canvas(`${SENDER}/ws_studio`, "prj_launch"), canvas("ws_secret"), ...cases.filter((c) => c.project).map((c) => c.text)]) await refused(text);
  });

  it("never takes a workspace that lives on one computer for the reader's own", async () => {
    store.contexts.value = tree(account(READER), account("acct_personal", { workspaces: ["ws_mine"] }));
    for (const ws of ["local:ws_studio", "local:ws_gone", "acct_personal/ws_studio", "acct_personal/ws_mine2", `${SENDER}/ws_mine`, "ws_mine"]) await refused(canvas(ws));
  });

  it("is not guessed from a workspace id written any other way", async () => {
    for (const ws of [`${SENDER}/x/ws_studio`, `${SENDER}//ws_studio`, "local:a/ws_studio", `${SENDER}/`, `${SENDER}/WS_STUDIO`]) await refused(canvas(ws));
  });
});

describe("a reader with two accounts in the workspace", () => {
  it("goes to the one they work in, and to the first that has the project when that one has not", () => {
    const two = tree(account("acct_1"), account("acct_2", { workspaces: ["ws_studio", "ws_else"], projects: [] }));
    const place = { workspace: `${SENDER}/ws_studio` };
    expect(linkContext(two, HOME, place)).toEqual(studio("acct_1"));
    expect(linkContext(two, studio("acct_2"), place)).toEqual(studio("acct_2"));
    expect(linkContext(two, { account: "acct_2", org: "org_1", workspace: "acct_2/ws_else" }, place)).toEqual(studio("acct_2"));
    expect(linkContext(two, studio("acct_2"), { ...place, project: "prj_launch" })).toEqual(studio("acct_1", "prj_launch"));
  });

  it("goes to the very account a link of their own names, whichever they work in", () => {
    expect(linkContext(tree(account("acct_1"), account("acct_2")), studio("acct_2"), { workspace: "acct_1/ws_studio" })).toEqual(studio("acct_1"));
  });
});

describe("a link with the Portal's own workspace id", () => {
  it("opens as one with the sender's account in front does, and the app is handed the reader's own id", async () => {
    const [call] = await open(canvas("ws_studio", "prj_launch"));
    expect(call).toMatchObject({ params: { go: "me:1", ws: `${READER}/ws_studio`, prj: "prj_launch" }, context: studio(READER, "prj_launch") });
  });
});

describe("the params that say where a link was copied", () => {
  it("are the reader's, and nothing else in them changes", () => {
    expect(placeParams("dev.mini.agent", { conversationId: "c", ws: `${SENDER}/ws_studio` }, studio(READER, "prj_launch"))).toEqual({ conversationId: "c", ws: `${READER}/ws_studio` });
    expect(placeParams("dev.mini.browser", { tab: "t" }, studio(READER))).toEqual({ tab: "t" });
    const full = placeParams("dev.mini.canvas", { go: "me:1", ws: "x/y", prj: "z" }, studio(READER, "prj_launch"));
    expect(full).toEqual({ go: "me:1", ws: `${READER}/ws_studio`, prj: "prj_launch" });
    for (const [k, v] of Object.entries(full)) expect(LINK_PARAMS["dev.mini.canvas"]?.[k]?.test(v)).toBe(true);
  });
});
