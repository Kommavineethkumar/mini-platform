import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import { AGENT_KEY } from "../src/agentSessions";
import { roomPrefix } from "../src/box";
import { roomOf } from "../src/model";
import worker, { type CreativeActions } from "../src/worker";

type Out<K extends keyof CreativeActions> = CreativeActions[K]["output"];

describe("Creative synthesis and card edit actions", () => {
  const agentOpts = {
    actor: { kind: "agent" as const, appId: "dev.mini.agent", runId: "r1" },
    settings: { [AGENT_KEY]: true },
  };

  it("synthesizes clusters, decisions, open actions, questions, and next step without leaking names or hidden votes", async () => {
    const host = createTestHost();
    const started = await host.run<Out<"creative.session.start.v1">>(
      worker,
      "creative.session.start.v1",
      {
        title: "Coffee launch",
        kind: "brainstorm",
        cards: [
          { text: "Mobile pickup queue indicator", lane: "ideas", label: "idea" },
          { text: "Pickup counter signage", lane: "ideas", label: "idea" },
          { text: "Order ahead from a menu", lane: "decided", label: "idea" },
          { text: "Should we support loyalty points?", lane: "ideas", label: "question" },
        ],
      },
      agentOpts,
    );

    const room = roomOf(started.session.id);
    const firstCard = started.cards[0]?.id;
    expect(firstCard).toBeTruthy();
    if (!firstCard) return;
    host.kv.set(`${roomPrefix(room)}/e/v1`, {
      seq: 20,
      by: "alice",
      at: 1000,
      value: { t: "vote", card: firstCard, by: { id: "alice", name: "Alice Secret" }, at: 1000 },
    });

    const synthOpen = await host.run<Out<"creative.session.synthesize.v1">>(
      worker,
      "creative.session.synthesize.v1",
      { session: started.session.id },
      agentOpts,
    );
    expect(synthOpen.clusters.some((c) => /pickup/i.test(c.name) && c.count === 2)).toBe(true);
    expect(synthOpen.decisions).toEqual(["Order ahead from a menu"]);
    expect(synthOpen.openQuestions).toEqual(["Should we support loyalty points?"]);
    expect(synthOpen.topVoted?.[0]?.votes).toBe(1);
    expect(synthOpen.nextStep).toMatch(/1 open question/i);
    expect(JSON.stringify(synthOpen)).not.toContain("Alice Secret");

    // Hide votes via session rules: topVoted must vanish and votesHidden must be true.
    host.kv.set(`${roomPrefix(room)}/e/rules`, {
      seq: 21,
      by: "me",
      at: 1001,
      value: { t: "rules", votes: 3, hidden: true, by: { id: "me", name: "You" }, at: 1001 },
    });
    const synthVeiled = await host.run<Out<"creative.session.synthesize.v1">>(
      worker,
      "creative.session.synthesize.v1",
      { session: started.session.id },
      agentOpts,
    );
    expect(synthVeiled.votesHidden).toBe(true);
    expect(synthVeiled.topVoted).toBeUndefined();
  });

  it("rewords an unvoted card with conflict-safe undo and refuses editing a voted card", async () => {
    const host = createTestHost();
    const started = await host.run<Out<"creative.session.start.v1">>(
      worker,
      "creative.session.start.v1",
      { title: "Copy polish", kind: "brainstorm", cards: [{ text: "Old rough wording" }, { text: "Voted idea" }] },
      agentOpts,
    );
    const card1 = started.cards[0]?.id;
    const card2 = started.cards[1]?.id;
    if (!card1 || !card2) return;

    const edited = await host.run<Out<"creative.card.edit.v1">>(
      worker,
      "creative.card.edit.v1",
      { session: started.session.id, card: card1, text: "Clear crisp wording" },
      agentOpts,
    );
    expect(edited.card.text).toBe("Clear crisp wording");

    // Undo restores the original wording.
    await host.run(worker, "creative.card.edit.v1", edited.undo.input, agentOpts);
    const read = await host.run<Out<"creative.session.read.v1">>(
      worker,
      "creative.session.read.v1",
      { session: started.session.id },
      agentOpts,
    );
    expect(read.lanes[0]?.cards.find((c) => c.id === card1)?.text).toBe("Old rough wording");

    // Re-edit then simulate person changing it: undo must refuse with conflict.
    const edited2 = await host.run<Out<"creative.card.edit.v1">>(
      worker,
      "creative.card.edit.v1",
      { session: started.session.id, card: card1, text: "Agent wording" },
      agentOpts,
    );
    await host.run(
      worker,
      "creative.card.edit.v1",
      { session: started.session.id, card: card1, text: "Person wording" },
      { actor: { kind: "user" } },
    );
    await expect(host.run(worker, "creative.card.edit.v1", edited2.undo.input, agentOpts)).rejects.toMatchObject({
      code: "conflict",
    });

    // Adding a vote on card2 blocks editing it so votes never shift meaning.
    const room = roomOf(started.session.id);
    host.kv.set(`${roomPrefix(room)}/e/vote2`, {
      seq: 50,
      by: "me",
      at: 2000,
      value: { t: "vote", card: card2, by: { id: "me", name: "You" }, at: 2000 },
    });
    await expect(
      host.run(worker, "creative.card.edit.v1", { session: started.session.id, card: card2, text: "Changed" }, agentOpts),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});
