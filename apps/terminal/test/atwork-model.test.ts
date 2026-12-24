import { describe, expect, it } from "vitest";
import { recognise } from "../src/atwork/know";
import { ageWords, dress, groups, nameOf, pickRun, readKept, saidRow, tipOf, titleOf, underLine, workFromList, workOf, type Ran, type Work } from "../src/atwork/model";
import { workList } from "../src/atwork/list";
import { colorOf, lastWords, pictureFrom, pictureOf } from "../src/atwork/picture";
import { projectOf, readRepo } from "../src/atwork/place";
import { Works } from "../src/atwork/works";
import { parseAgent } from "../src/agents";
import { sessionsScreen } from "../src/launcherScreen";
import { endedAlert, sessionsWidget, sidebarEntries, watched, withAgent, type SessionView } from "../src/sessions";
import { shortcutFor, shortcutLabel } from "../src/keys";
import { readLauncherScreen } from "@mini/types/launcher";

const NOW = new Date(2026, 5, 3, 14, 30).getTime(), MIN = 60_000, SHOP = "/home/ana/code/shop";
const ran = (command: string | null, o: Partial<Ran> = {}): Ran => ({ command, cwd: SHOP, running: false, exit: 0, startedAt: NOW - 10 * MIN, endedAt: NOW - 4 * MIN, ...o });
const runs = (command: string, o: Partial<Ran> = {}): Ran => ran(command, { running: true, exit: null, startedAt: NOW - 4 * MIN, endedAt: null, ...o });
const view = (id: string, o: Partial<SessionView> = {}): SessionView => ({ id, title: "bash · shop", cwd: SHOP, ended: false, exitCode: null, shell: "/bin/bash", ...o });
const at = (v: SessionView, list: Ran[] = [], read = {}): SessionView => {
  const { pick } = pickRun(list, v.cwd, NOW, v.fg), work: Work = workOf(v, { pick, read, project: projectOf(v.cwd), idle: NOW - 3 * 60 * MIN });
  return dress([v], () => work)[0] as SessionView;
};
const reads = (v: SessionView, grouped = false) => `${nameOf(v)} | ${underLine(v, NOW, grouped).join(" · ")}`;

describe("which command names a session", () => {
  const name = (list: Ran[], cwd = SHOP) => { const { pick } = pickRun(list, cwd, NOW); return pick && titleOf(pick.doing, pick.state); };
  it("the one that runs, once it has run for a second, and says when to look again", () => {
    expect(name([ran("npm test"), runs("make deploy")])).toBe("make deploy");
    const { pick, wake } = pickRun([ran("npm test"), runs("make deploy", { startedAt: NOW - 200 })], SHOP, NOW);
    expect(pick?.doing.name).toBe("Tests");
    expect(wake).toBe(NOW + 800);
  });
  it("else the newest one whose end says something; a quick one never", () => {
    const quick = { startedAt: NOW - 900, endedAt: NOW - 800 };
    expect(name([ran("npm test"), ran("ls", quick), ran("cat x", quick)])).toBe("Tests passed");
    expect(name([ran("npm test"), ran("tsc --noEmit", quick)])).toBe("Type check passed");
    expect(name([ran("npm test"), ran("make deploy", { ...quick, exit: 2 })])).toBe("make deploy failed");
    expect(name([ran("npm test"), ran("grep x y", { ...quick, exit: 1 }), ran("gti push", { ...quick, exit: 127 })])).toBe("Tests passed");
    expect(name([ran("git push")])).toBe("git push finished");
    expect(name([ran("ls", quick)])).toBeNull();
  });
  it("nothing after a person left an editor, a console or another machine, unless the connection was lost", () => {
    for (const c of ["vim a.ts", "psql shop", "ssh build-box", "less a.log", "claude"]) expect(name([ran("npm test"), ran(c)])).toBe("Tests passed");
    expect(name([ran("ssh build-box", { exit: 255 })])).toBe("Lost build-box");
  });
  it("forgets a result once the shell is in another folder, but not the one a command itself left", () => {
    expect(name([ran("npm test"), ran("cd ../kit", { startedAt: NOW - 100, endedAt: NOW - 90 })], "/home/ana/code/kit")).toBeNull();
    expect(name([ran("cd web && npm test")], `${SHOP}/web`)).toBe("Tests passed");
  });
  it("tells stopped from failed, and does not call a server that put itself in the background stopped", () => {
    expect(name([ran("npm run dev", { exit: 130 })])).toBe("Dev server stopped");
    expect(name([ran("npm run dev", { exit: 1 })])).toBe("Dev server failed");
    expect(name([ran("caddy run", { startedAt: NOW - 100, endedAt: NOW - 50 })])).toBeNull();
  });
  it("says that a command runs when the shell kept its words to itself", () => {
    expect(name([runs(null as unknown as string)])).toBe("A command");
    expect(pickRun([runs(null as unknown as string)], SHOP, NOW, "vim").pick?.doing.name).toBe("Vim");
  });
});

describe("the title", () => {
  const t = (line: string, state: Parameters<typeof titleOf>[1], read = {}) => { const d = recognise(line); if (!d) throw new Error(line); return titleOf(d, state, read); };
  const T: [string, string, string][] = [
    [t("npm test", "running"), "Tests running", ""], [t("npm test", "failed", { failed: 2 }), "Tests: 2 failed", ""], [t("npm test", "failed"), "Tests failed", ""], [t("npm test", "running", { watching: true, failed: 1 }), "Tests: 1 failed, watching", ""], [t("npm test", "running", { watching: true }), "Tests, watching", ""],
    [t("npm run dev", "running", { site: "localhost:5173", server: "Vite" }), "Vite, localhost:5173", ""], [t("make serve", "running", { site: "localhost:80" }), "Dev server, localhost:80", ""], [t("npm start", "running", { site: "localhost:80", server: "Next.js" }), "Next.js, localhost:80", ""], [t("next dev", "running", { server: "webpack" }), "Next.js", ""],
    [t("npx tsc", "running"), "Type check running", ""], [t("npx tsc", "failed", { errors: "3 errors" }), "Type check: 3 errors", ""], [t("npm run check", "running"), "npm run check", ""], [t("npm run build", "done"), "Build finished", ""], [t("npm i", "running"), "Installing packages", ""], [t("npm i", "done"), "Packages installed", ""], [t("npm i", "failed"), "Packages not installed", ""],
    [t("docker pull x", "running"), "Getting container image", ""], [t("terraform apply", "done"), "terraform apply finished", ""],
  ];
  for (const [got, want] of T) it(want, () => expect(got).toBe(want));
});

describe("a row", () => {
  it("reads as a person would say it", () => {
    expect(reads(at(view("a"), [runs("npm run dev")], { site: "localhost:5173", server: "Vite" }))).toBe("Vite, localhost:5173 | shop · 4 min");
    expect(reads(at(view("a"), [ran("npm test", { exit: 1 })], { failed: 2 }))).toBe("Tests: 2 failed | shop · 4 min ago");
    expect(reads(at(view("a")))).toMatch(/^shop \| Idle since 11:30/);
    expect(reads(at(view("a", { cwd: `${SHOP}/packages/ui` }), [ran("npm test", { cwd: `${SHOP}/packages/ui` })]), true)).toBe("Tests passed | packages/ui · 4 min ago");
    expect(reads(at(view("a", { ended: true, exitCode: 2 }), [ran("npm test")]))).toBe("shop | Ended with an error");
    expect(reads(at(view("a", { cwd: "/home/ana" })))).toMatch(/^Home folder \| Idle/);
  });
  it("a person's own name comes first, and what runs goes under it", () => {
    const v = at(view("a", { customName: "Big machine", title: "Big machine" }), [runs("ssh build-box")]);
    expect(reads(v)).toBe("Big machine | On build-box · shop · 4 min");
    expect(v.title).toBe("Big machine");
  });
  it("an agent's question is the title, and who asks is under it", () => {
    const agent = (o: object) => parseAgent({ id: "claude", label: "Claude Code", since: NOW - 4 * MIN, title: "Add Apple Pay", ...o });
    const with_ = (o: object) => reads(at(withAgent(view("a"), agent(o))));
    expect(with_({ status: "waiting", reason: "permission", tool: "Bash", detail: "pnpm db:migrate" })).toBe("Allow pnpm db:migrate? | Claude Code · shop · 4 min");
    expect(with_({ status: "waiting", reason: "permission", tool: "Edit" })).toBe("Allow Edit? | Claude Code · shop · 4 min");
    expect(with_({ status: "waiting", reason: "question", detail: "Which currency first?" })).toBe("Which currency first? | Claude Code · shop · 4 min");
    expect(with_({ status: "waiting", reason: "question" })).toBe("Claude Code has a question | shop · 4 min");
    expect(with_({ status: "working", tool: "Edit" })).toBe("Add Apple Pay | Claude Code working: Edit · shop · 4 min");
    expect(with_({ status: "working", title: null })).toBe("Claude Code | Working · shop · 4 min");
    expect(with_({ status: "done" })).toBe("Add Apple Pay | Claude Code finished · shop · 4 min ago");
  });
  it("is one sentence to a screen reader, with the state in it once", () => {
    expect(saidRow(at(view("a"), [runs("npm run dev")], { site: "localhost:5173" }), NOW)).toBe("Dev server, localhost:5173, running, shop, 4 min");
    expect(saidRow(at(view("a"), [runs("npm test")]), NOW)).toBe("Tests running, shop, 4 min");
    expect(saidRow(at(view("a"), [ran("npx tsc", { exit: 1 })], { errors: "3 errors" }), NOW, true, 2)).toBe("Type check: 3 errors 2, failed, 4 min ago");
  });
  it("keeps the whole command for its tooltip", () => {
    expect(tipOf(at(view("a"), [ran("npm test -- --reporter=dot")]))).toBe(`Tests passed\nnpm test -- --reporter=dot\n${SHOP}`);
  });
  it("counts ages in minutes, hours and days", () => {
    expect([5_000, 4 * MIN, 59 * MIN, 120 * MIN, 25 * 60 * MIN, 80 * 60 * MIN].map(ageWords)).toEqual(["just now", "4 min", "59 min", "2 h", "1 day", "3 days"]);
  });
});

describe("one name everywhere", () => {
  const two = () => { const a = view("a"), b = view("b", { cwd: "/home/ana/code/kit", title: "bash · kit" }), c = view("c", { title: "zsh" }); const w = new Map([a, b, c].map((v) => [v.id, at(v, v.id === "c" ? [] : [ran("npm test", { cwd: v.cwd })]).work])); return dress([a, b, c], (v) => w.get(v.id)); };
  it("tells two of the same apart by their folders", () => expect(two().map((v) => v.title)).toEqual(["Tests passed · shop", "Tests passed · kit", "shop"]));
  it("is undone and done again without a trace", () => {
    const once = two(), again = dress(once, (v) => v.work);
    expect(again).toEqual(once);
    expect(dress(once, () => undefined)).toEqual([view("a"), view("b", { cwd: "/home/ana/code/kit", title: "bash · kit" }), view("c", { title: "zsh" })]);
    // The host's event that an agent started is put on the session as it was, not on its passing name.
    expect(withAgent(once[0] as SessionView, parseAgent({ id: "claude", status: "working" })).shellTitle).toBe("bash · shop");
    expect(withAgent(once[0] as SessionView, null)).toEqual(view("a"));
  });
  it("in Mini's sidebar, where something that will end is drawn as working", () => {
    const list = [at(view("a"), [runs("npm test")]), at(view("b"), [runs("ssh box")])];
    expect(sidebarEntries(list, "a").map((e) => [e.title, e.state])).toEqual([["Tests running", { active: true, loading: true }], ["On box", { active: false }]]);
  });
  it("in alerts a shell that ended, and one an agent runs in, go by their folder and not by what ran last", () => {
    const v = { ...at(view("a"), [ran("npm test")]), startedAt: NOW - 10 * MIN };
    expect(endedAlert(v, 0, NOW, false)?.data.title).toBe("shop");
    expect(watched([v], new Set(), false)[0]?.name).toBe("shop");
  });
});

describe("by project", () => {
  const make = (id: string, cwd: string, list: Ran[] = [], o: Partial<SessionView> = {}) => at(view(id, { cwd, ...o }), list.map((r) => ({ ...r, cwd })));
  const KIT = "/home/ana/code/kit";
  const list = () => [make("idle", SHOP), make("ended", SHOP, [], { ended: true }), make("done", KIT, [ran("npm test")]), make("up", SHOP, [runs("ssh box")]), make("busy", SHOP, [runs("npm test")]), make("failed", `${SHOP}/src`, [ran("npm test", { exit: 1 })])];
  it("in the order of the tabs, busy and failed ones first in each, ended ones apart", () => {
    expect(groups(list()).map((g) => [g.name, g.rows.map((v) => v.id), g.ended.map((v) => v.id)])).toEqual([["shop", ["busy", "failed", "up", "idle"], ["ended"]], ["kit", ["done"], []]]);
  });
  it("holds still while the person points at the list, with a new one at the end", () => {
    expect(groups(list(), ["idle", "up", "failed"], true)[0]?.rows.map((v) => v.id)).toEqual(["idle", "up", "failed", "busy"]);
  });
  it("two projects of one name say what they are in", () => {
    expect(groups([make("a", "/home/ana/code/web"), make("b", "/srv/web")]).map((g) => g.name)).toEqual(["code/web", "srv/web"]);
  });
});

describe("with what the host says of the repository", () => {
  const repo = { root: SHOP, branch: "rota-fix", commit: null };
  it("the project is the repository, with its branch, and deeper folders are inside it", () => {
    expect(projectOf(`${SHOP}/packages/ui/`, [`${SHOP}/packages/ui`], repo)).toEqual({ key: SHOP, name: "shop", sure: true, branch: "rota-fix" });
    expect(projectOf(SHOP, [], { root: `${SHOP}/`, branch: null, commit: "4f1d2c3" })).toMatchObject({ key: SHOP, branch: "at 4f1d2c3" });
    expect(projectOf(SHOP, [], { root: SHOP, branch: null, commit: null })).toEqual({ key: SHOP, name: "shop", sure: true });
  });
  it("a home folder kept in git is not the project of all in it, and an answer about elsewhere says nothing", () => {
    expect(projectOf(`${SHOP}/src`, [], { root: "/home/ana", branch: "main", commit: null })).toMatchObject({ key: SHOP });
    expect(projectOf(SHOP, [], { root: "/srv/web", branch: "main", commit: null })).toEqual(projectOf(SHOP));
  });
  it("reads only what makes sense", () => {
    expect(readRepo(repo)).toEqual(repo);
    expect(readRepo({ root: SHOP, branch: 3, commit: "" })).toEqual({ root: SHOP, branch: null, commit: null });
    for (const bad of [undefined, null, "x", {}, { root: "" }, { branch: "main" }]) expect(readRepo(bad)).toBeNull();
  });
  it("the branch stands once: in the group's name, or under a row that has no group", () => {
    const with_ = (id: string, r: typeof repo | null, o: Partial<SessionView> = {}) => { const v = view(id, o); return dress([v], () => workOf(v, { pick: null, project: projectOf(v.cwd, [], r), idle: NOW - MIN }))[0] as SessionView; };
    const v = with_("a", repo), ended = with_("b", { ...repo, branch: "old" }, { ended: true });
    expect(reads(v)).toMatch(/^shop \| rota-fix · Idle since/);
    expect(reads(v, true)).toMatch(/^shop \| Idle since/);
    expect(reads(ended)).toBe("shop | Ended");
    expect(groups([ended, v, with_("c", null, { cwd: "/home/ana/code/kit" })]).map((g) => [g.name, g.branch])).toEqual([["shop", "rota-fix"], ["kit", ""]]);
  });
  it("is in the launcher too", () => {
    const row = (id: string, cwd: string, r?: typeof repo) => ({ id, cwd, status: "running", ...(r ? { repo: r } : {}) });
    const s = sessionsScreen([row("a", SHOP, repo), row("b", "/home/ana/code/kit")], { work: { kept: null } });
    expect(readLauncherScreen(s)).not.toBeNull();
    expect((s as { sections: { title: string }[] }).sections.map((x) => x.title)).toEqual(["shop · rota-fix", "kit"]);
  });
});

describe("what is kept", () => {
  const kept = { sessions: { a: { title: "Tests: 2 failed", kind: "tests", state: "failed", at: NOW - 4 * MIN, cwd: SHOP, n: 7, running: false } }, roots: [] };
  it("reads back only what makes sense", () => {
    expect(readKept(kept)).toEqual(kept);
    for (const bad of [null, 3, [], { sessions: [] }, { sessions: { a: { title: "x" }, b: null, c: { ...kept.sessions.a, state: "toString" }, d: { ...kept.sessions.a, title: "" } }, roots: [1, ""] }]) expect(readKept(bad)).toEqual({ sessions: {}, roots: [] });
  });
  const host = (o: object = {}) => ({ id: "a", status: "running", cwd: SHOP, shell: "/bin/bash", shellIntegration: true, commandsEnded: 7, lastExitCode: 1, ...o });
  it("counts while no command has ended since, and the host's own word after that", () => {
    const name = (o = {}, k: unknown = kept) => workList([host(o)], k)[0]?.title;
    expect(name()).toBe("Tests: 2 failed");
    expect(name({ commandsEnded: 8 })).toBe("Last command failed");
    expect(name({ commandsEnded: 8, lastExitCode: 0 })).toBe("shop");
    expect(name({ cwd: "/home/ana/code/kit", lastExitCode: 0 })).toBe("kit");
    expect(name({ command: "npm run build", commandRunning: true })).toBe("Build running");
    expect(name({}, null)).toBe("Last command failed");
    // A shell without integration: the program in the foreground is all there is.
    expect(name({ shellIntegration: false, commandsEnded: 0, lastExitCode: null, foreground: { name: "nvim" } })).toBe("Neovim");
  });
  it("gives a name to a session whose age nobody knows", () => {
    const v = view("a"), got = workFromList(v, { commandRunning: true, command: "ssh box" }, undefined, projectOf(SHOP), [], NOW);
    expect(got.work).toMatchObject({ title: "On box", state: "up", at: null });
  });
  it("shows the launcher and the widget the same names, by project", () => {
    const list = [host(), host({ id: "b", cwd: "/home/ana/code/kit", command: "ssh box", commandRunning: true, commandsEnded: 0 })];
    const got = readLauncherScreen(sessionsScreen(list, { work: { kept } }));
    expect(got).toMatchObject({ screen: { sections: [{ title: "shop", items: [{ title: "Tests: 2 failed", tags: [{ text: "Failed", tone: "danger" }] }] }, { title: "kit", items: [{ title: "On box", tags: [{ text: "Running" }] }] }] } });
    expect(sessionsWidget(list, NOW, {}, workList(list, kept))).toMatchObject({ items: [{ title: "Tests: 2 failed" }, { title: "On box" }] });
    const many = sessionsScreen(Array.from({ length: 30 }, (_, i) => host({ id: `s${i}`, cwd: `/home/ana/code/p${i}` })), { work: { kept } });
    expect("sections" in many && many.sections.length).toBe(20);
    expect("sections" in many && many.sections.at(-1)).toMatchObject({ title: "Other projects", items: { length: 11 } });
  });
});

describe("a small picture", () => {
  const screen = (lines: string[], o: { type?: string; base?: number } = {}) => ({ rows: 30, cols: 80, buffer: { active: { type: o.type ?? "normal", baseY: o.base ?? 0, getLine: (i: number) => (lines[i] === undefined ? undefined : { translateToString: () => lines[i] ?? "" }) } } });
  it("has the last rows on screen, and a full-screen program from its top", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `row ${i}`);
    expect(pictureOf(screen([...lines, "", ""])).lines).toEqual(lines.slice(-24));
    expect(pictureOf(screen(lines, { type: "alternate" })).lines[0]).toBe("row 0");
    expect(pictureOf(screen([]))).toEqual({ lines: [], cols: 56 });
    expect(pictureFrom(`${"x".repeat(300)}\r\n$ \n`)).toEqual({ lines: ["x".repeat(110), "$ "], cols: 110 });
  });
  it("has the terminal's colours, letter by letter, where they are not the plain one", () => {
    type C = [string, number | null | [number, number, number], number?];
    const line = (cells: C[]) => ({
      translateToString: () => cells.map(([c, , w]) => (w === 0 ? "" : c || " ")).join("").trimEnd(), length: cells.length,
      getCell: (x: number) => { const c = cells[x]; return c && { getChars: () => c[0], getWidth: () => c[2] ?? 1, isFgRGB: () => Array.isArray(c[1]), isFgPalette: () => typeof c[1] === "number", getFgColor: () => (Array.isArray(c[1]) ? (c[1][0] << 16) | (c[1][1] << 8) | c[1][2] : c[1] ?? -1) }; },
    });
    const all = [line([["F", 1], ["A", 1], ["", 1], ["x", null], ["世", 9, 2], ["", 9, 0], ["y", [1, 2, 3]], ["z", 196]]), line([["$", null]])];
    const x = pictureOf({ rows: 3, cols: 8, buffer: { active: { type: "normal", baseY: 0, getLine: (i) => all[i] } } }, { red: "darkred", brightRed: "tomato" });
    expect(x.lines).toEqual(["FA x世yz", "$"]);
    expect(x.inks).toEqual([[{ from: 0, to: 2, color: "darkred" }, { from: 4, to: 5, color: "tomato" }, { from: 5, to: 6, color: "rgb(1 2 3)" }, { from: 6, to: 7, color: "rgb(255 0 0)" }], []]);
    expect([16, 231, 232, 255].map((n) => colorOf(n, {}))).toEqual(["rgb(0 0 0)", "rgb(255 255 255)", "rgb(8 8 8)", "rgb(238 238 238)"]);
  });
  it("shows a failure's last words, not its brackets", () => {
    expect(lastWords(["ok", "    expected: 1,", "    actual: 2", "  }", "", "────"], 2)).toEqual(["expected: 1,", "actual: 2"]);
    expect(lastWords(["", "}"], 3)).toEqual([]);
  });
});

it("has a key of its own only while the lab is on", () => {
  const e = { key: "R", ctrlKey: true, shiftKey: true, metaKey: false, altKey: false };
  expect(shortcutFor(e, "linux", false)).toBeNull();
  expect(shortcutFor(e, "linux", false, false, false, false, true)).toBe("overview");
  expect(shortcutFor({ ...e, key: "r", ctrlKey: false, metaKey: true }, "mac", false, false, false, false, true)).toBe("overview");
  expect(shortcutLabel("overview", "mac")).toBe("⌘⇧R");
});

it("tells of a name that was found out before the sessions are drawn, and is quiet while they are", () => {
  let told = 0;
  const w = new Works({ log: () => null, cwd: () => "", snapshot: async () => "", changed: () => { told++; }, keep: () => {} }, null);
  const list = (more: object = {}) => [{ id: "a", cwd: SHOP, status: "running", shellIntegration: true, ...more }];
  w.listed(list());
  expect(w.name([view("a")])[0]?.title).toBe("shop");
  expect(told).toBe(0);
  // The host's list says what runs; the views the app has are the same ones, so it would not draw again by itself.
  w.listed(list({ command: "ssh build-box", commandRunning: true }));
  expect(w.name([view("a")], true)[0]?.title).toBe("On build-box");
  expect(told).toBe(1);
  w.name([view("a")], true);
  expect(told).toBe(1);
  w.dispose();
});
