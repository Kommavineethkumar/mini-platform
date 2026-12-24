// Save the shape of a workspace or project as a set for the next one (docs/design/project-starters.md). Every item is listed with
// exactly what is kept of it, and can be left out; where the project's name stands, the next one's will. Nothing here is changed.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Field, Icon, Skeleton } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { AppIcon } from "../pages/common/ui";
import { newSetId, readShape, removeSet, saveSet, savedSets } from "../state/savedSets";
import { SET_NAME_MAX, SHAPE_KINDS, lastDay, nameParts, setFrom, shapeLine, type Shape, type ShapeKind } from "../state/shapeOf";
import { STARTER_APPS } from "../state/starterApps";
import { NAME_MAX, dayFromKey, dayKey } from "../state/starterSets";
import { closeShape, placeName, placeWord, shapeSheet } from "../state/starters";
import { appById, toast } from "../state/store";
import "./starters.css";

export function KeepShapeDialog() {
  const scope = shapeSheet.value;
  return scope ? <Keep key={scope.key} scope={scope} /> : null;
}

/** The two lists are Mini's own, not an app's. */
const LISTS = { step: { icon: "check", name: "First steps for everyone new" }, topic: { icon: "users", name: "Who to ask" } } as const;
const APP: Record<Exclude<ShapeKind, keyof typeof LISTS>, { id: string; name: string }> = { task: STARTER_APPS.task, note: STARTER_APPS.note, event: STARTER_APPS.event, column: STARTER_APPS.board };
const MORE: Record<ShapeKind, [string, string]> = { task: ["task", "tasks"], note: ["note", "notes"], event: ["event", "events"], column: ["frame", "frames"], step: ["step", "steps"], topic: ["topic", "topics"] };

async function takeBack(scope: CollabScope, id: string): Promise<void> {
  try { const s = (await savedSets(scope)).find((x) => x.set.id === id); if (s) await removeSet(scope, s); }
  catch (e) { toast((e as Error).message, { icon: "warn" }); }
}

function Keep({ scope }: { scope: CollabScope }) {
  const place = placeName(scope), word = placeWord(scope);
  const [shape, setShape] = useState<Shape | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [setName, setSetName] = useState([...`Like ${place}`].slice(0, SET_NAME_MAX).join("")), [name, setName_] = useState([...place].slice(0, NAME_MAX).join(""));
  const [typed, setTyped] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    readShape(scope).then((s) => { if (live.current) setShape(s); }, () => { if (live.current) setFailed(true); });
  }, [turn]);

  const items = shape?.items ?? [], chosen = items.filter((i) => !off.has(i.id));
  const date = typed ?? lastDay(items) ?? dayKey(Date.now());
  const titles = useMemo(() => new Map(items.map((i) => [i.id, nameParts(i.title, name)])), [shape, name]);
  const nameError = setName.trim() ? undefined : "Give the set a name.", dateError = dayFromKey(date) ? undefined : "Choose a day.";
  const flip = (ids: string[], on: boolean) => { const next = new Set(off); for (const id of ids) if (on) next.delete(id); else next.add(id); setOff(next); };

  const save = async () => {
    const set = setFrom(chosen, { id: newSetId(), setName, name, date });
    if (busy || !set || !chosen.length || nameError) return;
    setBusy(true); setError(undefined);
    try {
      await saveSet(scope, set);
      if (live.current) closeShape();
      toast(`“${set.name}” is there for everyone in ${scope.label.workspace}`, { action: "Undo", undo: true, onAction: () => { void takeBack(scope, set.id); } });
    } catch (e) { if (live.current) { setError((e as Error).message); setBusy(false); } else toast((e as Error).message, { icon: "warn" }); }
  };

  return (
    <Dialog class="starter" title={`Save ${place} as a set`} sub={`Everyone in the workspace ${scope.label.workspace} can start from it. Nothing in this ${word} changes.`} width={600} onClose={busy ? undefined : closeShape} footer={<>
      <Button onClick={closeShape} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void save()} disabled={busy || !chosen.length || !!nameError || !!dateError}>{busy ? "Saving…" : "Save set"}</Button>
    </>}>
      {failed ? (
        <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !shape ? (
        <div class="starter-sets" role="status" aria-label={`Reading what is in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : !items.length ? (
        <Empty icon="bookmark" title={`Nothing is in ${place} yet`} sub="A set is made from tasks, notes, events, named frames on the canvas, first steps and who to ask." />
      ) : <>
        <p class="starter-was">Names, days, headings, checklist lines, first steps and topics are kept, as listed here. Descriptions, comments, who did what and the rest of what was written are not.</p>
        <div class="starter-asks three">
          <Field label="Name of the set" value={setName} onInput={(v) => setSetName([...v].slice(0, SET_NAME_MAX).join(""))} error={nameError} disabled={busy} />
          <Field label="Name to replace next time" value={name} onInput={(v) => setName_([...v].slice(0, NAME_MAX).join(""))} disabled={busy} />
          <Field label="It led up to" type="date" value={date} onInput={setTyped} error={dateError} disabled={busy} />
        </div>
        <div class="starter-plan">
          {SHAPE_KINDS.map((kind) => {
            const mine = items.filter((i) => i.kind === kind), list = kind === "step" || kind === "topic" ? LISTS[kind] : null, app = kind === "step" || kind === "topic" ? null : APP[kind], more = shape.more[kind], all = mine.every((i) => !off.has(i.id));
            if (!mine.length) return null;
            return (
              <fieldset key={kind} disabled={busy}>
                <legend>{app ? <AppIcon icon={appById.value.get(app.id)?.manifest.icon} name={app.name} size={18} /> : <Icon name={list?.icon ?? "check"} size={18} />}<span>{(app ?? list)?.name}</span></legend>
                {kind === "topic" && <p class="starter-more">Names of people are not kept. Whoever starts from the set chooses who looks after each.</p>}
                {mine.length > 3 && <div><Button size="sm" kind="ghost" onClick={() => flip(mine.map((i) => i.id), !all)}>{all ? `Leave out all ${MORE[kind][1]}` : `Keep all ${MORE[kind][1]}`}</Button></div>}
                {mine.map((i) => (
                  <Checkbox key={i.id} checked={!off.has(i.id)} disabled={busy} sub={shapeLine(i, date) || undefined} onChange={(on) => flip([i.id], on)}
                    label={(titles.get(i.id) ?? [i.title]).flatMap((part, n) => (n ? [<em class="starter-name" key={n}>name</em>, part] : [part]))} />
                ))}
                {more > 0 && <p class="starter-more">{more} more {MORE[kind][more === 1 ? 0 : 1]} {more === 1 ? "does" : "do"} not fit in a set.</p>}
              </fieldset>
            );
          })}
        </div>
      </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
