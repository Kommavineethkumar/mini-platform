import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import { CAPABILITY_GUIDE, LAUNCHER_LIST, LAUNCHER_ASKS_MAX, LAUNCHER_ASK_OPTIONS_MAX, LAUNCHER_PROMPT_MAX, LAUNCHER_ROW_MAX, LAUNCHER_STEPS_MAX, LAUNCHER_STEPS_MIN, PLATFORM_APP_ID, PLATFORM_GUIDE_ACTION, launcherListProblem, launcherOwnProblem, type LauncherOwnCommand, type LauncherShownList } from "@mini/types";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { COMMANDS, MAX_TIMEOUT_MS, PROJECT_COMMANDS, REMINDER_ACTION, STACKS, newProject, projectPackages, projectRun, projectTry, trialReady } from "../src/core";

const ids = manifest.actions.map((a) => a.id);
const sideEffect = (id: string) => manifest.actions.find((a) => a.id === id)?.sideEffect;

describe("manifest", () => {
  it("is valid and is the app the guide names", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.id).toBe(PLATFORM_APP_ID);
    expect(manifest.name).toBe("Platform tools");
    expect(ids).toContain(PLATFORM_GUIDE_ACTION);
  });
  it("declares exactly the worker's actions, all under platform. and run by the worker", () => {
    expect([...ids].sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) {
      expect(a.id, a.id).toMatch(/^platform\.[a-z.]+\.v1$/);
      expect(a.handler, a.id).toBe("worker");
      expect(a.title.length, a.id).toBeGreaterThan(3);
      expect(a.description.length, a.id).toBeGreaterThan(20);
    }
  });
  it("has every platform tool the capability guide names", () => {
    const named = Object.values(CAPABILITY_GUIDE).flatMap((g) => g.tools).filter((t) => t.startsWith("platform."));
    expect(named.length).toBeGreaterThan(10);
    for (const t of named) expect(ids, t).toContain(t);
  });
  it("classes side effects so the person is asked where it matters", () => {
    for (const id of ["platform.command.run.v1", "platform.command.online.v1", "platform.command.outside.v1"]) expect(sideEffect(id), id).toBe("destructive");
    expect(sideEffect("platform.web.fetch.v1")).toBe("external");
    expect(sideEffect("platform.model.ask.v1")).toBe("external");
    expect(sideEffect("platform.text.shorten.v1")).toBe("external");
    for (const id of ["platform.git.commit.v1", "platform.notify.v1", "platform.store.set.v1", "platform.store.delete.v1", "platform.reminder.set.v1", "platform.reminder.remove.v1", "platform.clock.add.v1", "platform.clock.remove.v1", "platform.launcher.update.v1", REMINDER_ACTION]) expect(sideEffect(id), id).toBe("local");
    for (const id of ["platform.team.goals.v1", "platform.team.polls.v1", "platform.team.lookbacks.v1", "platform.team.times.v1", "platform.team.meetings.v1", "platform.guide.v1", "platform.git.status.v1", "platform.git.diff.v1", "platform.git.log.v1", "platform.store.get.v1", "platform.store.list.v1", "platform.model.list.v1", "platform.activity.recent.v1", "platform.reminder.list.v1", "platform.widget.reminders.v1", "platform.widget.clock.v1", "platform.launcher.get.v1", "platform.launcher.open.v1", "platform.launcher.show.v1", "platform.team.items.v1", "platform.team.item.v1", "platform.team.people.v1", "platform.team.words.read.v1", "platform.team.recap.v1", "platform.team.search.v1", "platform.team.waiting.v1", "platform.team.messages.v1", "platform.team.wait.v1", "platform.team.screen.v1", "platform.team.discussion.read.v1"]) expect(sideEffect(id), id).toBe("none");
    // Whatever teammates will see is asked about, in every mode an agent can run in.
    for (const id of ["platform.team.discussion.join.v1", "platform.team.discussion.reply.v1", "platform.team.discussion.decide.v1", "platform.team.discussion.undecide.v1", "platform.team.question.ask.v1", "platform.team.question.answer.v1", "platform.team.question.close.v1", "platform.team.question.reopen.v1", "platform.team.task.ask.v1", "platform.team.message.send.v1", "platform.team.message.correct.v1", "platform.team.message.takeback.v1", "platform.team.discussion.resolve.v1", "platform.team.item.handover.v1", "platform.team.item.done.v1", "platform.team.shelf.keep.v1", "platform.team.shelf.remove.v1", "platform.team.status.set.v1", "platform.team.status.clear.v1", "platform.team.cover.note.v1", "platform.team.goal.add.v1", "platform.team.goal.link.v1", "platform.team.poll.ask.v1", "platform.team.poll.answer.v1", "platform.team.lookback.note.v1", "platform.team.meeting.invite.v1", "platform.team.meeting.answer.v1", "platform.team.meeting.move.v1", "platform.team.meeting.cancel.v1", "platform.team.words.explain.v1"]) expect(sideEffect(id), id).toBe("external");
  });
  it("runs only the listed programs, never a shell, inside the workspace", () => {
    const proc = manifest.capabilities.find((c) => c.id === "host.process");
    // `mini` is for the project tools only (platform.project.*): the free command tool below does not offer it.
    expect(proc?.commands).toEqual([...COMMANDS, "mini"]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: manifest placeholder
    expect(proc?.roots).toEqual(["${workspace}"]);
    // No shell, no package runner (npx downloads and runs any package) and no find (-exec runs any program).
    for (const never of ["sh", "bash", "zsh", "cmd", "powershell", "npx", "find"]) expect(proc?.commands).not.toContain(never);
    for (const id of ["platform.command.run.v1", "platform.command.online.v1", "platform.command.outside.v1"]) {
      const input: { properties?: { command?: { enum?: string[] } } } | undefined = manifest.actions.find((a) => a.id === id)?.input;
      expect(input?.properties?.command?.enum, id).toEqual([...COMMANDS]);
    }
  });
  it("tells the person how far each kind of command reaches before they say yes", () => {
    const card = (id: string) => { const a = manifest.actions.find((x) => x.id === id) as { title: string; preview?: { template: string } } | undefined; return `${a?.title}. ${a?.preview?.template}`; };
    expect(card("platform.command.run.v1")).toMatch(/this workspace's folder only, with no internet/);
    expect(card("platform.command.online.v1")).toMatch(/with the internet.*could send out what it reads/);
    expect(card("platform.command.outside.v1")).toMatch(/full access.*all your files, other programs and the internet/);
  });
  it("asks before a project reaches the network, and not for work held to its folder", () => {
    for (const id of ["platform.project.packages.v1", "platform.project.language.v1"]) expect(sideEffect(id), id).toBe("external");
    for (const id of ["platform.project.new.v1", "platform.project.run.v1", "platform.project.try.v1"]) expect(sideEffect(id), id).toBe("local");
    const input = (id: string) => manifest.actions.find((a) => a.id === id)?.input as unknown as { properties: Record<string, { enum?: string[] }> };
    expect(input("platform.project.run.v1").properties.command?.enum).toEqual([...PROJECT_COMMANDS]);
    expect(input("platform.project.new.v1").properties.stack?.enum).toEqual([...STACKS]);
    for (const stack of STACKS) expect(newProject({ name: "stock", stack })).toMatchObject({ stack });
    expect(() => newProject({ name: "stock", stack: "cobol" })).toThrow("react-web");
  });
  it("reads a trial's address only once it is ready, and only on this computer", () => {
    expect(projectTry({ folder: "stock", keep: true })).toMatchObject({ command: "mini", args: ["app", "try", ".", "--keep"], cwd: "stock" });
    expect(trialReady("[stdout] ok: checked\n")).toBeNull();
    expect(trialReady('[stdout] {"app":"a","ready":true,"url":"http://127.0.0.1:4100/?pop=a%2Fmain","version":"0.2.0"}\n')).toEqual({ url: "http://127.0.0.1:4100/?pop=a%2Fmain", version: "0.2.0" });
    expect(trialReady('{"ready":true,"url":"https://example.com/"}')).toBeNull();
    expect(trialReady('[stdout] {"app":"a","ready":true,"url":"http://127')).toBeNull();
  });
  it("takes one plain folder and plain npm names for a project", () => {
    expect(projectRun({ folder: "stock", command: "npm", args: ["test"] })).toEqual({ command: "npm", args: ["test"], cwd: "stock", timeoutMs: 120_000 });
    for (const folder of ["", ".", "..", "../x", "a/b", "/etc", "Stock", undefined]) expect(() => projectRun({ folder, command: "npm" }), String(folder)).toThrow();
    for (const command of ["sh", "bash", "git", "npx"]) expect(() => projectRun({ folder: "stock", command }), command).toThrow();
    expect(projectPackages({ folder: "stock", packages: ["react@^19", "@types/react", "left-pad@1.3.0"] }).args).toContain("--ignore-scripts");
    for (const bad of ["--foo", "https://x.test/a.tgz", "../a", "a@npm:b", "git+ssh://x", "a b", "file:x"]) expect(() => projectPackages({ folder: "stock", packages: [bad] }), bad).toThrow();
    expect(() => newProject({ name: "stock", stack: "cobol" })).toThrow();
  });
  it("gives slow tools longer than the 30 second default, so the program's own timeout is the one that ends a run", () => {
    const timeout = (id: string) => manifest.actions.find((a) => a.id === id)?.timeoutMs;
    expect(timeout("platform.command.run.v1")).toBe(MAX_TIMEOUT_MS);
    for (const id of ["platform.model.ask.v1", "platform.text.shorten.v1", "platform.web.fetch.v1"]) expect(timeout(id), id).toBeGreaterThan(30_000);
  });
  type Schema = { enum?: string[]; pattern?: string; maxLength?: number; minItems?: number; maxItems?: number; properties?: Record<string, Schema>; items?: Schema };
  it("tells an agent every change and every kind of command the launcher takes, with the host's own limits", () => {
    const action = manifest.actions.find((a) => a.id === "platform.launcher.update.v1");
    const changes = (action?.input as unknown as Schema | undefined)?.properties?.changes;
    const change = changes?.items?.properties ?? {}, command = change.command?.properties ?? {};
    expect(changes?.maxItems).toBe(50);
    expect(change.do?.enum).toEqual(["alias", "hide", "show", "pin", "unpin", "command", "remove"]);
    expect(command.do?.enum).toEqual(["ask", "run", "open", "link", "steps"]);
    expect([command.steps?.minItems, command.steps?.maxItems]).toEqual([LAUNCHER_STEPS_MIN, LAUNCHER_STEPS_MAX]);
    expect(command.steps?.items?.properties?.do?.enum).toEqual(["ask", "run", "open", "link"]);
    expect([change.row?.maxLength, command.prompt?.maxLength]).toEqual([LAUNCHER_ROW_MAX, LAUNCHER_PROMPT_MAX]);
    expect(command.madeBy, "the host says who made a command").toBeUndefined();
    const samples: LauncherOwnCommand[] = [
      { id: "a", title: "A", subtitle: "S", icon: "plus", keywords: ["k"], do: "ask", prompt: "{input}" },
      { id: "a", title: "A", asks: [{ key: "day", title: "Day", kind: "day", optional: true }, { key: "size", title: "Size", options: ["S", "L"] }], do: "run", action: "x.v1", input: { day: "{day}" } },
      { id: "a", title: "A", do: "open", app: "x", view: "v", params: {} },
      { id: "a", title: "A", do: "link", url: "https://example.com" },
    ];
    const steps = samples.map(({ id: _i, title: _t, subtitle: _s, icon: _c, keywords: _k, asks: _a, ...step }) => step).reverse();
    samples.push({ id: "a", title: "A", do: "steps", steps } as LauncherOwnCommand);
    expect([...new Set(steps.flatMap((s) => Object.keys(s)))].sort()).toEqual(Object.keys(command.steps?.items?.properties ?? {}).sort());
    for (const s of samples) expect(launcherOwnProblem(s)).toBeNull();
    expect([...new Set(samples.flatMap((s) => Object.keys(s)))].sort()).toEqual(Object.keys(command).sort());
    const asks = command.asks?.items?.properties ?? {};
    expect([command.asks?.maxItems, asks.options?.maxItems]).toEqual([LAUNCHER_ASKS_MAX, LAUNCHER_ASK_OPTIONS_MAX]);
    expect([...new Set(samples.flatMap((s) => (s.asks ?? []).flatMap((a) => Object.keys(a))))].sort()).toEqual(Object.keys(asks).sort());
    for (const said of ["{input}", "{today}", "{step1.id}", "asks them", "ask (", "run (", "open (", "link (", "steps ("]) expect(action?.description).toContain(said);
  });
  it("tells an agent everything a list to pick from may hold, with the host's own limits", () => {
    const action = manifest.actions.find((a) => a.id === "platform.launcher.show.v1");
    const list = (action?.input as unknown as Schema | undefined)?.properties ?? {}, item = list.items?.items?.properties ?? {}, command = item.command?.properties ?? {};
    expect([list.title?.maxLength, list.note?.maxLength, list.items?.maxItems]).toEqual([LAUNCHER_LIST.title, LAUNCHER_LIST.note, LAUNCHER_LIST.items]);
    expect([item.title?.maxLength, item.subtitle?.maxLength, item.section?.maxLength, item.detail?.maxLength, command.text?.maxLength]).toEqual([LAUNCHER_LIST.item, LAUNCHER_LIST.subtitle, LAUNCHER_LIST.section, LAUNCHER_LIST.detail, LAUNCHER_LIST.copy]);
    const sample: LauncherShownList = { title: "T", note: "N", items: [
      { title: "A", subtitle: "S", icon: "plus", section: "X", detail: "D", command: { do: "copy", text: "c" } },
      { title: "A", command: { do: "steps", steps: [{ do: "run", action: "x.v1", input: {} }, { do: "open", app: "x", view: "v", params: {} }] } },
      { title: "A", command: { do: "ask", prompt: "p" } }, { title: "A", command: { do: "link", url: "https://example.com" } },
    ] };
    expect(launcherListProblem(sample)).toBeNull();
    expect(Object.keys(list).sort()).toEqual(Object.keys(sample).sort());
    expect(Object.keys(item).sort()).toEqual(Object.keys(sample.items[0]).sort());
    expect(command.do?.enum).toEqual(["ask", "run", "open", "link", "steps", "copy"]);
    expect(Object.keys(command).sort()).toEqual(["action", "app", "do", "input", "params", "prompt", "steps", "text", "url", "view"]);
  });
  it("asks for the capabilities it wraps, each with a reason", () => {
    expect(manifest.capabilities.map((c) => c.id).sort()).toEqual(["actions.invoke", "activity.read", "condense", "host.git", "host.process", "model", "net.fetch", "notify", "portal.api", "schedule", "shell.launcher", "shell.settings", "storage.kv"]);
    for (const c of manifest.capabilities) expect(c.reason.length, c.id).toBeGreaterThan(10);
  });
});
