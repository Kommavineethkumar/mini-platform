// Under a finished run: which apps it read and which it changed, in one line that opens into what it did in each
// (core/apps-used.ts), with the way to choose what agents may do with an app. A run that used no app shows nothing.
import { LinkButton } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { appsLine, appsUsed, limitKey, useWords } from "../core/apps-used";
import type { Run } from "../core/types";
import { openView } from "./common";
import type { Controller } from "./controller";
import { shownMasked } from "./numbersShown";

const LIMIT_WORDS = { read: "agents may only read it", off: "agents may not use it" } as const;

/** What the run used, worked out again only when its record, a helper's or the list of actions changes. */
export const useAppsUsed = (c: Controller, run: Run) => {
  const st = c.state as Controller["state"] | undefined;
  return useMemo(() => appsUsed(run, st?.runs, st?.actions), [run, st?.runs, st?.actions]);
};

/** What the run did in each app, and the way to the limits. Also the run page's list. */
export function AppsUsedList({ c, run, heading }: { c: Controller; run: Run; heading?: string }) {
  const used = useAppsUsed(c, run);
  const actions = (c.state as Controller["state"] | undefined)?.actions ?? [];
  if (!used.apps.length) return null;
  const limits = new Map(actions.flatMap((a) => (a.agentUse ? [[limitKey(a), a.agentUse] as const] : [])));
  return (
    <div class="ag-apps">
      {heading && <div class="cap">{heading}</div>}
      <ul aria-label="Apps used">
        {used.apps.map((u) => {
          const limit = limits.get(u.app);
          return (
            <li key={u.app}>
              <b>{u.name}</b>{limit && <span class="muted"> · {LIMIT_WORDS[limit]}</span>}
              {useWords(u).map((w) => <div class="muted" key={w}>{shownMasked(w)}</div>)}
            </li>
          );
        })}
      </ul>
      {used.partial && <div class="muted">Some of a helper’s work may not be listed.</div>}
      <LinkButton onClick={() => openView(c, { app: "core", view: "settings", params: { section: "agent", row: "agent-apps" } })}>Choose which apps agents may use</LinkButton>
    </div>
  );
}

/** Parts two facts of one muted line, as the words on either side of it are parted. */
export const Dot = () => <span class="run-dot" aria-hidden="true">·</span>;

/** The line and, once pressed, its list: two items of the run's footer row, or of a row of its own in the side panel. */
export function AppsUsed({ c, run, dot, read = true }: { c: Controller; run: Run; /** Something stands before it on the line. */ dot?: boolean; /** Read a helper's run that is not here yet; off where the chips above it do (`useMade`). */ read?: boolean }) {
  const [open, setOpen] = useState(false);
  // A helper's run is read once when it is not here yet, as after a restart: what it did belongs on this line too.
  const runs = (c.state as Controller["state"] | undefined)?.runs;
  const missing = run.steps.flatMap((s) => [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)]).filter((id): id is string => !!id && !runs?.[id]).join(",");
  useEffect(() => {
    if (read && missing && typeof c.loadRun === "function") for (const id of missing.split(",")) void c.loadRun(id).catch(() => undefined);
  }, [missing]);
  const line = appsLine(useAppsUsed(c, run));
  if (!line) return null;
  return (
    <>
      {dot && <Dot />}
      <LinkButton tone="muted" class="run-apps" expanded={open} onClick={() => setOpen(!open)}>{line}</LinkButton>
      {open && <AppsUsedList c={c} run={run} />}
    </>
  );
}
