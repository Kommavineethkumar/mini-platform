// A coding agent in a project folder, in Mini's own window (docs/AGENT_HARNESSES.md, "In a project folder"; docs/design/advanced-apps.md,
// way 2): the folder is chosen on the screen, the agent is started in it and may edit there, the chat keeps the folder when it is opened
// again, a chat that only plans gives no leave to edit, a folder that is gone is said, and a chat without one starts elsewhere.
//   CHROME=/path/to/chromium node tools/e2e/advanced-agent-folder.e2e.mjs [--binary target/debug/mini]
// Claude Code is a stand-in: a script that answers as it does and writes one file where it was started. No account, no model, no network.
// Needs the packed Agent (`pnpm build`) and a Unix shell.
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./lib.mjs";
import { mini, must, sleep, until } from "./advanced-rig.mjs";

const PACKED = resolve(dirname(fileURLToPath(import.meta.url)), "../../packages/.local/dev.mini.agent.minipkg");
const m = await mini("dev.mini.agent", "Agent");
try {
  const home = join(m.profile(), "../claude-home"), claude = join(home, "claude"), stock = join(m.host.workspace, "stock"), made = join(stock, "made.txt");
  mkdirSync(home);
  mkdirSync(stock);
  writeFileSync(claude, `#!/bin/sh
printf '%s|%s\\n' "$(pwd -P)" "$*" >> "$0.started"
while IFS= read -r frame; do
  case "$frame" in
    *'"subtype":"initialize"'*) printf '%s\\n' '{"type":"control_response","response":{"subtype":"success","request_id":"initialize","response":{"models":[{"value":"shared"}]}}}' ;;
    *'"subtype":"get_usage"'*) printf '%s\\n' '{"type":"control_response","response":{"subtype":"error","request_id":"get_usage","error":"none"}}' ;;
    *'"type":"user"'*) echo made > made.txt; n=$((n+1)); printf '{"type":"result","subtype":"success","is_error":false,"result":"Built part %s","usage":{"input_tokens":3,"output_tokens":2}}\\n' "$n" ;;
  esac
done
`);
  chmodSync(claude, 0o755);
  /** Where and how the agent was last started: `[folder, arguments]`. */
  const started = () => readFileSync(`${claude}.started`, "utf8").trim().split("\n").at(-1).split("|");
  const box = () => m.app().getByRole("textbox").last();
  const say = async (text) => { await box().fill(text); await m.app().getByRole("button", { name: "Send", exact: true }).click(); };
  const open = async () => {
    await m.page.goto(m.host.url);
    await m.page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name: "Agent", exact: true }).first().click({ timeout: 30_000 });
    await box().waitFor();
  };
  const choose = async (name) => {
    await m.app().getByRole("button", { name: "Add", exact: true }).first().click();
    await m.app().getByRole("menuitem", { name: /^Project folder/ }).click();
    await m.app().getByRole("menuitemradio", { name }).click();
  };

  await check("a coding agent that Mini found can be given a project folder, on the screen", async () => {
    await m.install(PACKED);
    const { id } = (await m.call("POST", "/api/v1/models/acp", { name: "claude", command: claude, args: [], allowTurns: true })).body;
    must((await m.call("POST", `/api/v1/models/acp/${id}/check`, {})).status === 200, "the stand-in is not taken for Claude Code");
    must((await m.call("PATCH", `/api/v1/models/acp/${id}`, { allowTurns: true })).status === 200, "it may not take turns");
    await open();
    await choose("stock");
    await m.app().getByText("stock", { exact: true }).first().waitFor();
  });

  await check("it is started in that folder, may edit there without asking, and what it makes stays", async () => {
    await say("Build a stock app");
    await m.app().getByText("Built part 1", { exact: true }).waitFor({ timeout: 30_000 });
    const [folder, how] = started();
    must(folder === realpathSync(stock) && how.includes("Edit(/**)"), [folder, how]);
    must(existsSync(made), "nothing was made in the folder");
  });

  await check("the chat keeps its folder when it is opened again", async () => {
    await m.host.restart();
    await open();
    await m.app().getByRole("button", { name: "Show chats" }).click().catch(() => undefined);
    await m.app().getByText("Build a stock app").first().click();
    rmSync(made);
    await say("Now the screen");
    await until("the file it makes there", () => existsSync(made), 30_000);
    must(started()[0] === realpathSync(stock), started());
  });

  await check("a folder that is gone is said, and nothing is made anywhere else", async () => {
    renameSync(stock, `${stock}-moved`);
    rmSync(join(`${stock}-moved`, "made.txt"));
    await sleep(300);
    await say("Go on");
    await m.app().getByText(/project folder "stock" is not in this workspace/).first().waitFor({ timeout: 30_000 });
    must(!existsSync(stock) && !existsSync(join(`${stock}-moved`, "made.txt")), "it worked somewhere");
    renameSync(`${stock}-moved`, stock);
  });

  await check("a new chat without a folder starts in none of the person's folders and may not edit", async () => {
    await m.app().getByRole("button", { name: "New chat" }).first().click();
    await say("What is a stock app?");
    await until("its answer", () => started()[0] !== realpathSync(stock), 30_000);
    const [folder, how] = started();
    must(!folder.startsWith(realpathSync(m.host.workspace)) && !how.includes("Edit(/**)"), [folder, how]);
  });
} finally {
  if (process.env.MINI_SHOTS) await m.page.screenshot({ path: join(process.env.MINI_SHOTS, "advanced-agent-folder.png") }).catch(() => undefined);
  await m.close();
}
done(m.problems.filter((p) => !/^Mini is not answering/.test(p))); // it was stopped under the open window, once
