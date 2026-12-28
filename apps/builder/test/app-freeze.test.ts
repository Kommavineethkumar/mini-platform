// @vitest-environment happy-dom
// E12 (with plan-review item 6): an html app draft freezes for review on a passed smoke run, and the reviewer's replay and
// "Try it out" see the html app, not the blueprint it started from.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runSmoke, type SmokePass } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";
import { appCapabilities } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { AppDraft, Draft } from "../src/core/types";
import {
  bootFixtureConfig,
  fixturePreviewConfig,
  freezeDraft,
  type FixtureRun,
  PrivateCatalog,
  sha256Hex,
  WorkshopError,
} from "../src/core/workshop";
import { unzipStored } from "../src/core/zip";

const HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Tasks</title></head>
<body>
<ul id="list"></ul>
<button id="add">Add</button>
<script>
const items = JSON.parse(localStorage.getItem('items') || '[]');
document.getElementById('add').addEventListener('click', () => { items.push('new'); localStorage.setItem('items', JSON.stringify(items)); });
</script>
</body>
</html>`;

function appDraft(html = HTML): Draft & { app: AppDraft } {
  const app: AppDraft = {
    html,
    header: { name: "Tasks", description: "A task list.", icon: "list", permissions: [] },
    turns: [],
    head: -1,
    snapshots: {},
  };
  // Mutually exclusive with the visual studio (build plan §5): an html app draft has no `visual`.
  return { ...draftOf("focus"), id: "com.team.tasks", name: "Tasks", version: "1.0.0", visual: undefined, app };
}

const CLEAN: SmokePass = { errors: [], warnings: [], pressed: ["Add"], skipped: [], filled: 0, saved: { items: '["new"]' } };
const signal = () => new AbortController().signal;
/** The smoke run as the Builder runs it, with a fake frame that reports `pass` for both runs. */
const smoke = async (pass: SmokePass = CLEAN): Promise<FixtureRun> => (await runSmoke(async () => pass, { signal: signal() })).run;

const code = (e: unknown) => (e instanceof WorkshopError ? e.code : String(e));
async function rejects(p: Promise<unknown> | (() => unknown), c: string) {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    expect(code(e)).toBe(c);
    return;
  }
  throw new Error(`expected ${c}`);
}

describe("freezeDraft for an html app", () => {
  it("freezes an app draft with a passed smoke run: the package is the html app's, hashed as shipped", async () => {
    const d = appDraft();
    const run = await smoke();
    expect(run.passed).toBe(true);
    const frozen = await freezeDraft(d, "asha", run);
    expect(Object.keys(unzipStored(frozen.bytes)).sort()).toEqual(["builder-source.json", "icon.svg", "manifest.json", "ui/index.html", "ui/tour.js"]);
    expect(frozen.sha256).toBe(await sha256Hex(installPackage(d)));
    expect(frozen.capabilities.map((c) => c.id)).toEqual(appCapabilities(d.app).map((c) => c.id));
    expect(frozen.capabilities.map((c) => c.id)).toContain("storage.kv");
    expect(Object.isFrozen(frozen.draft.app)).toBe(true);
  });

  it("refuses an app draft whose smoke run failed", async () => {
    const broken: SmokePass = { ...CLEAN, errors: [{ message: "boom", line: 3, trigger: "Add" }] };
    const run = await smoke(broken);
    expect(run.passed).toBe(false);
    await rejects(freezeDraft(appDraft(), "asha", run), "fixture.failed");
  });

  it("still refuses a draft with neither a visual view nor an html app", async () => {
    await rejects(freezeDraft({ ...appDraft(), app: undefined }, "asha", await smoke()), "draft.not_installable");
  });
});

describe("the reviewer's replay of an html app", () => {
  it("carries the app's page and derived capabilities, and none of the blueprint's code or actions", () => {
    const d = appDraft();
    const config = fixturePreviewConfig(d, { kv: { items: "[]" } });
    expect(config.appHtml).toBe(HTML);
    expect(config.workerCode).toBe("");
    expect(config.viewCode).toBe("");
    expect(config.handlers).toEqual({});
    expect(config.externalActions).toEqual([]);
    expect(config.caps).toEqual(appCapabilities(d.app).map((c) => c.id));
    expect(config.kv).toEqual({ items: "[]" });
  });

  it("will not boot an html app in the pretend SDK, where it would run the blueprint's worker", async () => {
    await rejects(() => bootFixtureConfig(fixturePreviewConfig(appDraft(), {})), "app.replay_in_frame");
  });

  it("leaves a visual draft's replay as it was", () => {
    const config = fixturePreviewConfig(draftOf("focus"), {});
    expect(config.appHtml).toBeUndefined();
  });

  describe("in the private catalog", () => {
    let cat: PrivateCatalog;
    beforeEach(() => {
      let t = 1_700_000_000_000;
      cat = new PrivateCatalog("Team", { asha: "member", ben: "maintainer" }, () => (t += 1000));
    });
    afterEach(() => cat.dispose());

    it("gives the maintainer the html app to try, with the smoke run it was frozen with", async () => {
      const run = await smoke();
      const sub = cat.submit(await freezeDraft(appDraft(), "asha", run));
      expect(cat.tryOutConfig(sub.id, "ben").appHtml).toBe(HTML);
      expect(cat.reviewView(sub.id, "ben").fixtureRun).toEqual(run);
    });
  });
});
