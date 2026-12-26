// "What changed": the sheet at the window's right edge that says, over every app, what people in a workspace or project did to its
// items since this person was here, and before (docs/design/collaboration-framework.md, "What changed"). Loaded when first opened.
// Like the team shelf it is no modal: Escape closes it. Everything a teammate wrote is drawn as text, their name apart from their words.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Empty, ErrorNote, Icon, IconButton, ListRow, StatePanel, ago, useExit, useFocusScope, useOverlayHold, useScrollEdges } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { cameIn, takeBack } from "../state/awayHanded";
import { cameWords } from "../state/awayHandedLogic";
import { openItemOf } from "../state/itemDiscussions";
import { appById, connection, toast } from "../state/store";
import { awayRead } from "../state/theyFinished";
import { activityOf, activitySheet, changesIn, closeActivity, loadActivity, lookedAt, seenIn } from "../state/teamActivity";
import { WHO_SHOWN, agoWords, moreWho, type ChangedItem } from "../state/teamActivityLogic";
import { blockedWords, placeName, reachable } from "../state/teamShelf";
import { useFirstNew } from "../pages/common/firstNew";
import { STOPS_FROM, useRowStops } from "../pages/common/rowStops";
import { focusFrontView } from "./focusReturn";
import "./teamSheet.css";
import "./teamActivity.css";

/** Things in the list before "Show more". What is new is always there. */
const SHOWN = 25;
const ROWS = ".team-list > li";

export function TeamActivity() {
  const scope = activitySheet.value;
  return scope ? <Sheet key={scope.key} scope={scope} /> : null;
}

function Sheet({ scope }: { scope: CollabScope }) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null);
  const id = useId();
  const [all, setAll] = useState(false);
  useFocusScope(box, { onEscape: closeActivity, trap: false, first: [".mini-lr", "button"] });
  useOverlayHold("sheet");
  useExit(box);
  useScrollEdges(body);

  const room = activityOf(scope), ready = room?.status === "ready";
  // The line stays where it was when the list came up, so nothing goes under it while it is being read.
  const mark = useRef<number | null>(null);
  if (mark.current === null && room && room.status !== "loading") mark.current = seenIn(scope);
  // Looked at: once the list was here, up to what it held when it went.
  const held = useRef<{ head: number; live: boolean } | null>(null);
  if (room && (ready || room.slots.size)) held.current = { head: room.head, live: ready };
  useEffect(() => {
    const look = () => { awayRead(scope); if (held.current) lookedAt(scope, held.current.head, held.current.live); };
    window.addEventListener("pagehide", look);
    return () => { window.removeEventListener("pagehide", look); look(); };
  }, []);

  const items = changesIn(scope, mark.current ?? room?.head ?? 0);
  const fresh = items.filter((i) => i.fresh), rest = items.slice(fresh.length);
  const seen = all ? rest : rest.slice(0, Math.max(0, SHOWN - fresh.length));
  const again = () => void loadActivity(scope);
  const toNew = useFirstNew(body, ROWS);
  useRowStops(() => body.current, ROWS, fresh.length + seen.length > STOPS_FROM);
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-labelledby={id} class="mini-sheet activity">
      <div class="dh">
        <div class="activity-name">
          <h2 class="tt" id={id}>What changed</h2>
          <div class="st">{`What people in ${placeName(scope)} did, in every app`}</div>
        </div>
        <IconButton icon="x" label="Close" onClick={closeActivity} />
      </div>
      <div class="db activity-body" ref={body}>
        <WhileAway scope={scope} />
        {items.length > 0 && (room?.status === "failed" || !reachable(scope)) && (
          <div class="sheet-old" role="status"><span>There may be newer changes. Mini cannot reach your team right now.</span><Button size="sm" onClick={again}>Try again</Button></div>
        )}
        {items.length > 0 ? (
          <>
            {fresh.length > 0 && <Part title="New since you were here" items={fresh} />}
            {seen.length > 0 && (fresh.length > 0 ? <Part title="Seen before" items={seen} line /> : <List items={seen} label="Changes" />)}
            {rest.length > seen.length && <div class="activity-more"><Button size="sm" kind="ghost" onClick={() => { toNew(); setAll(true); }}>{`Show ${rest.length - seen.length} more`}</Button></div>}
          </>
        ) : !room || room.status === "loading" ? <StatePanel kind="loading" title="Loading what changed" rows={4} />
          : room.status === "failed" ? connection.value === "online"
            ? <StatePanel kind="error" title="Mini cannot load what changed" message="Check the connection to your Portal, then try again." action={{ label: "Try again", onClick: again }} />
            : <StatePanel kind="offline" title="You are offline" message="What changed shows again when Mini is connected." action={{ label: "Try again", onClick: again }} />
            : <Empty icon="history" title="Nothing has changed yet" sub="When someone changes a board, a note or another thing your team shares, it shows here with their name." />}
      </div>
    </aside>
  );
}

/** What became of what the person handed over before they were away, in one line, and the way to have the rest back. */
function WhileAway({ scope }: { scope: CollabScope }) {
  const line = useRef<HTMLParagraphElement>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<string | null>(null), [had, setHad] = useState("");
  const came = cameIn(scope), still = came.filter((c) => c.kind === "still"), one = still.length === 1 ? still[0] : undefined, words = cameWords(came) || had;
  if (!words) return null;
  const back = async () => {
    setBusy(true); setFailed(null);
    const got: string[] = [], not: string[] = [];
    for (const c of still) { const why = await takeBack(scope, c.gone); if (why) not.push(`${c.title} was not taken back. ${why}`); else got.push(c.title); }
    setBusy(false);
    if (got.length) { const said = got.length === 1 ? `You have ${got[0]} back.` : `You have ${got.length} things back.`; setHad(said); announce(said, { key: "take-back" }); }
    if (not.length) setFailed(not.join(" ")); else line.current?.focus();
  };
  return (
    <div class="activity-away">
      <p ref={line} tabIndex={-1}>{words}</p>
      {still.length > 0 && scope.capabilities.canWrite && <Button size="sm" kind="ghost" busy={busy} disabled={busy} label={one ? `Take back ${one.title}` : undefined} onClick={() => void back()}>{one ? "Take it back" : `Take back ${still.length} things`}</Button>}
      <ErrorNote error={failed} />
    </div>
  );
}

function Part({ title, items, line }: { title: string; items: readonly ChangedItem[]; /** The line between what is new and what was seen. */ line?: boolean }) {
  const id = useId();
  return (
    <section aria-labelledby={id} data-line={line || undefined}>
      <h3 class="activity-part" id={id}>{title}</h3>
      <List items={items} labelledBy={id} />
    </section>
  );
}

function List({ items, label, labelledBy }: { items: readonly ChangedItem[]; label?: string; labelledBy?: string }) {
  return <ul class="team-list" aria-label={label} aria-labelledby={labelledBy}>{items.map((i) => <li key={i.id}><Row item={i} /></li>)}</ul>;
}

function Row({ item }: { item: ChangedItem }) {
  const app = appById.value.get(item.app);
  const blocked = blockedWords(app);
  const open = () => {
    if (!blocked && openItemOf({ appId: item.app, key: item.key, viewId: item.view })) { closeActivity(); focusFrontView(); return; }
    toast(`${item.title} cannot be opened. ${blocked ?? "Its app did not open it."}`, { icon: "warn" });
  };
  const more = item.who.length - WHO_SHOWN;
  return (
    <ListRow size="lg" wrap lead={<AppIcon src={app ? api.iconUrl(item.app) : ""} size={18} fallback="box" />} title={app ? `${item.title} · ${app.manifest.name}` : item.title}
      sub={<>
        {item.who.slice(0, WHO_SHOWN).map((w, i) => <span key={i}><b class="activity-who">{w.name}</b>{` ${w.did}, `}</span>)}
        {more > 0 && <span>{`${moreWho(more)}, `}</span>}
        <span class="activity-at">{agoWords(ago(item.at))}</span>
        {blocked && <span class="activity-off">{` ${blocked}`}</span>}
      </>}
      trail={item.yours && <span class="activity-yours" title="You hear about this one first"><Icon name="bell" size={13} /><span class="sr-only">Yours</span></span>}
      onClick={open} />
  );
}
