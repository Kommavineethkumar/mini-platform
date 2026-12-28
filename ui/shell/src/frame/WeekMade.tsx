// A week in the apps that a team made in Builder, in its recap (state/madeWeek.ts): what the person who writes one can choose, and
// what each reader sees of it, which is what they may open themselves.
import { AppIcon, Button, Checkbox } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api/client";
import { openApp } from "../state/launcher";
import { madeCounts, madeLines } from "../state/madeWeek";
import { madeNow, readMade, type MadePart, type MadeRead } from "../state/madeWeekStore";
import { now } from "../state/sidebar";
import { appById } from "../state/store";
import { hasText, onDay, type Recap } from "../state/weekRecap";
import { closeWeek } from "../state/weekRecapStore";

const LOOK_MS = 5 * 60_000;
export const MADE_TITLE = "In your team's apps";

/** `only`: the marks of a recap, null for everything there is to choose from. `turn`: look again when it is another. Null while it is read. */
export function useMade(scope: CollabScope, week: string, only: readonly string[] | null, off = false, turn?: unknown): MadeRead | null {
  const id = `${scope.key} ${week} ${only?.join() ?? "*"}`, [got, setGot] = useState<{ id: string; read: MadeRead } | null>(null);
  useEffect(() => {
    if (off) return;
    let live = true;
    void readMade(scope, week, only).then((read) => { if (live) setGot((was) => (read.missed && was?.id === id ? was : { id, read })); });
    return () => { live = false; };
  }, [id, off, turn]);
  return got?.id === id ? got.read : madeNow(scope, week, only);
}

/** Those of one app together, in the order they came. */
const byApp = (parts: readonly MadePart[]): MadePart[][] => { const apps = new Map<string, MadePart[]>(); for (const p of parts) apps.set(p.kind.app, [...(apps.get(p.kind.app) ?? []), p]); return [...apps.values()]; };

/** What a reader sees. `most`: so many names and apps, on Home. */
export function MadeSaid({ recap, scope, most }: { recap: Recap; scope: CollabScope; most?: number }) {
  // It stands on Home for days: what this person may open, and what is in it, is looked up again now and then.
  const read = useMade(scope, recap.week, recap.made, !recap.made.length, Math.floor(now.value / LOOK_MS));
  if (!recap.made.length) return null;
  const apps = byApp(read?.parts ?? []), shown = most && apps.length > most + 1 ? apps.slice(0, most) : apps;
  if (!read) return <p class="week-hint" role="status">Looking at your team's apps…</p>;
  return <>
    {shown.length > 0 && <section class="week-apps" aria-label={MADE_TITLE}>
      <p class="week-apps-title" aria-hidden="true">{MADE_TITLE}</p>
      <ul>{shown.map((parts) => <AppWeek key={parts[0].kind.app} parts={parts} most={most ?? 8} />)}</ul>
      {shown.length < apps.length && <p class="week-hint">{apps.length - shown.length} more apps</p>}
    </section>}
    {read.missed ? <p class="week-hint">Mini could not read all of your team's apps just now.</p> : !apps.length && !hasText(recap) && <p class="week-hint">There is nothing here from the apps you use.</p>}
  </>;
}

function AppWeek({ parts, most }: { parts: readonly MadePart[]; most: number }) {
  const { app, appName } = parts[0].kind, installed = appById.value.get(app);
  return (
    <li>
      <span class="week-app-icon"><AppIcon src={api.iconUrl(app)} size={20} /></span>
      <div>
        {installed ? <Button class="week-app flush" size="sm" kind="ghost" label={`Open ${appName}`} onClick={() => { closeWeek(); openApp(installed); }}>{appName}</Button> : <span class="week-app">{appName}</span>}
        {parts.flatMap((p) => madeLines(p.kind, p.week, most, onDay).map((l) => (
          <p key={`${p.mark} ${l.key}`}><b data-late={l.key === "late" ? "" : undefined}>{l.says}</b> <span>{l.names}{l.more > 0 && `, and ${l.more} more`}</span></p>
        )))}
      </div>
    </li>
  );
}

/** What the person who writes a recap can put in. */
export function ChooseMade({ read, on, busy, onTick }: { read: MadeRead | null; on: ReadonlySet<string>; busy: boolean; onTick: (mark: string, on: boolean) => void }) {
  if (!read) return <p class="week-hint" role="status">Looking at your team's apps…</p>;
  if (!read.parts.length) return null;
  return (
    <fieldset class="week-part" disabled={busy}>
      <legend>{MADE_TITLE}</legend>
      <p class="week-hint">People see only the records they can open in the app.</p>
      {read.parts.map((p) => <Checkbox key={p.mark} checked={on.has(p.mark)} disabled={busy} onChange={(v) => onTick(p.mark, v)} label={p.kind.appName} sub={madeCounts(p.kind, p.week)} />)}
    </fieldset>
  );
}
