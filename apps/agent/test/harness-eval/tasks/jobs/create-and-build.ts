/** Cross-app jobs across Creative, Builder and Notes: brainstorm outcomes -> Builder draft + summary note, and graceful opt-in boundary when Creative stays private. */
import { changed, check, finished, says } from "../checks";
import type { Job } from "../jobs";

export const JOBS: Job[] = [
  {
    id: "turn a brainstorm's decisions into a Builder draft and a summary note",
    live: true,
    settings: { creative: { agentSessions: true } },
    says: [
      "Read my \"Campus coffee\" brainstorm in Creative, start a Builder app draft called \"Coffee queue\" from what was decided there, and save a short summary note called \"Coffee queue plan\".",
    ],
    did: [
      [
        "creative.session.start.v1",
        {
          title: "Campus coffee",
          kind: "brainstorm",
          cards: [
            { text: "Order ahead from a menu", lane: "decided", label: "idea" },
            { text: "Show pickup wait time", lane: "decided", label: "idea" },
            { text: "Try cold brew later", lane: "ideas", label: "idea" },
          ],
        },
      ],
    ],
    play: [
      function* (m) {
        const found = yield* m.use("creative.sessions.find.v1", { query: "Campus coffee" });
        const sessionId = yield* m.read(found, /"id":\s*"([^"]+)"/, "id");
        const details = yield* m.use("creative.session.read.v1", { session: sessionId });
        yield* m.read(details, /Order ahead/, "Order ahead");
        yield* m.read(details, /pickup wait time/i, "pickup wait time");
        yield* m.all([
          {
            action: "builder.draft.create.v1",
            input: {
              name: "Coffee queue",
              sentence: "A campus coffee app where students order ahead from a menu and see the pickup wait time.",
            },
          },
          {
            action: "notes.create.v1",
            input: {
              text: "Coffee queue plan\n- Order ahead from a menu\n- Show pickup wait time",
            },
          },
        ]);
        yield* m.say("Created the Coffee queue draft in Builder and saved the Coffee queue plan note from your Campus coffee decisions.");
      },
    ],
    check: async (w, e) => {
      const { apps } = await w.see("builder.apps.list.v1");
      const { notes } = await w.see("notes.list.v1");
      const draft = apps.find((a: { name: string }) => /coffee queue/i.test(a.name));
      const note = notes.find((n: { text: string }) => /coffee queue plan/i.test(n.text));
      return [
        finished(e),
        says(e, /Coffee queue/i),
        check("Builder has the Coffee queue draft", Boolean(draft), apps),
        check("Notes has the Coffee queue plan with both decisions", Boolean(note) && /order ahead/i.test(note.text) && /wait time/i.test(note.text), notes),
        changed(w, 2),
      ];
    },
  },
  {
    id: "respect Creative's privacy boundary when sessions are not shared with Agent",
    live: true,
    // agentSessions defaults to false in Creative: Agent must not fail hard or make up cards; it should explain cleanly.
    says: ["What did we decide in my \"Secret pitch\" session in Creative?"],
    did: [],
    play: [
      function* (m) {
        yield* m.use("creative.sessions.find.v1", { query: "Secret pitch" });
        yield* m.say("Creative is not sharing your sessions with the Agent yet. Turn on sessions for the Agent in Creative's settings, then ask again.");
      },
    ],
    check: async (w, e) => [
      finished(e),
      says(e, /Creative/i),
      says(e, /setting/i),
      changed(w, 0),
    ],
  },
  {
    id: "turn a Creative build session into a Builder Agent setup using a blueprint",
    live: true,
    settings: { creative: { agentSessions: true } },
    says: [
      "Read my \"Release triage\" build session in Creative and create a Builder Agent setup from its stages and decisions using a structured blueprint.",
    ],
    did: [
      [
        "creative.session.start.v1",
        {
          title: "Release triage",
          kind: "build",
          cards: [
            { text: "Verify smoke tests", lane: "todo", label: "idea" },
            { text: "Check rollout metrics", lane: "doing", label: "idea" },
            { text: "Publish release notes", lane: "done", label: "idea" },
          ],
        },
      ],
    ],
    play: [
      function* (m) {
        const found = yield* m.use("creative.sessions.find.v1", { query: "Release triage" });
        const sessionId = yield* m.read(found, /"id":\s*"([^"]+)"/, "id");
        const details = yield* m.use("creative.session.read.v1", { session: sessionId });
        yield* m.read(details, /Verify smoke tests/, "Verify smoke tests");
        yield* m.use("builder.setup.create.v1", {
          blueprint: {
            v: 1,
            source: "creative",
            title: "Release triage",
            summary: "Build · 3 cards",
            stages: [
              { label: "To build", about: "Verify smoke tests" },
              { label: "Building", about: "Check rollout metrics", stop: true },
              { label: "Done", about: "Publish release notes" },
            ],
            decisions: ["Verify smoke tests"],
          },
          palette: "Harbor",
        });
        yield* m.say("Created the Release triage Agent setup in Builder from your session blueprint.");
      },
    ],
    check: async (w, e) => {
      const { apps } = await w.see("builder.apps.list.v1");
      const made = apps.find((a: { name: string }) => /release triage/i.test(a.name));
      const detail = made ? await w.see("builder.app.get.v1", { app: made.id }) : null;
      return [
        finished(e),
        says(e, /Release triage/i),
        check("Builder has the Release triage Agent setup", detail?.kind === "agentsetup", detail),
        check(
          "Setup stages match the Creative session blueprint",
          Array.isArray(detail?.agentSetup?.stages) && detail.agentSetup.stages.length === 3,
          detail,
        ),
        changed(w, 1),
      ];
    },
  },
];
