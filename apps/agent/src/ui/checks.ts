// How the command under a fix went, once the person ran it again in Terminal (`coding.checks`, @mini/sdk/coding-checks). Open only
// while such a line is on screen, and told only of commands the Agent named. Nothing runs and nothing is sent from here.
import { useEffect, useState } from "preact/hooks";
import { CHECKS_FOLLOW, CHECKS_LINK, CHECKS_RANGE, CHECKS_RESULT, type CodingCheck, parseCheckResult, parseChecks } from "@mini/sdk/coding-checks";
import type { LinkConsumer } from "@mini/sdk/link";
import { parseLaunch } from "../core/launch";
import type { RanCommand } from "../core/types";
import { toastError } from "./common";
import type { Controller } from "./controller";

/** How often "2 min ago" is read again. */
const TICK_MS = 30_000;
let link: LinkConsumer | null = null;

const bare = (folder: string): string => folder.replace(/(?<=.)[\\/]+$/, "");

/** The one about this chat's command, in this folder, and only a run that began after the fix. */
export function checkFor(checks: readonly CodingCheck[], chat: string, ran: RanCommand, cwd: string | undefined, since: number): CodingCheck | undefined {
  const c = checks.find((x) => x.chat === chat && x.command === ran.command && (!cwd || !x.folder || bare(x.folder) === bare(cwd)));
  if (!c) return undefined;
  const last = c.last && c.last.startedAt >= since ? c.last : null;
  return last || c.running ? { ...c, last } : undefined;
}

export function useCheck(c: Controller, chat: string, ran: RanCommand | undefined, place: { cwd?: string; session?: string }, since: number): CodingCheck | undefined {
  const [checks, setChecks] = useState<CodingCheck[]>([]);
  const [, tick] = useState(0);
  const command = ran?.command, { cwd, session } = place;
  useEffect(() => {
    const api = c.mini.link;
    if (!command || !api) return;
    const mine = api.consume(CHECKS_LINK, { range: CHECKS_RANGE });
    link = mine;
    let told = false;
    const follow = (s: { state: string }) => {
      if (s.state !== "up") { told = false; return; }
      // Also when the person runs it again there by themselves: Terminal then knows which chat it is about.
      if (told || !session) return;
      told = true;
      void mine.call(CHECKS_FOLLOW, { chat, command, session, since, ...(cwd ? { cwd } : {}) }).catch(() => { /* the line says to run it again, as before */ });
    };
    const offs = [mine.on("status", follow), mine.on("state", (v) => setChecks(parseChecks(v)))];
    follow(mine.status);
    const timer = setInterval(() => tick((n) => n + 1), TICK_MS);
    return () => { clearInterval(timer); for (const off of offs) off(); mine.close(); if (link === mine) link = null; setChecks([]); };
  }, [c, chat, command, cwd, session, since]);
  return ran ? checkFor(checks, chat, ran, cwd, since) : undefined;
}

/** "Add the result": what Terminal's own "Tell the Agent it still fails" would put in this chat's message box. */
export async function addCheckResult(c: Controller, chat: string): Promise<void> {
  const from = link;
  if (!from) { toastError(c, "Terminal is not open. Run the command there again."); return; }
  const r = await from.call(CHECKS_RESULT, { chat }).then(parseCheckResult, () => parseCheckResult(null));
  if (!r.ok) { toastError(c, `${r.say}.`); return; }
  if (c.state.conv?.id === chat) c.applyResult(parseLaunch({ prefill: r.prompt, attachments: [r.attachment], source: "terminal" }));
}
