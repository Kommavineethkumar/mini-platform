// Adding the apps of a collection: who they are for (only when there is a choice), one screen with everything they can reach together,
// then one app after another. What is asked is the single install's own review, made by the host for each app (InstallFlow.tsx); here the
// answers are given in one place. An app that can't be answered for here (it would replace another, or asks for something that was not on
// the screen) waits for its own window. One that fails says why and can be tried again, and the others go in all the same.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ContextsTree, InstalledApp } from "@mini/types";
import { Button, Checkbox, Dialog, ErrorNote, Icon, Pill, ProgressLine, Radio, Spinner } from "@mini/kit";
import { api } from "../../../api/client";
import { appById, refreshApps, toast } from "../../../state/store";
import { humanError } from "../../common/errors";
import { hereWords } from "../../common/hereWords";
import { findActive, firstEnabled, installScopes } from "../../common/scopes";
import { AppIcon } from "../../common/ui";
import { InstallFlow, NeedsNote, type InstallTarget } from "../InstallFlow";
import { TurnOnBackground } from "../TurnOnBackground";
import { acceptedIds, installSource, programsOf, sourceText, takenBy } from "../logic";
import { asListed, askGroups, eachOf, planFromListing, planFromReview, sameAsk, type AskGroup, type Plan } from "./addTogetherModel";
import { appsWord, type Entry } from "./members";

type Run = { at: "waiting" | "adding" | "in" | "stopped" } | { at: "failed" | "ask"; why: string };
type Props = { name: string; entries: readonly Entry[]; tree: ContextsTree | undefined; targetOf: (e: Entry) => InstallTarget; /** Something was added. */ onChanged: () => void; onClose: () => void };

const idOf = (p: Plan) => p.entry.packageId;

export function AddTogether({ name, entries, tree, targetOf, onChanged, onClose }: Props) {
  const opts = installScopes(tree), choice = opts.filter((o) => !o.disabled).length > 1 && !(findActive(tree)?.local === true && (tree?.local.length ?? 0) < 2);
  const [pick, setPick] = useState(firstEnabled(opts)?.value ?? "user");
  const [phase, setPhase] = useState<"who" | "checking" | "review" | "run">(choice ? "who" : "checking");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [read, setRead] = useState(0);
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [single, setSingle] = useState<Entry>();
  const live = useRef(true), stop = useRef(false), used = useRef(new Set<string>());
  const option = opts.find((o) => o.value === pick), scope = option?.scope ?? { kind: "user" as const };
  useEffect(() => () => { live.current = false; stop.current = true; }, []);

  const plan = async (entry: Entry): Promise<Plan> => {
    const listed = planFromListing(entry);
    if (listed) return listed;
    try {
      const res = await api.install(installSource(entry), scope);
      return res.status === "installed" ? { kind: "in", entry } : planFromReview(entry, res.review);
    } catch (e) {
      const taken = takenBy(e);
      return taken ? { kind: "alone", entry, why: `You have another app with the same id, ${taken.name}, from someone else.` } : { kind: "failed", entry, why: humanError(e) };
    }
  };
  const check = async (which: readonly Entry[]) => {
    setPhase("checking"); setRead(0);
    const got = new Map<string, Plan>();
    await eachOf(which, 3, async (e) => { got.set(e.packageId, await plan(e)); if (live.current) setRead(got.size); });
    if (!live.current) return;
    setPlans((was) => entries.flatMap((e) => got.get(e.packageId) ?? was.find((p) => idOf(p) === e.packageId) ?? []));
    setPhase("review");
  };
  useEffect(() => { if (!choice) void check(entries); }, []);

  const going = plans.filter((p) => (p.kind === "ready" || p.kind === "later") && !out.has(idOf(p)));
  const early = plans.filter((p) => p.kind === "in");
  const groups = askGroups(going);
  const allow = (app: string, id: string, on: boolean) => setPlans((was) => was.map((p) => (p.kind === "ready" && idOf(p) === app ? { ...p, lines: p.lines.map((l) => (l.id === id ? { ...l, accepted: on } : l)) } : p)));

  /** One app in, or why not. Its answers are the ones on the screen; anything more is asked in its own window. */
  const add = async (p: Plan): Promise<Run> => {
    try {
      if (p.kind === "ready" && p.review && !used.current.has(p.review.reviewId)) {
        used.current.add(p.review.reviewId); // a review is good for one try
        await api.confirmInstall(p.review.reviewId, acceptedIds(p.lines));
        return { at: "in" };
      }
      const res = await api.install(installSource(p.entry), scope);
      if (res.status === "installed") return { at: "in" };
      if (p.kind === "ready" && (p.review ? sameAsk(p.review, res.review) : asListed(res.review, p.lines))) {
        await api.confirmInstall(res.review.reviewId, acceptedIds(p.lines));
        return { at: "in" };
      }
      return { at: "ask", why: p.kind === "ready" && p.review ? "What it asks for has changed. Read it before it is added." : "It asks for permissions. Read them before it is added." };
    } catch (e) {
      // Another window, or the organisation, was quicker: it is in, and that is what counts.
      await refreshApps().catch(() => {});
      return appById.peek().has(idOf(p)) ? { at: "in" } : { at: "failed", why: humanError(e) };
    }
  };
  const run = async (which: readonly Plan[]) => {
    if (busy || !which.length) return;
    stop.current = false;
    setStopping(false); setBusy(true); setPhase("run");
    setRuns((was) => ({ ...was, ...Object.fromEntries(which.map((p) => [idOf(p), { at: "waiting" } satisfies Run])) }));
    let some = false;
    for (const p of which) {
      const set = (r: Run) => { if (live.current) setRuns((was) => ({ ...was, [idOf(p)]: r })); };
      if (stop.current) { set({ at: "stopped" }); continue; }
      set({ at: "adding" });
      const r = await add(p);
      if (r.at === "in") some = true;
      set(r);
    }
    if (!live.current) { if (some) void refreshApps().catch(() => {}); return; }
    setBusy(false);
    if (some) onChanged();
  };

  // While they go in, closing means no more after this one: what the host has begun can’t be called back.
  const halt = () => { stop.current = true; setStopping(true); };
  const close = () => { if (busy) { halt(); return; } if (early.length) onChanged(); onClose(); };

  if (single) {
    const done = (app?: InstalledApp) => {
      setSingle(undefined);
      if (!app) return;
      setRuns((was) => ({ ...was, [single.packageId]: { at: "in" } }));
      setPlans((was) => was.map((p) => (idOf(p) === single.packageId ? { kind: "in", entry: single } : p)));
      onChanged();
    };
    return <InstallFlow target={targetOf(single)} tree={tree} toast={(t) => toast(t)} onDone={done} onClose={() => done()} />;
  }

  if (phase === "who") return (
    <Dialog title={`Who ${entries.length === 1 ? "is this app" : "are these apps"} for?`} sub="You see what they can reach next." width={480} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => void check(entries)}>Continue</Button></>}>
      <div role="radiogroup" aria-label="Add for" class="col-stack">
        {opts.map((o) => <Radio key={o.value} name="col-scope" checked={pick === o.value} disabled={!!o.disabled} onChange={() => setPick(o.value)} label={<b class="col-b">{o.label}</b>} sub={o.disabled ?? o.hint} />)}
      </div>
    </Dialog>
  );

  if (phase === "checking") return (
    <Dialog title={`Add ${appsWord(entries.length)}`} sub={`From “${name}”`} width={600} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      <div role="status" class="col-stack">
        <span>Checking what they ask for…</span>
        <ProgressLine value={read / Math.max(1, entries.length)} label="Checking the apps" color="var(--progress)" />
      </div>
    </Dialog>
  );

  if (phase === "review") {
    const failed = plans.filter((p) => p.kind === "failed").map((p) => p.entry);
    // Who made them and where they come from is said once when it is the same for all.
    const from = [...new Set(plans.map((p) => madeBy(p.entry)))], same = plans.length > 1 && from.length === 1;
    return (
      <Dialog title={going.length === 1 ? `Add ${going[0]?.entry.name}?` : going.length ? `Add ${going.length} apps?` : "Add these apps?"} sub={`From “${name}”. Nothing is added until you press Add.`} width={620} onClose={close}
        footer={<>
          {choice && <span class="muted col-for">For {option?.value === "user" ? "just you" : option?.hint.replace(/\.$/, "").replace(/^E/, "e")}</span>}
          <Button onClick={close}>Not now</Button>
          <Button kind="primary" disabled={!going.length} onClick={() => void run(going)}>{going.length === 1 ? `Add ${going[0]?.entry.name}` : `Add ${appsWord(going.length)}`}</Button>
        </>}>
        <fieldset class="col-pick"><legend class="sr-only">Apps to add</legend>
          {plans.map((p) => <PickRow key={idOf(p)} plan={p} on={!out.has(idOf(p))} onToggle={(on) => setOut((was) => { const next = new Set(was); if (on) next.delete(idOf(p)); else next.add(idOf(p)); return next; })} onAlone={() => setSingle(p.entry)} by={!same} />)}
        </fieldset>
        {same && <p class="muted col-note">{from[0]}</p>}
        {failed.length > 0 && <div><Button size="sm" icon="refresh" onClick={() => void check(failed)}>Check {failed.length === 1 ? failed[0]?.name : `these ${failed.length}`} again</Button></div>}
        {going.length > 0 && <Asks groups={groups} going={going} onAllow={allow} />}
      </Dialog>
    );
  }

  const shown = plans.filter((p) => runs[idOf(p)]), last = shown.map((p) => runs[idOf(p)] as Run);
  const count = (at: Run["at"]) => last.filter((r) => r.at === at).length;
  const inNow = count("in"), again = shown.filter((p) => { const at = runs[idOf(p)]?.at; return at === "failed" || at === "stopped"; });
  const now = shown.find((p) => runs[idOf(p)]?.at === "adding");
  const settled = last.filter((r) => r.at !== "waiting" && r.at !== "adding").length;
  return (
    <Dialog title={busy ? `Adding ${appsWord(shown.length)}` : inNow === shown.length ? `${appsWord(inNow)} added` : inNow ? `${inNow} of ${shown.length} added` : "Nothing was added"}
      sub={busy ? "One after another. This takes a moment." : again.length || count("ask") ? "See below what is left." : "Open them from the collection, or from Installed."} width={520} onClose={close}
      footer={busy ? <Button disabled={stopping} onClick={halt}>{stopping ? "Stopping…" : "Stop after this one"}</Button>
        : <>{again.length > 1 && <Button icon="refresh" onClick={() => void run(again)}>Try {again.length} again</Button>}<Button kind="primary" onClick={close}>Done</Button></>}>
      <ProgressLine value={settled / Math.max(1, shown.length)} label={`${settled} of ${shown.length} done`} color={busy ? "var(--progress)" : again.length ? "var(--warn)" : "var(--ok)"} />
      <p class="sr-only" role="status">{now ? `Adding ${now.entry.name}, ${settled + 1} of ${shown.length}` : busy ? "" : `${inNow} of ${shown.length} added`}</p>
      <ul class="col-runs">
        {shown.map((p) => { const r = runs[idOf(p)] as Run; return (
          <li key={idOf(p)} data-run={r.at}>
            <AppIcon icon={p.entry.icon} packId={idOf(p)} name={p.entry.name} category={p.entry.category} size={28} />
            <span class="col-run-t"><b class="col-b">{p.entry.name}</b>{(r.at === "failed" || r.at === "ask") && <span class={r.at === "failed" ? "col-bad" : "muted"}>{r.why}</span>}</span>
            {r.at === "waiting" ? <span class="muted col-sm">Waiting</span>
              : r.at === "adding" ? <span class="col-sm col-now"><Spinner size={12} color="var(--progress)" label="" />Adding…</span>
              : r.at === "in" ? <span class="col-sm col-ok"><Icon name="check" size={14} />Added</span>
              : r.at === "ask" ? <Button size="sm" label={`Review ${p.entry.name}`} disabled={busy} onClick={() => setSingle(p.entry)}>Review</Button>
              : <Button size="sm" label={`Try ${p.entry.name} again`} disabled={busy} onClick={() => void run([p])}>{r.at === "stopped" ? "Add" : "Try again"}</Button>}
          </li>
        ); })}
      </ul>
      {!busy && shown.filter((p) => runs[idOf(p)]?.at === "in" && ((p.kind === "ready" && p.review?.background) || (p.entry as { manifest?: { background?: unknown } }).manifest?.background)).map((p) => <TurnOnBackground key={idOf(p)} appId={idOf(p)} />)}
    </Dialog>
  );
}

const madeBy = (e: Entry) => `Made by ${e.publisher}. From ${sourceText(e.source)}.`;

function PickRow({ plan: p, on, by, onToggle, onAlone }: { plan: Plan; on: boolean; /** Say who made it and where it comes from. */ by: boolean; onToggle: (on: boolean) => void; onAlone: () => void }) {
  const e = p.entry, version = p.kind === "ready" && p.review ? p.review.app.version : e.version;
  const words = <span class="col-pick-t">
    <AppIcon icon={e.icon} packId={e.packageId} name={e.name} category={e.category} size={28} />
    <span><b class="col-b">{e.name}</b> <span class="muted col-sm num">{version}</span>
      {by && <span class="muted col-sm col-line">{madeBy(e)}</span>}</span>
  </span>;
  return (
    <div class="col-pick-row" data-plan={p.kind}>
      {p.kind === "ready" || p.kind === "later" ? <Checkbox checked={on} onChange={onToggle} label={words} /> : words}
      {p.kind === "later" && on && <p class="muted col-sm">Its listing does not say what it asks for. Mini asks you before it goes in.</p>}
      {p.kind === "in" && <p class="col-sm col-ok"><Icon name="check" size={14} />It asks for nothing that needs a yes, so it is in.</p>}
      {p.kind === "failed" && <ErrorNote error={`${e.name} can’t be added now. ${p.why}`} />}
      {p.kind === "alone" && <div class="col-alone"><span class="col-sm">{p.why}</span><Button size="sm" onClick={onAlone}>Add {e.name} by itself</Button></div>}
      {p.kind !== "failed" && on && programsOf(e).length > 0 && <div><NeedsNote names={programsOf(e)} /></div>}
    </div>
  );
}

/** Everything the apps can reach together, by what it is, with every app that asks for it under it. */
function Asks({ groups, going, onAllow }: { groups: readonly AskGroup[]; going: readonly Plan[]; onAllow: (app: string, id: string, on: boolean) => void }) {
  const reviews = going.flatMap((p) => (p.kind === "ready" && p.review ? [p.review] : []));
  const back = reviews.filter((r) => r.background?.lines.length), loads = reviews.filter((r) => r.downloads?.length);
  const n = groups.filter((g) => !g.auto).length;
  return (
    <section class="col-asks" aria-labelledby="col-asks-h">
      <h3 id="col-asks-h">{going.length === 1 ? "What it can reach" : "What they can reach together"}</h3>
      <p class="muted col-sm">{n ? "Turn off anything you don't want. You can change it later in each app's settings." : groups.length ? "Only what every app gets by itself. Nothing here needs your yes." : "They ask for no permissions."}</p>
      <ul class="col-groups">
        {groups.map((g) => (
          <li key={g.key} data-ask={g.rows[0]?.line.id} data-sensitive={g.sensitive ? "" : undefined}>
            <span class="col-g-ic"><Icon name={g.sensitive ? "warn" : "shield"} size={15} /></span>
            <div class="col-g-t">
              <div class="col-g-h"><b class="col-b">{g.title}</b>{g.perUse && <Pill>Asks each time</Pill>}{g.auto && <Pill>Automatic</Pill>}</div>
              <div class="col-sm">{hereWords(g.sentence)}</div>
              {g.perUse && <div class="muted col-sm">Allowing this only lets the app ask. You decide each time.</div>}
              {g.auto ? <div class="muted col-sm">{g.rows.map((r) => r.name).join(", ")}</div> : (
                <ul class="col-g-apps">
                  {g.rows.map((r) => <li key={r.app}>
                    <span class="col-g-app"><span class="col-b">{r.name}</span>{r.line.reason && <span class="muted"> · {r.line.reason}</span>}</span>
                    <Checkbox size="sm" checked={r.line.accepted} onChange={(on) => onAllow(r.app, r.line.id, on)} label={<><span class="sr-only">{g.title}, {r.name}: </span>Allow</>} />
                  </li>)}
                </ul>
              )}
            </div>
          </li>
        ))}
      </ul>
      {back.length > 0 && <div data-testid="background-review"><h4>Works in the background</h4><ul class="col-notes">{back.flatMap((r) => r.background?.lines.map((l) => <li key={`${r.app.id}${l}`}><b class="col-b">{r.app.name}</b>: {l}</li>))}</ul></div>}
      {loads.length > 0 && <div data-testid="downloads-review"><h4>Mini downloads this once</h4><ul class="col-notes">{loads.flatMap((r) => r.downloads?.map((l) => <li key={`${r.app.id}${l}`}><b class="col-b">{r.app.name}</b>: {l}</li>))}</ul></div>}
    </section>
  );
}
