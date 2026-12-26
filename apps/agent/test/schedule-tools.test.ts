// How the agent meets Schedule's two actions: what each mode offers, and what a private answer does to the run.
// The actions are read from Schedule's own manifest, so the test fails if the declared side effect changes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filterActions } from "../src/core/tools";
import { runTurn } from "../src/core/loop";
import { runMayShare, runWasPrivate } from "../src/core/run-card";
import type { ActionInfo } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const manifest = JSON.parse(readFileSync(new URL("../../schedule/manifest.json", import.meta.url), "utf8")) as {
  actions: Array<{ id: string; title: string; description: string; input: unknown; sideEffect: ActionInfo["sideEffect"]; handler: string }>;
};
const LIST = "schedule.events.list.v1";
const CREATE = "schedule.event.create.v1";
const fromManifest = (id: string): ActionInfo => {
  const a = manifest.actions.find((x) => x.id === id);
  if (!a) throw new Error(`${id} is not in the manifest`);
  return { id, appId: "dev.mini.schedule", appName: "Schedule", title: a.title, description: a.description, input: a.input, sideEffect: a.sideEffect, handler: a.handler } as ActionInfo;
};
const ids = (list: ActionInfo[]) => list.map((a) => a.id);
const all = [fromManifest(LIST), fromManifest(CREATE), action("notes.create.v1", "local")];

describe("Schedule's actions for the agent", () => {
  it("filterActions offers the list action in read mode and the create action only in normal mode, and an allowlist run does not get create", () => {
    expect(ids(filterActions(all, { mode: "read" }))).toEqual([LIST]);
    expect(ids(filterActions(all, { mode: "ask" }))).toEqual([LIST, CREATE, "notes.create.v1"]);
    expect(ids(filterActions(all, { mode: "full" }))).toEqual([LIST, CREATE, "notes.create.v1"]);
    // A bot or mail run names the changes it may make: the list is still a read, the create is not named.
    expect(ids(filterActions(all, { mode: "full", allowedActions: ["notes.create.v1"] }))).toEqual([LIST, "notes.create.v1"]);
    expect(ids(filterActions(all, { mode: "full", allowedActions: [CREATE] }))).toEqual([LIST, CREATE]);
  });

  it("a list result with private: true makes runMayShare false", async () => {
    const p = new FakePlatform({
      actions: [fromManifest(LIST)],
      script: [[tool("t1", "schedule__events__list__v1", {}), done("tool_use")], [text("You are free."), done()]],
      invoke: () => ({ status: "ok", output: { events: [{ title: "Dentist" }], from: "2026-12-17", to: "2026-12-23", now: "2026-12-17T09:00", truncated: false, private: true } }),
    });
    const r = await runTurn(p, { text: "What is on this week?", options: opts({ mode: "ask" }) });
    expect(runWasPrivate(r.run)).toBe(true);
    expect(runMayShare(r.run)).toBe(false);
  });

  it("a list result without the marker stays shareable", async () => {
    const p = new FakePlatform({
      actions: [fromManifest(LIST)],
      script: [[tool("t1", "schedule__events__list__v1", {}), done("tool_use")], [text("You are free."), done()]],
      invoke: () => ({ status: "ok", output: { events: [{ title: "A private event", busy: true }], from: "2026-12-17", to: "2026-12-23", now: "2026-12-17T09:00", truncated: false } }),
    });
    const r = await runTurn(p, { text: "What is on this week?", options: opts({ mode: "ask" }) });
    expect(runMayShare(r.run)).toBe(true);
  });
});
