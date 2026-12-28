// Live cards on personal Canvas boards for Builder apps and Creative sessions, against the real Builder and Creative workers.
import { createTestHost } from "@mini/sdk/testing";
import { describe, expect, it } from "vitest";
import builderWorker from "../../builder/src/worker";
import creativeWorker from "../../creative/src/worker";
import { cardFor } from "../src/projectCards";
import { findThings, offeredKinds, READS, readThings } from "../src/thingReads";
import type { BoxShape, DocOp, ShapeId } from "../src/model";
import { openThing, splitThings, thingFace, thingKey, thingOf, type Thing } from "../src/things";

const HERE = { workspace: "ws_1" };
const CANVAS_ACTOR = { kind: "app" as const, appId: "dev.mini.canvas" };
const NOW = Date.now();

describe("Canvas live cards for Builder apps and Creative sessions", () => {
  it("reads live Builder app status and Creative session summaries on personal boards", async () => {
    const builderHost = createTestHost({ actor: CANVAS_ACTOR });
    const created = await builderHost.run<{ draftId: string; name: string }>(
      builderWorker,
      "builder.draft.create.v1",
      { name: "Release tracker", prompt: "Track release milestones and launch readiness" },
      { actor: { kind: "user" } },
    );

    const creativeHost = createTestHost({ actor: CANVAS_ACTOR });
    creativeHost.kv.set("collab/v1/p/sessions/e/sess_q3", {
      value: { title: "Q3 Launch Plan", kind: "brainstorm", by: { id: "me", name: "Secret Host" }, at: NOW - 3_600_000 },
      seq: 1,
      by: "me",
      at: NOW - 3_600_000,
    });
    creativeHost.kv.set("collab/v1/p/s.sess_q3/e/c1", {
      value: { t: "card", text: "Ship fast", lane: "decided", by: { id: "me", name: "Secret Host" }, at: NOW - 1_000 },
      seq: 2,
      by: "me",
      at: NOW - 1_000,
    });

    const offered = new Set([READS.app, READS.session]);
    const ask = async (action: string, input: object) => {
      if (action === READS.app) return builderHost.run(builderWorker, "builder.apps.list.v1", input as never, { actor: CANVAS_ACTOR });
      if (action === READS.session) return creativeHost.run(creativeWorker, "creative.sessions.cards.v1", input as never, { actor: CANVAS_ACTOR });
      throw new Error(`Unexpected action ${action}`);
    };

    const foundApps = await findThings("app", "Release", { here: HERE, offered, now: NOW, ask });
    expect(foundApps.rows).toHaveLength(1);
    expect(foundApps.rows[0]?.thing).toMatchObject({ kind: "app", id: created.draftId, title: "Release tracker" });

    const foundSessions = await findThings("session", "Q3", { here: HERE, offered, now: NOW, ask });
    expect(foundSessions.rows).toHaveLength(1);
    expect(foundSessions.rows[0]?.thing).toMatchObject({ kind: "session", id: "sess_q3", title: "Q3 Launch Plan" });
    expect(JSON.stringify(foundSessions)).not.toContain("Secret Host");

    const appThing: Thing = { kind: "app", id: created.draftId, title: "Old name", place: HERE };
    const sessionThing: Thing = { kind: "session", id: "sess_q3", title: "Old session", place: HERE };
    const goneApp: Thing = { kind: "app", id: "prj_gone", title: "Deleted app", place: HERE };

    const states = await readThings([appThing, sessionThing, goneApp], { here: HERE, offered, now: NOW, ask });
    const appState = states.get(thingKey(appThing));
    const sessionState = states.get(thingKey(sessionThing));
    const goneState = states.get(thingKey(goneApp));

    expect(appState).toMatchObject({ is: "known", title: "Release tracker", state: "Draft" });
    expect(sessionState).toMatchObject({ is: "known", title: "Q3 Launch Plan", state: "Earlier" });
    expect(sessionState?.is === "known" && sessionState.line).toContain("Brainstorm");
    expect(sessionState?.is === "known" && sessionState.line).toContain("1 decided");
    expect(goneState).toEqual({ is: "gone" });

    expect(openThing(appThing, offered)).toEqual({ app: "dev.mini.builder", view: "main", params: { project: created.draftId } });
    expect(openThing(sessionThing, offered)).toEqual({ app: "dev.mini.creative", view: "main", params: { session: "sess_q3" } });
    expect(thingFace(appThing, appState, offered)).toMatchObject({ title: "Release tracker", app: "Builder", gone: false });
  });

  it("degrades cleanly when Builder or Creative is absent, turned off, or on a shared board", async () => {
    const appThing: Thing = { kind: "app", id: "prj_1", title: "Budget", place: HERE };
    const sessionThing: Thing = { kind: "session", id: "sess_1", title: "Retro", place: HERE };

    // Missing apps: never calls ask and marks each card clearly as off or not installed.
    const states = await readThings([appThing, sessionThing], { here: HERE, offered: new Set(), now: NOW });
    expect(states.get(thingKey(appThing))).toEqual({ is: "unread", why: "Builder is off or not installed", off: true });
    expect(states.get(thingKey(sessionThing))).toEqual({ is: "unread", why: "Creative is off or not installed", off: true });

    // Shared boards never offer Builder apps or Creative sessions, and strip them to plain boxes.
    expect(offeredKinds(new Set([READS.app, READS.session, READS.task]), true)).toEqual(["task", "record"]);
    const shared = { workspace: "ws_1", project: "p1" };
    for (const thing of [appThing, sessionThing]) {
      const shape: BoxShape = { kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 240, h: 112, rot: 0, fill: "neutral", stroke: "neutral", text: thing.title, thing };
      const ops: DocOp[] = [{ op: "create", id: "c:1" as ShapeId, shape }];
      expect(splitThings(ops, shared)[0]).not.toHaveProperty("shape.thing");
      expect(thingOf(shape, true)).toBeNull();
      expect(thingOf(shape, false)).toEqual(thing);
    }

    // Project board cards upgrade Builder app: rows and Creative session rows to live cards.
    expect(cardFor({ app: "dev.mini.builder", appName: "Builder", kind: "item", id: "app:prj_1", title: "Budget" }, HERE).thing)
      .toEqual({ kind: "app", id: "prj_1", title: "Budget", place: HERE });
    expect(cardFor({ app: "dev.mini.creative", appName: "Creative", kind: "session", id: "sess_1", title: "Retro" }, HERE).thing)
      .toEqual({ kind: "session", id: "sess_1", title: "Retro", place: HERE });
  });

  it("enforces privacy boundaries on creative.sessions.cards.v1", async () => {
    const host = createTestHost();
    // Agents and third-party apps are always refused.
    await expect(
      host.run(creativeWorker, "creative.sessions.cards.v1", {}, { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      host.run(creativeWorker, "creative.sessions.cards.v1", {}, { actor: { kind: "app", appId: "dev.mini.recipes" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    // Team workspaces are always refused with conflict.
    await expect(
      host.run(creativeWorker, "creative.sessions.cards.v1", {}, { actor: CANVAS_ACTOR, context: { account: "acc", org: "org", workspace: "ws_team" } }),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
