// Terminal's side of `coding.checks` (@mini/sdk/coding-checks): how the commands the Agent's chats wait for went. Only the Agent may
// open it, and it is told only of commands it named itself. `result` reads what the terminal still shows, on the person's press there.
import { mini } from "@mini/sdk";
import { CHECKS_FOLLOW, CHECKS_LIMITS, CHECKS_LINK, CHECKS_RESULT, CHECKS_VERSION, type CheckResult, parseFollow } from "@mini/sdk/coding-checks";
import type { LiveSession } from "./live";
import type { SameChat } from "./sameChat";
import { keepableCommand } from "./setups";

export const AGENT_APP = "dev.mini.agent";

export interface ChecksLinkDeps {
  same: SameChat;
  session(id: string): LiveSession | undefined;
  title(id: string): string;
}

const no = (say: string): CheckResult => ({ ok: false, say });

export function checksLink(d: ChecksLinkDeps): { changed(): void; close(): void } {
  const result = async (chat: unknown): Promise<CheckResult> => {
    const id = typeof chat === "string" ? d.same.placeOf(AGENT_APP, chat) : null, s = id ? d.session(id) : undefined, tell = id ? d.same.tell(id) : null, entry = s?.last.entry;
    if (!id || !s || !tell || !entry) return no("Another command has run there since. Look in Terminal");
    const { stillIntent } = await import("./stillFails");
    const { data, errors } = stillIntent({ entry, output: s.last.lines(entry), title: d.title(id), session: id }, tell);
    const a = data.attachments[0];
    if (!a) return no("Terminal could not say how it went. Look there");
    d.same.tellSent(id, entry, errors);
    return { ok: true, prompt: data.prompt, attachment: { ...a, kind: "terminal" } };
  };
  const link = mini.link?.provide(CHECKS_LINK, {
    version: CHECKS_VERSION,
    onOpen: (from) => from.appId === AGENT_APP,
    onCall: (name, args, from) => {
      if (from.appId !== AGENT_APP) return no("Only the Agent can ask for that");
      if (name === CHECKS_RESULT) return result((args as { chat?: unknown } | null)?.chat);
      const f = name === CHECKS_FOLLOW ? parseFollow(args) : null;
      if (!f || !d.session(f.session) || keepableCommand(f.command) !== f.command) return { ok: false };
      d.same.wait(f.session, f.command, f.cwd, { from: AGENT_APP, chat: f.chat }, f.session, f.since);
      return { ok: true };
    },
  });
  // At most a few short lines: a long command or folder is left out rather than the state not fitting.
  const changed = () => {
    let checks = d.same.checks(AGENT_APP).slice(0, CHECKS_LIMITS.checks);
    while (checks.length && JSON.stringify({ v: 1, checks }).length > 7900) checks = checks.slice(0, -1);
    link?.publish({ v: 1, checks });
  };
  return { changed, close: () => link?.close() };
}
