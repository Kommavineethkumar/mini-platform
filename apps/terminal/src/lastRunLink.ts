// Terminal's side of `coding.lastrun` (@mini/sdk/last-run): the Editor's "Errors from your last run, in the code", and the Agent's
// "From your work" in its Add menu. Nothing is read, kept or loaded until one of them opens the link, and all of it goes when the
// last one closes it.
//
// Running a command is the person's press in Terminal (lastActions.ts `byPerson`), and another app's word is not that press. So
// `again` never presses Enter: it brings the session of that very run forward and puts its command at the prompt, and only when
// the shell sits at an empty one, in the folder the command ran in. It takes the run's id and nothing else.
//
// `ended` is the Editor's word that a command it ran itself is over, for "It passed before": the files are looked at, nothing runs.
//
// `read` is for the Agent, on the person's press there: the run as "Ask the Agent about it" hands it over (askLast.ts), so what
// looks like a secret is covered. Nothing is sent by it.
import { mini } from "@mini/sdk";
import { LAST_RUN_AGAIN, LAST_RUN_DISMISS, LAST_RUN_ENDED, LAST_RUN_LINK, LAST_RUN_READ, LAST_RUN_VERSION, type LastRunAnswer, type LastRunWords } from "@mini/sdk/last-run";
import type { RunSince } from "@mini/sdk/since-pass";
import type { LastRuns } from "./lastRun";
import type { LiveSession } from "./live";
import { projectFiles } from "./projectFiles";
import { rerunPlan } from "./rerun";
import type { ServerSaid } from "./serverErrors";
import { putCommand } from "./setupsLab";

const EDITOR_APP = "dev.mini.editor", AGENT_APP = "dev.mini.agent";

export interface LastRunLinkDeps {
  sessions(): ReadonlyMap<string, LiveSession>;
  /** Whether a coding agent runs in the session. */
  agent(id: string): boolean;
  /** Bring Terminal and this session forward. */
  show(id: string): void;
  /** The Editor began to ask, or stopped: the errors of what keeps running are read for it (servers.tsx). */
  asked(): void;
  /** The person has seen the errors of what runs there. */
  dismiss(id: string): void;
  /** What to do after a command fails (Labs) is on: passes are remembered. */
  remembers(): boolean;
}

export interface LastRunLink {
  started(id: string): void;
  ended(id: string): void;
  printed(id: string): void;
  /** Somebody asks. */
  readonly asks: boolean;
  /** The errors of the command that keeps running in this session; null: none any more. */
  server(id: string, said: ServerSaid | null): void;
  close(): void;
}

const no = (say: string): { ok: false; say: string } => ({ ok: false, say });

export function lastRunLink(d: LastRunLinkDeps): LastRunLink {
  let open = 0, turn = 0, closed = false, runs: LastRuns | null = null;

  const again = async (id: unknown): Promise<LastRunAnswer> => {
    const at = runs?.place(id), s = at && d.sessions().get(at.session);
    if (!at) return no("There is a newer run now. Look at its errors first");
    if (!s || s.ended) return no("That terminal session has closed. Open a new one to run the command");
    const plan = rerunPlan(at.entry, s.rerunNow(d.agent(at.session)), s.cwd);
    if (plan.do === "no") return no(plan.say);
    if (plan.do === "prompt") return no("This command has several lines. Run it again in Terminal");
    if (at.entry.cwd && s.cwd && at.entry.cwd !== s.cwd) return no("That terminal is in another folder now. Go back there to run the command again");
    d.show(at.session);
    // The same careful way as a command another app sends along: at a prompt nothing was typed at, and never with Enter.
    void putCommand(() => (closed ? undefined : d.sessions().get(at.session)), plan.command, () => !closed)
      .then((put) => { if (!put && !closed) mini.ui.toast("The command could not be put at the prompt. Press the up arrow in the terminal to bring it back"); });
    return { ok: true };
  };

  const read = async (id: unknown): Promise<LastRunWords> => {
    const at = runs?.place(id), s = at && d.sessions().get(at.session);
    if (!at) return no("There is a newer run now. Add it again");
    const { askLastIntent } = await import("./askLast");
    const live = at.entry.running ? s?.errorsNow?.said : undefined;
    const said = askLastIntent({ ...(live ? { live } : {}), entry: at.entry, output: s ? s.last.lines(at.entry) : null, title: "Terminal", session: at.session }).data.attachments[0];
    return said ? { ok: true, title: said.title, text: said.text, ...(said.ran ? { ran: said.ran } : {}) } : no("Terminal could not read that command");
  };

  /** A command the Editor ran itself: no session of this view need show it (since/passes.ts). */
  const ended = async (args: unknown): Promise<RunSince | null> => {
    if (!d.remembers()) return null;
    const [{ endedNow, sinceData }, { parseRunEnded }] = await Promise.all([import("./since/passes"), import("@mini/sdk/since-pass")]), e = parseRunEnded(args);
    if (!e) return null;
    const s = await endedNow(e)?.catch(() => null), since = s && sinceData(e.command, s);
    return s ? { passedAt: s.passedAt, changed: s.changed ? s.changed.length : null, ...(since ? { since } : {}) } : null;
  };

  const begin = async () => {
    const mine = ++turn;
    const [{ LastRuns }, { placeGoTests }] = await Promise.all([import("./lastRun"), import("@mini/kit/src/goPackages")]);
    if (closed || !open || mine !== turn || runs) return;
    runs = new LastRuns({ sessions: () => d.sessions(), publish: (state) => link?.publish(state), place: (run, e) => placeGoTests(run, e, projectFiles) });
    runs.begin();
    d.asked();
  };

  const link = mini.link?.provide(LAST_RUN_LINK, {
    version: LAST_RUN_VERSION,
    onOpen: (from) => {
      if (from.appId !== EDITOR_APP && from.appId !== AGENT_APP) return false;
      open++;
      void begin().catch(() => { /* the reader did not load: nobody is told anything, and it asks again when it opens */ });
      return true;
    },
    onClose: () => {
      if (open > 0 && --open === 0) { runs?.close(); runs = null; link?.publish({ v: 1, run: null }); d.asked(); }
    },
    onCall: (name, args, from) => {
      if (name === LAST_RUN_READ && from.appId === AGENT_APP) return read((args as { id?: unknown } | null)?.id);
      if (name === LAST_RUN_DISMISS && from.appId === EDITOR_APP) {
        const at = runs?.place((args as { id?: unknown } | null)?.id);
        if (at) d.dismiss(at.session);
        return { ok: true };
      }
      if (name === LAST_RUN_ENDED && from.appId === EDITOR_APP) return ended(args);
      if (name !== LAST_RUN_AGAIN || from.appId !== EDITOR_APP) return no("Only the Editor can ask for that");
      return again((args as { id?: unknown } | null)?.id);
    },
  });

  /** The terminal has taken in the rest of what came with the mark by then. */
  const soon = (what: (r: LastRuns) => void) => { if (runs) setTimeout(() => { if (runs) what(runs); }, 0); };
  return {
    started: (id) => soon((r) => r.started(id)),
    ended: (id) => soon((r) => r.ended(id)),
    printed: (id) => runs?.printed(id),
    get asks() { return runs !== null; },
    server: (id, said) => runs?.server(id, said),
    close: () => { closed = true; runs?.close(); runs = null; link?.close(); },
  };
}
