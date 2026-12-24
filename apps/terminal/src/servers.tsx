// "Running at localhost:5173" where the bar says "Running 0:07", with Open and Copy address, while the command that printed the
// address runs; "Port 3000 is already in use" where it would say "Failed", with the way to the session that serves there. Nothing
// opens, stops or runs by itself. What counts is serving.ts, the reading is serverWatch.ts.
import { Button, IconButton, Pill } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { cmdPill } from "./cmdStatus";
import { copyToClipboard, type LiveSession } from "./live";
import { samePlace, servingWords, takenWords, type Serving } from "./serving";
import { ServerWatch } from "./serverWatch";
import type { ServerErrors, ServerSaid } from "./serverErrors";
import type { Site } from "./localSite";
import { type SiteLink, siteLink, siteToTell } from "./siteLink";
import "./servers.css";

export interface ServersDeps {
  activeId: string | null;
  live(id: string): LiveSession | undefined;
  /** A coding agent runs in the session: what it prints is its own words. */
  agent(id: string): boolean;
  /** A narrow bar. */
  short: boolean;
  /** Beside the terminal when there is room for it. */
  open(url: string): void;
  /** Bring a session to the front. */
  select(id: string): void;
  /** Errors of what keeps running are read: for the line at the foot of the pane (Labs, What to do after a command fails), or the Editor asks. */
  wants(): boolean;
  tell(id: string, said: ServerSaid | null): void;
}

export interface Servers {
  /** Somebody began to want the errors of what keeps running, or stopped. */
  look(): void;
  /** The person has seen them. */
  dismiss(id: string): void;
  printed(id: string): void;
  started(id: string): void;
  ended(id: string, exit: number | null): void;
  /** Where the session's running command serves: "localhost:5173". */
  at(id: string): string | undefined;
  /** Open is offered for this address already (Labs, Open what just started, leaves it out). */
  offers(site: Site): boolean;
  /** In place of the bar's status pill. */
  pill(now: ReturnType<typeof cmdPill> | null, show: () => void): JSX.Element | null;
  /** What can be done about it, after the pill. */
  buttons: JSX.Element | null;
  /** For a screen reader, once. */
  said: string;
}

/** Loaded once somebody wants the errors of what keeps running. */
let Reader: typeof ServerErrors | null = null;

export function useServers(d: ServersDeps): Servers {
  const [, redraw] = useState(0);
  const now = useRef(d);
  now.current = d;
  const watches = useRef(new Map<string, { pane: LiveSession; watch: ServerWatch }>()).current;
  useEffect(() => () => { for (const w of watches.values()) w.watch.close(); watches.clear(); }, [watches]);

  /** The session's watch; a session that closed, or was replaced, takes its own along. */
  const of = (id: string): ServerWatch | undefined => {
    const pane = now.current.live(id), was = watches.get(id);
    if (was && was.pane === pane) return was.watch;
    was?.watch.close(); watches.delete(id);
    if (!pane?.last) return undefined; // not drawn yet
    const watch: ServerWatch = new ServerWatch(pane, () => now.current.agent(id), () => redraw((n) => n + 1), {
      reader: () => {
        if (!now.current.wants()) return null;
        if (!Reader) void import("./serverErrors").then((m) => { Reader = m.ServerErrors; lookAll(); }, () => { /* asked for again with the next line */ });
        return Reader;
      },
      tell: (said) => { pane.serverSaid(said && { said, dismiss: () => watch.dismiss() }); now.current.tell(id, said); },
    });
    watches.set(id, { pane, watch });
    return watch;
  };
  const lookAll = () => { for (const w of watches.values()) w.watch.look(); };
  const known = (id: string): ServerWatch | undefined => { const w = watches.get(id); return w && w.pane === d.live(id) ? w.watch : undefined; };

  const mine = d.activeId ? known(d.activeId) : undefined, server: Serving | null = mine?.server ?? null, taken = mine?.port ?? null;
  const other = taken?.port ? [...watches.keys()].find((id) => id !== d.activeId && known(id)?.server?.port === taken.port) : undefined;
  // The Editor offers the page beside the code (siteLink.ts).
  const editor = useRef<SiteLink | null>(null), told = useRef<string | null>(null);
  useEffect(() => { editor.current = siteLink(); editor.current.tell(told.current); return () => { editor.current?.close(); editor.current = null; }; }, []);
  const site = siteToTell(server?.url ?? null, [...watches.keys()].flatMap((id) => known(id)?.server?.url ?? []), told.current);
  useEffect(() => { told.current = site; editor.current?.tell(site); }, [site]);
  const copy = async (url: string) => {
    if (await copyToClipboard(url)) mini.ui.toast("Copied the address"); else mini.ui.toastError("Could not copy");
    if (now.current.activeId) now.current.live(now.current.activeId)?.focus();
  };

  return {
    look: lookAll,
    dismiss: (id) => known(id)?.dismiss(),
    printed: (id) => of(id)?.printed(),
    // The terminal has taken in the rest of what came with the mark by then.
    started: (id) => { setTimeout(() => { if (now.current.live(id)) of(id)?.started(); }, 0); },
    ended: (id, exit) => of(id)?.over(exit),
    at: (id) => known(id)?.server?.label,
    offers: (site) => samePlace(server, site),
    pill: (run, show) => {
      if (!server && !taken) return null;
      const words = server ? servingWords(server) : taken ? takenWords(taken) : "", tip = `${words}. ${run ? `${run.tip}. ` : ""}Show where it started`;
      return (
        <button type="button" class="cmdpill" title={tip} aria-label={tip} onClick={show}>
          <Pill kind={server ? "progress" : "danger"} dot={!!server}>{server && d.short ? server.label : words}</Pill>
        </button>
      );
    },
    buttons: server ? (
      <span class="server">
        <Button size="sm" kind="ghost" icon="globe" label={`Open ${server.label}`} title={`Open ${server.url} in the browser`} onClick={() => d.open(server.url)}>Open</Button>
        <IconButton icon="copy" label="Copy address" onClick={() => void copy(server.url)} />
      </span>
    ) : other ? <span class="server"><Button size="sm" kind="ghost" title={`Another session serves at port ${taken?.port}`} onClick={() => d.select(other)}>Go to that session</Button></span> : null,
    said: server ? servingWords(server) : taken ? takenWords(taken) : "",
  };
}
