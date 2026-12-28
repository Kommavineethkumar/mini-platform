// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KvLike } from "../src/core/persist";
import { makeScreen, readyFound } from "../src/core/ready/launcher";
import { findStarters, useStarter } from "../src/core/ready/use";
import { openStarters, type StarterKept } from "../src/core/starters";
import {
  draftFromStarterKept,
  isTeamStarterId,
  openTeamStarters,
  starterAppId,
  TEAM_STARTER_GROUP,
  teamEntry,
  teamId,
  type TeamStarterHost,
} from "../src/core/teamStarters";
import { bootFixtureConfig } from "../src/core/workshop";
import { LocalWorkshopStore, PortalWorkshopStore, type WorkshopStore } from "../src/core/workshopStore";
import { Workshop } from "../src/ui/Workshop";
import { projectKey, projectRows, PROJECTS_KEY } from "../src/widgets";

function memoryKv(): KvLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => {
      data.set(k, v);
    },
  };
}

const SAMPLE_KEPT: StarterKept = {
  html: "<!doctype html><html><head><title>Incident Log</title></head><body><main><h1>Incident Log</h1><p>Track incidents.</p></main></body></html>",
  header: {
    name: "Incident Log",
    description: "Track production incidents and owners.",
    icon: "checklist",
    permissions: ["storage.kv"],
  },
  plan: "APP: Incident Log\nFOR: Track production incidents and owners.\nVIEWS: Incidents\nFEATURES: Add and filter incidents",
};

function mockPortalHost(kv: KvLike) {
  const rows = new Map<string, {
    id: string;
    name: string;
    about: string;
    icon: string;
    has: string[];
    version: number;
    at: number;
    appId?: string;
    by: string;
    mine: boolean;
    canEdit: boolean;
    html: string;
    header: StarterKept["header"];
    plan: string;
  }>();
  let nextId = 1;
  let offline = false, refusal = 0;

  const request = vi.fn(async (method: string, path: string, body?: unknown) => {
    if (offline) throw new Error("Network offline");
    if (refusal) throw Object.assign(new Error("Not available."), { status: refusal });
    if (method === "GET" && path.endsWith("/builder-starters")) {
      return {
        starters: [...rows.values()].map(({ html: _h, header: _hd, plan: _p, ...summary }) => summary),
        canPublish: true,
        canManage: true,
      };
    }
    if (method === "POST" && path.endsWith("/builder-starters")) {
      const b = body as Record<string, unknown>;
      const id = typeof b.id === "string" ? b.id : `st-${nextId++}`;
      const prev = rows.get(id);
      const entry = {
        id,
        name: String(b.name || "Untitled"),
        about: String(b.about || ""),
        icon: String(b.icon || "window"),
        has: Array.isArray(b.has) ? (b.has as string[]) : [],
        version: prev ? prev.version + 1 : 1,
        at: Date.now(),
        ...(typeof b.appId === "string" ? { appId: b.appId } : {}),
        by: "Asha",
        mine: true,
        canEdit: true,
        html: String(b.html || ""),
        header: b.header as StarterKept["header"],
        plan: String(b.plan || ""),
      };
      rows.set(id, entry);
      const { html: _h, header: _hd, plan: _p, ...summary } = entry;
      return { starter: summary };
    }
    const match = /\/builder-starters\/([^/?]+)$/.exec(path);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const found = rows.get(id);
      if (!found) throw new Error("Starter not found");
      if (method === "GET") return { starter: found };
      if (method === "PATCH") {
        const b = body as Record<string, unknown>;
        if (typeof b.name === "string") found.name = b.name;
        if (typeof b.about === "string") found.about = b.about;
        const { html: _h, header: _hd, plan: _p, ...summary } = found;
        return { starter: summary };
      }
      if (method === "DELETE") {
        rows.delete(id);
        return { ok: true };
      }
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });

  const host: TeamStarterHost = {
    where: () => ({ account: "acct-1", org: "org-1", label: "Acme Ops" }),
    request,
    kv,
  };
  return { host, request, rows, setOffline: (v: boolean) => { offline = v; }, refuseWith: (status: number) => { refusal = status; } };
}

describe("teamStarters core & offline cache", () => {
  it("publishes, lists, reads, updates, removes, and falls back to offline cache", async () => {
    const kv = memoryKv();
    const { host, setOffline } = mockPortalHost(kv);
    const book = openTeamStarters(host);

    expect(book.available()).toBe(true);
    expect(book.orgLabel()).toBe("Acme Ops");

    const published = await book.publish(SAMPLE_KEPT, {
      name: "Incident Log",
      about: "Track production incidents.",
      appId: starterAppId({ id: "st-1", name: "Incident Log" }, "acme"),
    });
    expect(published.version).toBe(1);
    expect(published.name).toBe("Incident Log");

    const feed = await book.feed();
    expect(feed.starters).toHaveLength(1);
    expect(feed.canPublish).toBe(true);
    expect(feed.stale).toBeUndefined();

    const full = await book.read(published.id);
    expect(full.header.name).toBe("Incident Log");
    expect(full.html).toContain("Incident Log");

    // Offline fallback reads cached feed and cached starter page
    setOffline(true);
    const cachedFeed = await book.feed();
    expect(cachedFeed.stale).toBe(true);
    expect(cachedFeed.starters).toHaveLength(1);
    const cachedPage = await book.read(published.id);
    expect(cachedPage.header.name).toBe("Incident Log");

    // Back online: rename and remove
    setOffline(false);
    const renamed = await book.say(published.id, { name: "Ops Incidents", about: "Shared ops tracker" });
    expect(renamed.name).toBe("Ops Incidents");

    const entry = teamEntry(renamed);
    expect(entry.group).toBe(TEAM_STARTER_GROUP);
    expect(isTeamStarterId(entry.id)).toBe(true);
    expect(teamId(entry.id)).toBe(published.id);

    await book.remove(published.id);
    expect((await book.feed()).starters).toHaveLength(0);
  });

  it("a starter goes out and comes in without its build plan", async () => {
    const kv = memoryKv(), { host, request, rows } = mockPortalHost(kv), book = openTeamStarters(host);
    const row = await book.publish(SAMPLE_KEPT, { about: "Incidents" });
    expect(JSON.stringify(request.mock.calls)).not.toContain("FEATURES");
    const there = rows.get(row.id);
    if (there) there.plan = SAMPLE_KEPT.plan;
    expect((await book.read(row.id)).plan).toBe("");
    expect(JSON.stringify([...kv.data])).not.toContain("FEATURES");
    const made = await useStarter(kv, { starter: teamEntry(row).id }, book);
    expect(JSON.stringify(await kv.get(projectKey(made.draftId)))).not.toContain("FEATURES");
    // The person's own starter keeps it.
    const own = openStarters(memoryKv()), mine = await own.keep(SAMPLE_KEPT, { about: "" });
    expect((await own.read(mine.id)).plan).toBe(SAMPLE_KEPT.plan);
  });

  it.each([401, 403, 404])("answered with %i, the list and the pages kept for offline are let go", async (status) => {
    const kv = memoryKv(), { host, setOffline, refuseWith } = mockPortalHost(kv), book = openTeamStarters(host);
    const one = await book.publish(SAMPLE_KEPT, { about: "One" }), two = await book.publish(SAMPLE_KEPT, { about: "Two" });
    await book.feed(); await book.read(one.id); await book.read(two.id);
    refuseWith(status);
    await expect(book.read(one.id)).rejects.toThrow("Not available.");
    setOffline(true);
    await expect(book.read(one.id)).rejects.toThrow("offline");
    expect((await book.read(two.id)).header.name).toBe("Incident Log");
    setOffline(false);
    expect(await book.feed()).toEqual({ starters: [], canPublish: false, canManage: false });
    setOffline(true);
    expect((await book.feed()).starters).toEqual([]);
    await expect(book.read(two.id)).rejects.toThrow("offline");
  });

  it("a starter that left the list is let go with its page", async () => {
    const kv = memoryKv(), { host, setOffline, rows } = mockPortalHost(kv), book = openTeamStarters(host);
    const row = await book.publish(SAMPLE_KEPT, { about: "One" });
    await book.feed(); await book.read(row.id);
    rows.delete(row.id);
    await book.feed();
    setOffline(true);
    await expect(book.read(row.id)).rejects.toThrow("offline");
  });

  it("integrates org starters into findStarters, useStarter, and launcher screens", async () => {
    const kv = memoryKv();
    const { host } = mockPortalHost(kv);
    const book = openTeamStarters(host);
    const row = await book.publish(SAMPLE_KEPT, {
      name: "Incident Log",
      about: "Track production incidents.",
    });

    const found = await findStarters(kv, { find: "incident" }, book);
    expect(found.starters.some((s) => s.starterId === teamEntry(row).id && s.group === TEAM_STARTER_GROUP)).toBe(true);

    const screen = makeScreen({ query: "incident" }, [], [row]);
    expect(JSON.stringify(screen)).toContain("Incident Log");
    expect(JSON.stringify(screen)).toContain(teamEntry(row).id);

    const search = readyFound({ screen: "list", items: [] }, "incident", [], [row]);
    expect(JSON.stringify(search)).toContain("Incident Log");
    expect(JSON.stringify(search)).toContain("Shared starter");

    const made = await useStarter(kv, { starter: teamEntry(row).id }, book);
    expect(made.name).toBe("Incident Log");
    expect(projectRows(await kv.get(PROJECTS_KEY)).some((r) => r.id === made.draftId)).toBe(true);
    expect(await kv.get(projectKey(made.draftId))).toBeTruthy();
  });

  it("builds a freezeable Draft from a StarterKept via draftFromStarterKept", async () => {
    const draft = await draftFromStarterKept(SAMPLE_KEPT, { id: "dev.mini.app.incident-log", version: "1.2.0" });
    expect(draft.id).toBe("dev.mini.app.incident-log");
    expect(draft.version).toBe("1.2.0");
    expect(draft.app?.html).toContain("Incident Log");
  });
});

describe("Workshop org starter feed", () => {
  let root: HTMLElement;

  function respondFromFixture(frame: HTMLIFrameElement) {
    const doc = new DOMParser().parseFromString(frame.srcdoc, "text/html");
    const cfg = doc.getElementById("cfg")?.textContent;
    const channel = /"(\d+(?:-\d+){3})"\);<\/script>/.exec(frame.srcdoc)?.[1];
    if (!cfg || !channel) throw new Error("Fixture configuration missing");
    const api = bootFixtureConfig(JSON.parse(cfg));
    const reply = (data: object) =>
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frame.contentWindow,
          origin: "null",
          data: { miniPreview: 1, channel, payload: JSON.stringify(data) },
        }),
      );
    Object.defineProperty(frame, "contentWindow", {
      value: {
        async postMessage(cmd: { action: string; input: unknown; id: number; channel: string }) {
          try {
            reply({ type: "reply", id: cmd.id, ok: true, output: await api.run(cmd.action, cmd.input) });
          } catch (e) {
            reply({ type: "reply", id: cmd.id, ok: false, error: { code: "worker_error", message: String(e) } });
          }
        },
      },
    });
    queueMicrotask(() => reply({ type: "ready" }));
  }

  function respondFromSmoke(frame: HTMLIFrameElement) {
    const channel = /"(\d+(?:-\d+){3})"/.exec(frame.srcdoc)?.[1];
    if (!channel) throw new Error("Smoke channel missing");
    const fakeWin = {};
    Object.defineProperty(frame, "contentWindow", { value: fakeWin });
    queueMicrotask(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin as Window,
          origin: "null",
          data: {
            miniPreview: 1,
            channel,
            payload: JSON.stringify({
              type: "smoke-report",
              errors: [],
              warnings: [],
              pressed: ["Add"],
              skipped: [],
              filled: 0,
              saved: {},
            }),
          },
        }),
      );
    });
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.append(root);
    const append = document.body.append.bind(document.body);
    vi.spyOn(document.body, "append").mockImplementation((...nodes) => {
      append(...nodes);
      for (const node of nodes) {
        if (node instanceof HTMLIFrameElement && node.title === "Workshop fixture") respondFromFixture(node);
        if (node instanceof HTMLIFrameElement && node.title === "Smoke run") respondFromSmoke(node);
      }
    });
  });

  afterEach(() => {
    render(null, root);
    root.remove();
    vi.restoreAllMocks();
  });

  const settle = async () => {
    for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it("loads local kept starters into LocalWorkshopStore.starters() and submits an org starter from Workshop UI", async () => {
    const kv = memoryKv();
    await openStarters(kv).keep(SAMPLE_KEPT, { about: "Track production incidents." });

    const store = await LocalWorkshopStore.open({
      kv,
      me: { id: "u-asha", name: "Asha", role: "member" },
      roster: { "u-asha": "member" },
      names: { "u-asha": "Asha" },
    });
    const starters = await store.starters();
    expect(starters.some((s) => s.kind === "org-starter" && s.title === "Incident Log")).toBe(true);
    expect(starters.some((s) => s.kind === "template")).toBe(true);

    await act(async () => {
      render(h(Workshop, { store: store as WorkshopStore }), root);
    });
    await settle();

    // Org starter appears first in the Workshop starter list
    expect(root.textContent).toContain("Incident Log");
    const tryBtn = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Try it on sample data"));
    expect(tryBtn).toBeTruthy();
    await act(async () => { tryBtn!.click(); });
    await settle();

    const submitBtn = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Submit for review"));
    expect(submitBtn).toBeTruthy();
    expect(submitBtn!.disabled).toBe(false);
    await act(async () => { submitBtn!.click(); });
    await settle();

    const submitted = await store.mine();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].name).toBe("Incident Log");
  });

  it("fetches organisation starters from Portal in PortalWorkshopStore.starters()", async () => {
    const kv = memoryKv();
    const { host } = mockPortalHost(kv);
    const book = openTeamStarters(host);
    await book.publish(SAMPLE_KEPT, { name: "Incident Log", about: "Shared incident log." });

    const portalStore = new PortalWorkshopStore(
      host.request,
      { account: "acct-1", orgId: "org-1", projectId: "proj-1" },
      { id: "u-asha", name: "Asha", role: "member" },
    );
    const starters = await portalStore.starters();
    expect(starters[0].kind).toBe("org-starter");
    expect(starters[0].title).toBe("Incident Log");
    expect(starters.some((s) => s.kind === "template")).toBe(true);
  });
});
