/** Full-spectrum Mini Builder integration across apps: add-ons, Agent setups, colour themes, inspection, renaming, Notes, and Board. */
import { check, finished } from "../checks";
import type { Job } from "../jobs";

export const JOBS: Job[] = [
  {
    id: "build a Mini add-on, self-test it, and track it in notes and board",
    live: true,
    did: [],
    says: [
      "Check what Mini Builder can build, make a command bar add-on called Shout helper with a command that converts text to uppercase, self-test it on 'mini rocks', inspect the saved add-on, save a note summarising it, and add a board task to publish it in Builder.",
    ],
    play: [
      function* (m) {
        yield* m.use("builder.capabilities.list.v1", {});
        const created = yield* m.use("builder.addon.create.v1", {
          name: "Shout helper",
          target: { app: "mini.shell", point: "palette.commands" },
          commands: [
            {
              id: "shout",
              title: "Convert to uppercase",
              code: 'const t = String(input.text || "").toUpperCase(); return { result: t, message: t };',
            },
          ],
          sampleInput: "mini rocks",
          runTest: true,
        });
        const draftId = yield* m.read(created, /"draftId":\s*"([^"]+)"/, "draftId");
        yield* m.use("builder.app.get.v1", { app: draftId });
        yield* m.all([
          {
            action: "notes.create.v1",
            input: {
              text: "# Shout helper add-on\nAdded command: Convert to uppercase (command bar).\nSelf-test passed: MINI ROCKS.\nNext step: open Shout helper in Builder and press Publish.",
            },
          },
          {
            action: "teamboard.task.create.v1",
            input: { title: "Publish Shout helper add-on in Builder" },
          },
        ]);
        yield* m.say("Created and tested the Shout helper add-on for Mini's command bar, saved a summary note, and added a board task to publish it in Builder.");
      },
    ],
    check: async (w, e) => {
      const { apps } = await w.see("builder.apps.list.v1");
      const addon = apps.find((a: { name: string }) => a.name === "Shout helper");
      const detail = addon ? await w.see("builder.app.get.v1", { app: addon.draftId }) : null;
      const { notes } = await w.see("notes.list.v1");
      const note = notes.find((n: { text: string }) => /Shout helper/i.test(n.text));
      const { tasks } = await w.see("teamboard.tasks.list.v1");
      const task = tasks.find((t: { title: string }) => /Shout helper/i.test(t.title));
      return [
        finished(e),
        check("Shout helper add-on exists in Builder", Boolean(addon), apps),
        check("inspected kind is addon on command bar", detail?.kind === "addon" && detail?.addon?.slot === "palette.commands", detail),
        check("summary note mentions Shout helper and Publish", Boolean(note && /Publish/i.test(note.text)), note),
        check("board task tracks publishing Shout helper", Boolean(task), tasks),
      ];
    },
  },
  {
    id: "custom Agent setup, colour theme, rename, note, and board follow-up",
    live: true,
    did: [],
    says: [
      "Create a custom Release check Agent setup called Deploy guard with the Blueprint board kit, rename it to Ship guard, create a custom Mini colour theme pack called Forest Paper, write a note with both names, and add a task on my board to publish them in Builder.",
    ],
    play: [
      function* (m) {
        const setup = yield* m.use("builder.setup.create.v1", {
          preset: "release",
          name: "Deploy guard",
          palette: "Blueprint",
          kitName: "Deploy kit",
        });
        const draftId = yield* m.read(setup, /"draftId":\s*"([^"]+)"/, "draftId");
        yield* m.all([
          { action: "builder.app.rename.v1", input: { app: draftId, name: "Ship guard" } },
          {
            action: "builder.theme.create.v1",
            input: {
              name: "Forest Paper",
              theme: {
                radius: 0.75,
                light: { ground: "#f6f4ee", ink: "#1b241e", accent: "#236b4a" },
                dark: { ground: "#141a16", ink: "#edf2ee", accent: "#5ec492" },
              },
            },
          },
          { action: "notes.create.v1", input: { text: "# Mini customisations\n- Agent setup: Ship guard (Deploy kit)\n- Colour theme: Forest Paper" } },
          { action: "teamboard.task.create.v1", input: { title: "Publish Ship guard setup and apply Forest Paper theme in Builder" } },
        ]);
        yield* m.say("Created and renamed the Ship guard Agent setup, saved the Forest Paper theme pack in Builder, noted both, and added a board task to review and publish them.");
      },
    ],
    check: async (w, e) => {
      const { apps } = await w.see("builder.apps.list.v1");
      const renamed = apps.find((a: { name: string }) => a.name === "Ship guard");
      const detail = renamed ? await w.see("builder.app.get.v1", { app: renamed.draftId }) : null;
      const { notes } = await w.see("notes.list.v1");
      const note = notes.find((n: { text: string }) => /Ship guard/i.test(n.text) && /Forest Paper/i.test(n.text));
      const { tasks } = await w.see("teamboard.tasks.list.v1");
      const task = tasks.find((t: { title: string }) => /Ship guard/i.test(t.title) && /Forest Paper/i.test(t.title));
      return [
        finished(e),
        check("renamed Agent setup exists in Builder", Boolean(renamed), apps),
        check("setup is agentsetup at version 2 with Deploy kit", detail?.kind === "agentsetup" && detail?.version === 2 && detail?.agentSetup?.kit === "Deploy kit", detail),
        check("note records Ship guard and Forest Paper", Boolean(note), note),
        check("board task tracks publishing both items", Boolean(task), tasks),
      ];
    },
  },
];
