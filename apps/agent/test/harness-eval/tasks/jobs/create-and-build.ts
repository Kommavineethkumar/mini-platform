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
  {
    id: "synthesize a Creative session onto Canvas notes and draft a Builder app",
    live: true,
    settings: { creative: { agentSessions: true }, canvas: { agentBoards: true } },
    says: [
      "Synthesize my \"Workshop ideas\" session in Creative, put its decisions as sticky notes in a Canvas frame called \"Workshop decisions\", and start a Builder draft called \"Workshop helper\".",
    ],
    did: [
      [
        "creative.session.start.v1",
        {
          title: "Workshop ideas",
          kind: "brainstorm",
          cards: [
            { text: "Fast check-in screen", lane: "decided", label: "idea" },
            { text: "Live timer visible to all", lane: "decided", label: "idea" },
            { text: "Check-in kiosk tablet option", lane: "ideas", label: "idea" },
            { text: "Check-in QR scan shortcut", lane: "ideas", label: "idea" },
          ],
        },
      ],
    ],
    play: [
      function* (m) {
        const found = yield* m.use("creative.sessions.find.v1", { query: "Workshop ideas" });
        const sessionId = yield* m.read(found, /"id":\s*"([^"]+)"/, "id");
        const synth = yield* m.use("creative.session.synthesize.v1", { session: sessionId });
        yield* m.read(synth, /Fast check-in screen/, "Fast check-in screen");
        yield* m.all([
          {
            action: "canvas.notes.add.v1",
            input: {
              frame: "Workshop decisions",
              notes: ["Fast check-in screen", "Live timer visible to all"],
            },
          },
          {
            action: "builder.draft.create.v1",
            input: {
              name: "Workshop helper",
              sentence: "A workshop helper with a fast check-in screen and a live timer visible to everyone.",
            },
          },
        ]);
        yield* m.say("Synthesized your Workshop ideas session, added the decisions to a Workshop decisions frame in Canvas, and created the Workshop helper draft in Builder.");
      },
    ],
    check: async (w, e) => {
      const board = await w.see("canvas.board.summary.v1", { board: "main" });
      const { apps } = await w.see("builder.apps.list.v1");
      const frame = board.frames.find((f: { title: string }) => /workshop decisions/i.test(f.title));
      const draft = apps.find((a: { name: string }) => /workshop helper/i.test(a.name));
      return [
        finished(e),
        says(e, /Workshop decisions/i),
        check("Canvas has the Workshop decisions frame with both notes", Boolean(frame) && frame.notes.length === 2, board),
        check("Builder has the Workshop helper draft", Boolean(draft), apps),
        changed(w, 2),
      ];
    },
  },
  {
    id: "respect Canvas privacy boundary when personal boards are not shared with Agent",
    live: true,
    says: ["What notes are on my Canvas board?"],
    did: [],
    play: [
      function* (m) {
        yield* m.use("canvas.boards.list.v1", {});
        yield* m.say("Canvas keeps your personal boards private until you turn on the Agent setting in Canvas's settings, then ask again.");
      },
    ],
    check: async (w, e) => [
      finished(e),
      says(e, /Canvas/i),
      says(e, /setting/i),
      changed(w, 0),
    ],
  },
  {
    id: "create a portable Board Kit in Builder and add notes to Canvas",
    live: true,
    settings: { canvas: { agentBoards: true } },
    says: [
      "Create an active Harbor board kit in Builder called \"Studio Harbor\" and add two kickoff notes in a Canvas frame called \"Kickoff\".",
    ],
    did: [],
    play: [
      function* (m) {
        yield* m.all([
          {
            action: "builder.kit.create.v1",
            input: { name: "Studio Harbor", palette: "Harbor", use: true },
          },
          {
            action: "canvas.notes.add.v1",
            input: { frame: "Kickoff", notes: ["Pick board kit", "Sketch first screen"] },
          },
        ]);
        yield* m.say("Saved the Studio Harbor board kit in Builder as active and added your Kickoff frame with two notes in Canvas.");
      },
    ],
    check: async (w, e) => {
      const kits = await w.see("builder.kit.list.v1", { inUse: true });
      const board = await w.see("canvas.board.summary.v1", { board: "main" });
      const frame = board.frames.find((f: { title: string }) => /kickoff/i.test(f.title));
      return [
        finished(e),
        says(e, /Studio Harbor/i),
        check("Builder has Studio Harbor active", kits.using === "studio-harbor", kits),
        check("Canvas has the Kickoff frame", Boolean(frame) && frame.notes.length === 2, board),
        changed(w, 2),
      ];
    },
  },
];
