// Project set-ups: what is kept of the open tabs, what is refused, reading back what storage holds, and where panes go on opening.
import { describe, expect, it } from "vitest";
import { pane, panes, split, type Layout, type Tab } from "../src/layout";
import {
  SETUPS_MAX, SETUP_TABS_MAX, capture, commandKey, keepableCommand, mapLayout, onlyTicked, openedWords, placePane, readSetups, setupLine, unputWords, withSetup, type OpeningTab, type Setup, type SetupTab,
} from "../src/setups";

const tab = (key: string, layout: Layout, focus = panes(layout)[0] ?? "", name = ""): Tab => ({ key, name, layout, focus });
const three = split(split(pane("a"), "a", "b", "row"), "b", "c", "col");
const plain = (cwd: string): SetupTab => ({ name: "", layout: pane("0"), focus: "0", panes: [{ cwd }] });
const one = (name: string, cwd = "/w"): Setup => ({ id: name, name, tabs: [plain(cwd)] });

describe("commands that may be kept", () => {
  it("keeps ordinary ones, trimmed", () => {
    for (const c of ["npm run dev", "cargo test -p mini-host", "git commit --author 'A B'", "ls -la | grep x", "ssh deploy@host", "docker run -p 80:80 web", "psql -U me db", "PORT=3000 npm start", "curl -s https://example.com/api/v1/items?page=2", "git show 3fa85f6457174562b3fc2c963f66afa6"])
      expect(keepableCommand(`  ${c} `), c).toBe(c);
  });
  it("refuses secrets however they are written", () => {
    for (const c of [
      "API_KEY=abc npm start", "deploy --token abc", "deploy --token=abc", "x --client-secret y", "PIN=1234 run", "curl -H 'Authorization: Bearer abc'", "git clone https://me:pw@host/r",
      "sshpass -p hunter2 ssh host", "mysql -u root -phunter2", "curl -u me:pw https://h", "curl -ume:pw https://h", "curl --user me:pw https://h", "echo ghp_abcdefghijklmnopqrstuvwx",
      "curl https://hooks.example.com/services/aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z", "login 4111111111111111", "export AWS=AKIAABCDEFGHIJKLMNOP",
    ]) expect(keepableCommand(c), c).toBeNull();
  });
  it("refuses a password given to a program's own short option, a cookie, and a name and value apart", () => {
    for (const c of [
      "redis-cli -a hunter2", "docker login -u me -p hunter2", "docker login -phunter2 host", "mongosh -u me -p hunter2", "sqlcmd -S h -P hunter2", "ldapsearch -D cn=x -w hunter2", "openssl x509 -passin pass:hunter2",
      "echo hunter2 | sudo -S ls", "htpasswd -b file me hunter2", "smbclient //h/s -U me%hunter2", "unzip -P hunter2 a.zip", "tool --pass hunter2", "curl 'https://h/?key=abc'", "curl -H 'X-Api-Key: abc' h",
      "curl -b 'session=abc' h", "aws configure set aws_secret_access_key abc", "npm config set //r/:_authToken abc", "set -x TOKEN abc", "setenv API_KEY abc",
    ]) expect(keepableCommand(c), c).toBeNull();
    for (const c of ["mkdir -p src/a", "ssh -p 22 host", "redis-cli -p 6379", "cp -a x y", "mysql -p db"]) expect(keepableCommand(c), c).toBe(c);
  });
  it("reads a long awkward line quickly", () => {
    const t = performance.now();
    for (const c of ["a login ", "mysql -x ", "openssl -", "x:/_", "sudo - ", "a", "htpasswd -"]) keepableCommand(c.repeat(1000).slice(0, 999));
    expect(performance.now() - t).toBeLessThan(500);
  });
  it("refuses what could press Enter or is not a line", () => {
    for (const c of ["a\nb", "a\rb", "a\u001b[201~b", "a\u0085b", "a\u2028b", "ls \u202egnp.sh", "", "   ", "x".repeat(1001), 5, null, {}]) expect(keepableCommand(c)).toBeNull();
  });
});

describe("saving", () => {
  it("keeps splits, order, focus, folders and names, and never a session id or a broadcast", () => {
    const got = capture([{ ...tab("k", three, "c", "Web"), broadcast: true }, tab("k2", pane("z"))], (id) => ({ cwd: `/${id}`, ...(id === "b" ? { name: "api", command: "npm test" } : {}) }));
    expect(got.left).toBe(0);
    expect(got.tabs[0]).toEqual({
      name: "Web", focus: "2", panes: [{ cwd: "/a" }, { cwd: "/b", name: "api", command: "npm test" }, { cwd: "/c" }],
      layout: { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: "0" }, b: { kind: "split", dir: "col", ratio: 0.5, a: { kind: "pane", id: "1" }, b: { kind: "pane", id: "2" } } },
    });
    expect(got.tabs[1]?.layout).toEqual(pane("0"));
    // What was saved reads back the same.
    expect(readSetups(JSON.parse(JSON.stringify([{ id: "s", name: "S", tabs: got.tabs }])))[0]?.tabs).toEqual(got.tabs);
  });
  it("stops at the most tabs and says how many were left", () => {
    const got = capture(Array.from({ length: SETUP_TABS_MAX + 3 }, (_, i) => tab(`k${i}`, pane(`s${i}`))), () => ({}));
    expect([got.tabs.length, got.left]).toEqual([SETUP_TABS_MAX, 3]);
    const big = () => { let l: Layout = pane("p0"); for (let i = 1; i < 8; i++) l = split(l, `p${i - 1}`, `p${i}`, "row"); return l; };
    expect(capture(Array.from({ length: 5 }, (_, i) => tab(`k${i}`, big())), () => ({})).left).toBe(1); // 40 terminals: over the host's 32
  });
  it("keeps only ticked commands", () => {
    const { tabs } = capture([tab("k", three)], (id) => ({ command: `run ${id}` }));
    expect(onlyTicked(tabs, new Set([commandKey(0, 1)]))[0]?.panes).toEqual([{}, { command: "run b" }, {}]);
    expect(onlyTicked(tabs, new Set())[0]?.panes).toEqual([{}, {}, {}]);
  });
  it("replaces the one with the same name in its place, and refuses one too many", () => {
    const list = Array.from({ length: SETUPS_MAX }, (_, i) => one(`n${i}`));
    expect(withSetup(list, one("new"))).toBeNull();
    const next = withSetup(list, { ...one(" N3 ", "/other"), id: "fresh" });
    expect(next).toHaveLength(SETUPS_MAX);
    expect(next?.[3]).toMatchObject({ id: "n3", tabs: [{ panes: [{ cwd: "/other" }] }] });
  });
});

describe("reading back", () => {
  it("drops anything that is not a set-up", () => {
    for (const raw of [null, "x", {}, [null, 1, {}, { id: "a", name: "A" }, { id: "a", name: "A", tabs: [] }, { id: "", name: "A", tabs: one("x").tabs }, { id: "a", name: "  ", tabs: one("x").tabs }]]) expect(readSetups(raw)).toEqual([]);
  });
  it("drops a tab whose panes and splits do not match, and keeps the others", () => {
    const good = plain("/w");
    const two = { ...good, layout: split(pane("0"), "0", "1", "row") };
    const bad = [two, { ...good, layout: pane("7") }, { ...two, panes: [{}, {}], layout: split(pane("1"), "1", "0", "row") }, { ...two, panes: [{}, {}], layout: split(pane("0"), "0", "0", "row") }, { ...good, layout: { kind: "x" } }, { ...good, panes: "no" }];
    expect(readSetups([{ id: "a", name: "A", tabs: [...bad, good] }])).toEqual([{ id: "a", name: "A", tabs: [good] }]);
  });
  it("cleans fields, checks commands again, and caps the list", () => {
    const [s] = readSetups([{ id: "a", name: "A".repeat(99), extra: 1, tabs: [{ name: 4, layout: pane("0"), focus: "9", panes: [{ cwd: "/a\u0000b", name: 3, command: "deploy --token abc", more: 1 }] }] }]);
    expect(s).toEqual({ id: "a", name: "A".repeat(60), tabs: [{ name: "", layout: pane("0"), focus: "0", panes: [{}] }] });
    expect(readSetups(Array.from({ length: 50 }, (_, i) => one(`n${i}`)))).toHaveLength(SETUPS_MAX);
    expect(readSetups([one("a"), one("a")])).toHaveLength(1);
  });
});

describe("opening", () => {
  const shape: SetupTab = { name: "Web", layout: split(split(pane("0"), "0", "1", "row"), "1", "2", "col"), focus: "2", panes: [{}, {}, {}] };
  const run = (start: Tab[], between: (tabs: Tab[], n: number) => Tab[] = (t) => t) => {
    const at: OpeningTab = { key: "new", tab: shape, ids: new Map() };
    let tabs = start;
    // Host ids that look like places must not be mixed up with them.
    for (const [i, id] of ["2", "0", "1"].entries()) { tabs = between(placePane(tabs, at, String(i), id), i); at.ids.set(String(i), id); }
    return tabs;
  };
  it("adds the tab after the others, with its splits, name and focus", () => {
    const mine = tab("mine", pane("m"));
    const got = run([mine]);
    expect(got[0]).toBe(mine);
    expect(got[1]).toEqual({ key: "new", name: "Web", focus: "1", layout: mapLayout(three, (id) => ({ a: "2", b: "0", c: "1" })[id]) });
  });
  it("closes the gap of a pane that was closed or never opened", () => {
    expect(mapLayout(three, (id) => (id === "b" ? undefined : id))).toEqual({ kind: "split", dir: "row", ratio: 0.5, a: pane("a"), b: pane("c") });
    expect(mapLayout(three, () => undefined)).toBeNull();
  });
  it("leaves a tab alone that the person closed or split meanwhile", () => {
    const closed = run([], (t, n) => (n === 0 ? [] : t));
    expect(closed.map((t) => panes(t.layout))).toEqual([["0", "1"]]);
    const theirs = run([], (t, n) => (n === 0 ? t.map((x) => ({ ...x, layout: split(x.layout, "2", "own", "row") })) : t));
    expect(theirs.map((t) => panes(t.layout))).toEqual([["2", "own"], ["0"], ["1"]]);
    expect(new Set(theirs.map((t) => t.key)).size).toBe(3);
  });
});

it("says what is in one and how opening went, in words", () => {
  const s: Setup = { id: "a", name: "A", tabs: [{ ...plain("/w/web"), panes: [{ cwd: "/w/web", command: "npm run dev" }] }, plain("/w/api"), plain("")] };
  expect(setupLine(s)).toBe("3 tabs · web, api, Default folder · 1 command");
  const o = { name: "A", tabs: 1, panes: 1, asked: 1, gone: [] };
  expect(openedWords(o)).toBe("Opened “A”: 1 tab");
  expect(openedWords({ ...o, gone: ["/old"] })).toBe("Opened “A”: 1 tab. /old is gone or can't be opened, so the default folder was used");
  expect(unputWords("A", 2)).toBe("2 commands of “A” could not be put at the prompt");
  expect(openedWords({ ...o, panes: 2, asked: 3, gone: ["/a", "/b", "/a"] })).toBe("Opened 2 of the 3 terminals in “A”. 2 folders are gone or can't be opened, so the default folder was used");
  expect(openedWords({ ...o, panes: 0 })).toBe("“A” could not be opened");
});
