// docs/apps/raycast/jump-to-mini-tab.sh, run for real with a fake `mini` (prints a fixed tab list) and a fake `open` (records what it was given)
// first on PATH. It needs macOS: the script reads the list with /usr/bin/osascript. Raycast itself is outside any harness.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// vitest runs from apps/browser.
const SCRIPT = resolve(process.cwd(), "../../docs/apps/raycast/jump-to-mini-tab.sh");
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });

type T = { id: string; title?: string; url?: string; agent?: boolean; snoozedUntil?: number | null; lastActive?: number };
function run(query: string, list: T[] | "broken") {
  const dir = mkdtempSync(join(tmpdir(), "raycast-"));
  made.push(dir);
  const fake = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/bin/bash\n${body}\n`); chmodSync(join(dir, name), 0o755); };
  fake("mini", list === "broken" ? "exit 1" : `cat <<'JSON'\n${JSON.stringify({ tabs: list })}\nJSON`);
  fake("open", `printf '%s' "$1" > "${join(dir, "opened")}"`);
  const r = spawnSync("/bin/bash", [SCRIPT, query], { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, MINI_BIN: join(dir, "mini") }, encoding: "utf8" });
  const opened = existsSync(join(dir, "opened")) ? readFileSync(join(dir, "opened"), "utf8") : null;
  return { status: r.status, out: r.stdout.trim(), opened };
}
const link = (id: string) => `mini://open?app=dev.mini.browser&view=main&tab=${id}`;

describe.skipIf(process.platform !== "darwin")("the Raycast script that jumps to a Mini tab", () => {
  it("it_opens_the_link_for_the_best_matching_tab", () => {
    const r = run("docs", [{ id: "t_a", title: "Mail" }, { id: "t_b", title: "Docs home" }]);
    expect(r).toMatchObject({ status: 0, opened: link("t_b") });
    expect(r.out).toBe("Jumped to Docs home");
  });

  it("a_title_that_starts_with_the_text_beats_one_that_only_contains_it_beats_an_address_match", () => {
    const tabs = [
      { id: "t_url", title: "Other", url: "https://notes.example/" },
      { id: "t_in", title: "My notes" },
      { id: "t_start", title: "Notes today" },
    ];
    expect(run("notes", tabs).opened).toBe(link("t_start"));
    expect(run("notes", tabs.slice(0, 2)).opened).toBe(link("t_in"));
    expect(run("notes", tabs.slice(0, 1)).opened).toBe(link("t_url"));
  });

  it("ties_go_to_the_most_recently_used_tab", () => {
    expect(run("mail", [{ id: "t_old", title: "Mail", lastActive: 1 }, { id: "t_new", title: "Mail", lastActive: 9 }, { id: "t_mid", title: "Mail", lastActive: 5 }]).opened).toBe(link("t_new"));
  });

  it("agent_and_snoozed_tabs_are_never_picked", () => {
    const r = run("mail", [{ id: "t_ag", title: "Mail", agent: true }, { id: "t_sn", title: "Mail", snoozedUntil: 99 }]);
    expect(r).toMatchObject({ status: 1, opened: null });
    expect(run("mail", [{ id: "t_ag", title: "Mail", agent: true }, { id: "t_ok", title: "Mail" }]).opened).toBe(link("t_ok"));
  });

  it("no_match_exits_1_and_opens_nothing", () => {
    const r = run("zzz", [{ id: "t_a", title: "Mail" }]);
    expect(r).toMatchObject({ status: 1, opened: null });
    expect(r.out).toBe('No open tab matches "zzz"');
  });

  it("a_list_that_cannot_be_read_exits_1_and_opens_nothing", () => {
    const r = run("mail", "broken");
    expect(r).toMatchObject({ status: 1, opened: null });
    expect(r.out).toBe("Open Mini first (or approve the request in Mini)");
  });

  it("a_query_of_only_spaces_is_asked_for_again_and_opens_nothing", () => {
    const r = run("   ", [{ id: "t_a", title: "Mail" }]);
    expect(r).toMatchObject({ status: 1, opened: null });
    expect(r.out).toBe("Type part of a tab's name");
  });

  it("an_id_with_a_shell_character_is_not_opened", () => {
    const r = run("mail", [{ id: "a;b", title: "Mail" }]);
    expect(r).toMatchObject({ status: 1, opened: null });
    expect(r.out).toBe("Mini sent back a tab Raycast cannot open");
  });
});
