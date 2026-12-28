// 16-subset loose-coupling, privacy, chaos, and end-to-end contract suite across Agent, Canvas, Creative, and Builder.
// Proves every one of the 2^4 = 16 installation subsets works cleanly without crashes, silent failures, or leaked private state.
import { createTestHost } from "@mini/sdk/testing";
import { readWorkBlueprint } from "@mini/sdk";
import { agentIdea, ideaNeeds } from "@mini/types";
import { describe, expect, it, vi } from "vitest";
import { sendBotToAgent } from "../../builder/src/core/botImport";
import { readPromptArrival } from "../../builder/src/core/handoff";
import { COLOR_SETS, newKit, withColors } from "../../builder/src/core/kitMake";
import { canvasShelf, localKitShelf, resilientKitShelf } from "../../builder/src/core/kitShelf";
import builderWorker from "../../builder/src/worker";
import { AGENT_KEY as CANVAS_AGENT_KEY } from "../../canvas/src/agentBoards";
import { extractFlowBlueprint } from "../../canvas/src/flowBlueprint";
import { readBoardArrival } from "../../canvas/src/handoff";
import { buildTree, isBox, type BoxShape, type Connector, type Doc, type ShapeId } from "../../canvas/src/model";
import { offeredKinds, readThings } from "../../canvas/src/thingReads";
import { thingKey, type Thing } from "../../canvas/src/things";
import canvasWorker from "../../canvas/src/worker";
import { AGENT_KEY as CREATIVE_AGENT_KEY } from "../../creative/src/agentSessions";
import { sendAskAgent, sessionAskAgent } from "../../creative/src/askAgent";
import { Refused, SOURCES as CREATIVE_SOURCES } from "../../creative/src/bringSources";
import { sessionBlueprint, toCanvas } from "../../creative/src/handoff";
import { discoverKitPalette } from "../../creative/src/kitPalette";
import creativeWorker from "../../creative/src/worker";
import { openAppView } from "../src/ui/common";
import agentWorker from "../src/worker";

type AppKey = "agent" | "canvas" | "creative" | "builder";
const APP_IDS: Record<AppKey, string> = {
  agent: "dev.mini.agent",
  canvas: "dev.mini.canvas",
  creative: "dev.mini.creative",
  builder: "dev.mini.builder",
};

const ALL_SUBSETS: ReadonlyArray<ReadonlySet<AppKey>> = Array.from({ length: 16 }, (_, mask) => {
  const s = new Set<AppKey>();
  if (mask & 1) s.add("agent");
  if (mask & 2) s.add("canvas");
  if (mask & 4) s.add("creative");
  if (mask & 8) s.add("builder");
  return s;
});

const SAMPLE_BOT_PACK = JSON.stringify({
  schema: "mini.bot-pack/v2",
  exportedAt: 1700000000000,
  bots: [
    {
      title: "Studio Helper",
      slug: "studio-helper",
      mode: "ask",
      instructions: "Keep project boards and sessions aligned.",
      triggers: [{ id: "t1", kind: "schedule", label: "Hourly", scheduleHint: "every 1 hour", prompt: "Check open items." }],
    },
  ],
});

function notFound(action: string) {
  return Object.assign(new Error(`No installed app provides ${action}.`), { code: "not_found" });
}

/** Build a simulated Mini host containing ONLY the apps in `present`. */
function makeSubsetHost(present: ReadonlySet<AppKey>) {
  const agentHost = createTestHost();
  const canvasHost = createTestHost();
  const creativeHost = createTestHost();
  const builderHost = createTestHost();

  const installedIds = [...present].map((k) => APP_IDS[k]);
  const installedList = installedIds.map((id) => ({ id, enabled: true }));

  const offeredActions = new Set<string>();
  if (present.has("agent")) {
    offeredActions.add("agent.setups.overview.v1");
    offeredActions.add("agent.bot.import.v1");
  }
  if (present.has("canvas")) {
    offeredActions.add("canvas.kit.list.v1");
    offeredActions.add("canvas.kit.save.v1");
    offeredActions.add("canvas.kit.use.v1");
    offeredActions.add("canvas.kit.remove.v1");
    offeredActions.add("canvas.boards.cards.v1");
  }
  if (present.has("creative")) {
    offeredActions.add("creative.sessions.cards.v1");
  }
  if (present.has("builder")) {
    offeredActions.add("builder.apps.list.v1");
    offeredActions.add("builder.kit.list.v1");
    offeredActions.add("builder.kit.create.v1");
    offeredActions.add("builder.kit.undo.v1");
  }

  const invokeAs = async (callerApp: string, action: string, input: unknown) => {
    const actor = { kind: "app" as const, appId: callerApp };
    if (action.startsWith("agent.")) {
      if (!present.has("agent")) throw notFound(action);
      return agentHost.run(agentWorker, action as never, input as never, { actor });
    }
    if (action.startsWith("canvas.")) {
      if (!present.has("canvas")) throw notFound(action);
      return canvasHost.run(canvasWorker, action as never, input as never, { actor });
    }
    if (action.startsWith("creative.")) {
      if (!present.has("creative")) throw notFound(action);
      return creativeHost.run(creativeWorker, action as never, input as never, { actor });
    }
    if (action.startsWith("builder.")) {
      if (!present.has("builder")) throw notFound(action);
      return builderHost.run(builderWorker, action as never, input as never, { actor });
    }
    throw notFound(action);
  };

  return { agentHost, canvasHost, creativeHost, builderHost, installedIds, installedList, offeredActions, invokeAs };
}

describe("16-subset loose-coupling matrix across Agent, Canvas, Creative, and Builder", () => {
  it("works cleanly across all 16 combinations of installed vs absent apps", async () => {
    expect(ALL_SUBSETS).toHaveLength(16);

    for (const subset of ALL_SUBSETS) {
      const label = [...subset].sort().join("+") || "none";
      const mesh = makeSubsetHost(subset);

      // Seed one sample item inside whichever apps are present in this subset.
      let draftId = "prj_missing";
      if (subset.has("builder")) {
        const created = await mesh.builderHost.run<{ draftId: string }>(
          builderWorker,
          "builder.draft.create.v1",
          { name: "Launch Tracker", prompt: "Track launch readiness" },
          { actor: { kind: "user" } },
        );
        draftId = created.draftId;
      }
      if (subset.has("creative")) {
        mesh.creativeHost.kv.set("collab/v1/p/sessions/e/sess_1", {
          value: { title: "Launch Retro", kind: "review", by: { id: "me", name: "Hidden Name" }, at: Date.now() - 1000 },
          seq: 1,
          by: "me",
          at: Date.now() - 1000,
        });
      }
      const harbor = COLOR_SETS.find((c) => c.name === "Harbor")?.colors ?? {};
      const kit = withColors(newKit("Harbor Studio", "sub1"), harbor);
      if (subset.has("canvas")) {
        await mesh.canvasHost.run(canvasWorker, "canvas.kit.save.v1", { kit, use: true }, { actor: { kind: "user" } });
      } else if (subset.has("builder")) {
        await mesh.builderHost.run(builderWorker, "builder.kit.create.v1", { name: "Harbor Studio", palette: "Harbor", use: true }, { actor: { kind: "user" } });
      }

      // 1. Agent checks: cross-app ideas gating & openAppView availability checks.
      if (subset.has("agent")) {
        const ideaBoard = agentIdea("session-to-board");
        const ideaApp = agentIdea("session-to-app");
        const ideaSetup = agentIdea("board-to-setup");
        expect(ideaBoard && ideaNeeds(ideaBoard, mesh.installedIds) === undefined, label).toBe(subset.has("creative") && subset.has("canvas"));
        expect(ideaApp && ideaNeeds(ideaApp, mesh.installedIds) === undefined, label).toBe(subset.has("creative") && subset.has("builder"));
        expect(ideaSetup && ideaNeeds(ideaSetup, mesh.installedIds) === undefined, label).toBe(subset.has("canvas") && subset.has("builder"));

        for (const peer of ["canvas", "creative", "builder"] as const) {
          const toasts: string[] = [];
          const opened: unknown[] = [];
          const ok = await openAppView(
            {
              mini: {
                request: async () => mesh.installedList,
                ui: { openView: (spec: unknown) => opened.push(spec), toast: (t: string) => toasts.push(t), toastError: (t: string) => toasts.push(t) },
              },
            } as never,
            { id: APP_IDS[peer], name: peer },
            { view: "main" },
          );
          expect(ok, `${label} -> ${peer}`).toBe(subset.has(peer));
          expect(opened.length, `${label} open ${peer}`).toBe(subset.has(peer) ? 1 : 0);
          if (!subset.has(peer)) expect(toasts[0], `${label} toast ${peer}`).toContain("not installed");
        }
      }

      // 2. Canvas checks: live cards for Builder & Creative work when present, degrade cleanly when absent, and stay off shared boards.
      if (subset.has("canvas")) {
        const personalKinds = offeredKinds(mesh.offeredActions, false);
        expect(personalKinds.includes("app"), `${label} canvas offers app`).toBe(subset.has("builder"));
        expect(personalKinds.includes("session"), `${label} canvas offers session`).toBe(subset.has("creative"));
        expect(personalKinds.includes("work"), `${label} canvas offers work`).toBe(subset.has("agent"));
        // A record of a team's app is for all of them to see, and needs none of these apps.
        expect(offeredKinds(mesh.offeredActions, true), `${label} shared canvas`).toEqual(["record"]);

        const here = { workspace: "ws_1" };
        const appCard: Thing = { kind: "app", id: draftId, title: "Launch Tracker", place: here };
        const sessCard: Thing = { kind: "session", id: "sess_1", title: "Launch Retro", place: here };
        const states = await readThings([appCard, sessCard], {
          here,
          offered: mesh.offeredActions,
          now: Date.now(),
          ask: (action, input) => mesh.invokeAs(APP_IDS.canvas, action, input),
        });
        expect(states.get(thingKey(appCard))?.is, `${label} app card`).toBe(subset.has("builder") ? "known" : "unread");
        expect(states.get(thingKey(sessCard))?.is, `${label} session card`).toBe(subset.has("creative") ? "known" : "unread");
      }

      // 3. Creative checks: kit palette discovery fallback, Ask Agent fallback, and BringIn sources.
      if (subset.has("creative")) {
        const palette = await discoverKitPalette((action, input) => mesh.invokeAs(APP_IDS.creative, action, input));
        expect(palette !== null, `${label} creative kit palette`).toBe(subset.has("canvas") || subset.has("builder"));

        const askOutcome = await sendAskAgent(
          sessionAskAgent({ session: "sess_1", title: "Launch Retro", kind: "review" }, { lanes: [], cards: 0, votes: 0 }, false, "2026-12-26"),
          {
            send: async () => (subset.has("agent") ? { ok: true, status: "ok", handler: APP_IDS.agent } : { ok: false, status: "none", handler: null }),
          },
        );
        expect(askOutcome.ok, `${label} creative askAgent`).toBe(subset.has("agent"));

        const bringHost = {
          actions: async () => ({ actions: [...mesh.offeredActions].map((id) => ({ id })) }),
          invoke: async (action: string, input: unknown) => ({ status: "ok", output: await mesh.invokeAs(APP_IDS.creative, action, input) }),
        };
        const appsSource = CREATIVE_SOURCES.find((s) => s.id === "apps");
        const boardsSource = CREATIVE_SOURCES.find((s) => s.id === "boards");
        expect(appsSource && boardsSource).toBeTruthy();
        if (appsSource) {
          if (subset.has("builder")) {
            const appsRes = await appsSource.read(bringHost, "", () => true, Date.now());
            expect(appsRes.found.length, `${label} bring apps`).toBeGreaterThanOrEqual(1);
          } else {
            await expect(appsSource.read(bringHost, "", () => true, Date.now()), `${label} bring apps absent`).rejects.toBeInstanceOf(Refused);
          }
        }
        if (boardsSource) {
          if (subset.has("canvas")) {
            const boardsRes = await boardsSource.read(bringHost, "", () => true, Date.now());
            expect(Array.isArray(boardsRes.found), `${label} bring boards`).toBe(true);
          } else {
            await expect(boardsSource.read(bringHost, "", () => true, Date.now()), `${label} bring boards absent`).rejects.toBeInstanceOf(Refused);
          }
        }
      }

      // 4. Builder checks: resilientKitShelf works with or without Canvas, and sendBotToAgent degrades cleanly without Agent.
      if (subset.has("builder")) {
        const mem = new Map<string, unknown>();
        const shelf = resilientKitShelf(
          canvasShelf((action, input) => mesh.invokeAs(APP_IDS.builder, action, input)),
          localKitShelf({ get: async (k) => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v); } }),
        );
        const orchard = COLOR_SETS.find((c) => c.name === "Orchard")?.colors ?? {};
        const savedKit = withColors(newKit("Subset Kit", "sub2"), orchard);
        await shelf.save(savedKit, true);
        const listed = await shelf.list();
        expect(listed.kits.some((k) => k.name === "Subset Kit"), `${label} builder kit shelf`).toBe(true);

        const botRes = await sendBotToAgent(SAMPLE_BOT_PACK, {
          invoke: (action, input) => mesh.invokeAs(APP_IDS.builder, action, input),
        });
        expect(botRes.ok, `${label} builder bot import`).toBe(subset.has("agent"));
        if (!subset.has("agent")) {
          expect(!botRes.ok && botRes.fallback, `${label} bot fallback`).toBe("download");
        }
      }
    }
  });
});

describe("Chaos, malformed payloads, and strict privacy boundaries", () => {
  it("drops or clamps hostile blueprints, invalid kitIds, oversized notes, and broken bot packs", async () => {
    expect(readWorkBlueprint({ v: 99, source: "canvas", title: "Bad" })).toBeNull();
    expect(readWorkBlueprint({ v: 1, source: "unknown", title: "Bad" })).toBeNull();

    const oversized = readWorkBlueprint({
      v: 1,
      source: "canvas",
      title: `  Title\u0000with\u0007control ${"x".repeat(200)}`,
      stages: Array.from({ length: 50 }, (_, i) => ({ label: `Stage ${i}` })),
      extraEvilField: "dropped",
    });
    expect(oversized).not.toBeNull();
    expect([...(oversized?.title ?? "")].some((c) => c.charCodeAt(0) < 0x20)).toBe(false);
    expect((oversized?.stages?.length ?? 0)).toBeLessThanOrEqual(8);
    expect(oversized).not.toHaveProperty("extraEvilField");

    // Malformed blueprint on hand-off degrades smoothly to plain-text prompt arrival in Builder.
    const arrived = readPromptArrival(
      { handoff: { v: 1, id: "abcd1234", at: 1000, from: "canvas", title: "Flow", prefill: "Make tracker", blueprint: { bogus: true } } },
      1200,
    );
    expect(arrived?.ok).toBe(true);
    expect(arrived?.ok && arrived.value.blueprint).toBeUndefined();

    // Invalid kitId is dropped on Creative -> Canvas hand-off and Canvas BoardArrival, and rejected by canvas.kit.use.v1.
    const handoffBad = toCanvas({ session: "s1", title: "Ideas", kind: "brainstorm" }, { lanes: [], cards: 0, votes: 0 }, false, "abcd1234", 1000, undefined, "../evil\nkit");
    expect(handoffBad.handoff.kitId).toBeUndefined();
    const handoffGood = toCanvas({ session: "s1", title: "Ideas", kind: "brainstorm" }, { lanes: [], cards: 0, votes: 0 }, false, "abcd1234", 1000, undefined, "harbor-1");
    expect(handoffGood.handoff.kitId).toBe("harbor-1");
    const canvasArr = readBoardArrival(
      { handoff: { v: 1, id: "abcd1234", at: 1000, from: "creative", title: "Ideas", groups: [{ title: "Ideas", items: ["One"] }], kitId: "bad\u0000id" } },
      1200,
    );
    expect(canvasArr?.ok).toBe(true);
    expect(canvasArr?.ok && canvasArr.value.kitId).toBeUndefined();

    const canvasHost = createTestHost();
    await expect(canvasHost.run(canvasWorker, "canvas.kit.use.v1", { id: "bad\nid" }, { actor: { kind: "user" } })).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(
      canvasHost.run(
        canvasWorker,
        "canvas.notes.add.v1",
        { notes: Array.from({ length: 21 }, (_, i) => `Note ${i}`) },
        { actor: { kind: "user" } },
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });

    // Broken bot JSON never invokes Agent.
    const invoke = vi.fn();
    expect(await sendBotToAgent("{broken", { invoke })).toMatchObject({ ok: false, fallback: "fix" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("enforces privacy boundaries across team workspaces, opt-in gates, hidden shapes, veiled votes, and untrusted actors", async () => {
    const teamCtx = { account: "acc_team", org: "org_1", workspace: "ws_team" };
    const agentActor = { kind: "agent" as const, appId: APP_IDS.agent, runId: "r1" };
    const otherApp = { kind: "app" as const, appId: "dev.mini.recipes" };

    const canvasHost = createTestHost();
    const creativeHost = createTestHost();

    // Shared data on Canvas & Creative never leaks team workspace data.
    expect(await canvasHost.run(canvasWorker, "shared.data.host.v1", { set: "boards" }, { context: teamCtx })).toEqual({ rows: [] });
    expect(await creativeHost.run(creativeWorker, "shared.data.host.v1", { set: "sessions" }, { context: teamCtx })).toEqual({ rows: [] });
    expect(await creativeHost.run(creativeWorker, "shared.data.host.v1", { set: "outcomes" }, { context: teamCtx })).toEqual({ rows: [] });

    // Opt-in gates off by default refuse Agent with forbidden.
    await expect(canvasHost.run(canvasWorker, "canvas.boards.list.v1", {}, { actor: agentActor })).rejects.toMatchObject({ code: "forbidden" });
    await expect(creativeHost.run(creativeWorker, "creative.sessions.find.v1", {}, { actor: agentActor })).rejects.toMatchObject({ code: "forbidden" });

    // Team workspaces always refuse personal-only actions with conflict.
    await expect(
      canvasHost.run(canvasWorker, "canvas.boards.list.v1", {}, { actor: agentActor, settings: { [CANVAS_AGENT_KEY]: true }, context: teamCtx }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      canvasHost.run(canvasWorker, "canvas.boards.cards.v1", {}, { actor: { kind: "app", appId: APP_IDS.creative }, context: teamCtx }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      creativeHost.run(creativeWorker, "creative.sessions.find.v1", {}, { actor: agentActor, settings: { [CREATIVE_AGENT_KEY]: true }, context: teamCtx }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      creativeHost.run(creativeWorker, "creative.sessions.cards.v1", {}, { actor: { kind: "app", appId: APP_IDS.canvas }, context: teamCtx }),
    ).rejects.toMatchObject({ code: "conflict" });

    // Untrusted actors refused on UI-only card lists and kit removal.
    await expect(canvasHost.run(canvasWorker, "canvas.boards.cards.v1", {}, { actor: otherApp })).rejects.toMatchObject({ code: "forbidden" });
    await expect(creativeHost.run(creativeWorker, "creative.sessions.cards.v1", {}, { actor: otherApp })).rejects.toMatchObject({ code: "forbidden" });
    await expect(canvasHost.run(canvasWorker, "canvas.kit.remove.v1", { id: "kit-1" }, { actor: otherApp })).rejects.toMatchObject({ code: "forbidden" });

    // Hidden Canvas shapes stay out of flow blueprints.
    const doc: Doc = new Map<ShapeId, BoxShape | Connector>([
      ["a:1", { kind: "rect", parent: { id: "root", pos: "a0" }, x: 0, y: 0, w: 160, h: 80, rot: 0, fill: "neutral", stroke: "neutral", text: "Visible step" }],
      ["a:2", { kind: "rect", parent: { id: "root", pos: "a1" }, x: 240, y: 0, w: 160, h: 80, rot: 0, fill: "neutral", stroke: "neutral", text: "Review step" }],
      ["a:3", { kind: "rect", parent: { id: "root", pos: "a2" }, x: 480, y: 0, w: 160, h: 80, rot: 0, fill: "neutral", stroke: "neutral", text: "Secret hidden step", hidden: true }],
      ["a:4", { kind: "connector", parent: { id: "root", pos: "a3" }, from: { shape: "a:1", side: "right" }, to: { shape: "a:2", side: "left" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" }],
    ]);
    const bp = extractFlowBlueprint(
      {
        doc,
        tree: buildTree(doc),
        bounds: (id) => {
          const s = doc.get(id);
          return isBox(s) ? { x: s.x, y: s.y, w: s.w, h: s.h } : undefined;
        },
      },
      [...doc.keys()],
      "Flow",
    );
    expect(JSON.stringify(bp)).toContain("Visible step");
    expect(JSON.stringify(bp)).not.toContain("Secret hidden step");

    // Veiled Creative session strips author names and hidden vote counts in sessionBlueprint.
    const secretAuthor = { id: "u1", name: "TopSecretAuthor" };
    const veiledBp = sessionBlueprint(
      { session: "s_v", title: "Secret Retro", kind: "brainstorm" },
      {
        lanes: [
          {
            lane: { id: "decided", title: "Decided", add: "Add", hint: "" },
            cards: [{ id: "c1", card: { t: "card", text: "Adopt weekly demos", lane: "decided", by: secretAuthor, at: 1 }, votes: 7, mine: false, voters: [secretAuthor.id] }],
          },
        ],
        cards: 1,
        votes: 7,
      },
      true,
    );
    expect(JSON.stringify(veiledBp)).toContain("Adopt weekly demos");
    expect(JSON.stringify(veiledBp)).not.toContain("TopSecretAuthor");
  });
});

describe("End-to-end 4-app workflow and full undo chain", () => {
  it("runs Creative -> Canvas -> Builder -> Agent end-to-end and undoes every undoable step cleanly", async () => {
    const creativeHost = createTestHost();
    const canvasHost = createTestHost();
    const builderHost = createTestHost();
    const agentHost = createTestHost();
    const agentActor = { kind: "agent" as const, appId: APP_IDS.agent, runId: "r-e2e" };
    const creativeOpts = { actor: agentActor, settings: { [CREATIVE_AGENT_KEY]: true } };
    const canvasOpts = { actor: agentActor, settings: { [CANVAS_AGENT_KEY]: true } };

    // 1. Start a Creative build session, add a card, reword it, and synthesize it.
    const started = await creativeHost.run<{ session: { id: string }; undo: { action: string; input: unknown } }>(
      creativeWorker,
      "creative.session.start.v1",
      { title: "Q4 Release Build", kind: "build", cards: [{ text: "Build status dashboard", lane: "To build" }] },
      creativeOpts,
    );
    const addedCards = await creativeHost.run<{ cards: { id: string }[]; undo: { action: string; input: unknown } }>(
      creativeWorker,
      "creative.cards.add.v1",
      { session: started.session.id, cards: [{ text: "Draft rollout plan", lane: "To build" }] },
      creativeOpts,
    );
    const cardId = addedCards.cards[0]?.id;
    expect(cardId).toBeTruthy();

    const editedCard = await creativeHost.run<{ undo: { action: string; input: unknown } }>(
      creativeWorker,
      "creative.card.edit.v1",
      { session: started.session.id, card: cardId, text: "Draft phased rollout plan" },
      creativeOpts,
    );
    const synthesis = await creativeHost.run<{ summary: string; openActions: string[] }>(
      creativeWorker,
      "creative.session.synthesize.v1",
      { session: started.session.id },
      creativeOpts,
    );
    expect(synthesis.openActions).toContain("Draft phased rollout plan");

    // 2. Push synthesized action notes onto a personal Canvas board.
    const canvasAdded = await canvasHost.run<{ notes: { id: string }[]; undo: { action: string; input: unknown } }>(
      canvasWorker,
      "canvas.notes.add.v1",
      { frame: "Q4 Release Actions", notes: synthesis.openActions },
      canvasOpts,
    );
    expect(canvasAdded.notes.length).toBeGreaterThanOrEqual(2);

    // 3. Create a portable Board Kit and an Agent Setup from a WorkBlueprint in Builder.
    const kitCreated = await builderHost.run<{ kit: { id: string }; undo: { action: string; input: unknown } }>(
      builderWorker,
      "builder.kit.create.v1",
      { name: "Q4 Release Kit", palette: "Harbor", use: true },
      { actor: agentActor },
    );
    const setupCreated = await builderHost.run<{ draftId: string; stages: string[] }>(
      builderWorker,
      "builder.setup.create.v1",
      {
        blueprint: {
          v: 1,
          source: "creative",
          title: "Q4 Release Desk",
          stages: [{ label: "To build" }, { label: "Verify", stop: true }, { label: "Ship" }],
          actions: synthesis.openActions,
        },
      },
      { actor: agentActor },
    );
    expect(setupCreated.stages).toEqual(["To build", "Verify", "Ship"]);

    // 4. Import a Builder bot pack directly into Agent.
    const importedBot = await sendBotToAgent(SAMPLE_BOT_PACK, {
      invoke: (action, input) => agentHost.run(agentWorker, action as never, input as never, { actor: { kind: "app", appId: APP_IDS.builder } }),
    });
    expect(importedBot).toMatchObject({ ok: true, imported: 1 });

    // 5. Undo every undoable step in reverse order and confirm clean restoration.
    expect(await builderHost.run(builderWorker, kitCreated.undo.action as never, kitCreated.undo.input as never, { actor: agentActor })).toEqual({
      undone: true,
      restored: false,
    });
    expect(await canvasHost.run(canvasWorker, canvasAdded.undo.action as never, canvasAdded.undo.input as never, canvasOpts)).toEqual({
      removed: true,
    });
    await creativeHost.run(creativeWorker, editedCard.undo.action as never, editedCard.undo.input as never, creativeOpts);
    expect(await creativeHost.run(creativeWorker, addedCards.undo.action as never, addedCards.undo.input as never, creativeOpts)).toEqual({
      removed: true,
    });
    expect(await creativeHost.run(creativeWorker, started.undo.action as never, started.undo.input as never, creativeOpts)).toEqual({
      removed: true,
    });
  });
});
