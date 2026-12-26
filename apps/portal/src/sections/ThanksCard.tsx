// One thanks, as a card: its picture, who thanks whom, the words, and who can see it.
import { useRef, useState } from "preact/hooks";
import { Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import { shortWhen } from "@mini/briefs";
import { toPortalError } from "../host";
import { Avatar, confirmDialog, toast } from "../kitx";
import { useSession } from "../session";
import { giverName, lookOf, seenWords, thankedNames, type Thanked } from "../thanks";
import * as api from "../thanksApi";
import { bare } from "../util";
import "./thanks.css";

const WIDTH = 240, FACES = 4;

/** The card's own look, also for one that is still being written. */
export function ThanksFace({ t, me, org, small }: { t: Pick<Thanked, "from" | "to" | "words" | "look" | "seenBy"> & { at?: number }; me: string; org: string; small?: boolean }) {
  const look = lookOf(t.look), when = t.at !== undefined ? new Date(t.at) : null, SEEN = { org: "org", workspace: "layers", conversation: "chat" } as const;
  return <>
    <span class="thx-mark" aria-hidden="true">{look.mark}</span>
    <div class="thx-who">
      <span class="thx-faces" aria-hidden="true">{t.to.slice(0, FACES).map((p) => <Avatar key={p.id} name={p.name} size={small ? 26 : 34} />)}</span>
      <p><b>{giverName(t, me)}</b> thanked <b>{thankedNames(t, me)}</b></p>
    </div>
    <p class="thx-words">{t.words}</p>
    <p class="thx-foot"><span class="thx-label">{look.label}</span><span title="Who can see it"><Icon name={SEEN[t.seenBy.kind]} size={12} /> {seenWords(t.seenBy, org)}</span>{when && <time dateTime={when.toISOString()} title={when.toLocaleString()}>{shortWhen(when.getTime())}</time>}</p>
  </>;
}

export function ThanksCard({ t, onChange, small, marked, own }: { t: Thanked; /** As it is now, or gone. */ onChange: (now: Thanked | null) => void; small?: boolean; /** The one that was asked for. */ marked?: boolean; /** On the reader's own profile: one they took off says so. */ own?: boolean }) {
  const s = useSession(), org = bare(s.org.id), me = s.me.user.id, mine = bare(t.from.id) === bare(me);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), running = useRef(false);
  const run = async (what: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    try { await what(); } catch (e) { toast(toPortalError(e).message, "error"); } finally { running.current = false; }
  };
  const takeBack = async () => {
    if (!await confirmDialog({ title: mine ? "Take back this thanks?" : `Remove the thanks from ${t.from.name}?`, confirmLabel: mine ? "Take back" : "Remove", body: "It goes away for everybody, for good. Nobody is told." })) return;
    await run(async () => { await api.takeBackThanks(s.account, org, t.id); onChange(null); toast(mine ? "Taken back" : "Removed", "ok"); });
  };
  const show = (on: boolean, undo = true) => run(async () => {
    onChange(await api.onOwnProfile(s.account, org, t.id, on));
    toast(on ? "Back on your profile" : "Off your profile. It stays under Thanks.", "ok", undo ? { label: "Undo", run: () => void show(!on, false) } : undefined);
  });
  const about = t.about, items = [
    ...(about ? [{ icon: "chat" as const, label: "See the message", run: () => s.go("messages", { conversation: about.conversation, message: about.message }) }] : []),
    ...(t.onProfile !== undefined ? [{ icon: "user" as const, label: t.onProfile ? "Take off my profile" : "Put back on my profile", run: () => void show(!t.onProfile) }] : []),
    ...(t.canRemove ? [{ icon: "trash" as const, label: mine ? "Take back" : "Remove for everybody", danger: true, run: () => void takeBack() }] : []),
  ];
  return <article class="thx" data-look={t.look} data-small={small ? "" : undefined} data-marked={marked ? "" : undefined} data-off={own && t.onProfile === false ? "" : undefined} data-thanks={t.id} tabIndex={-1} aria-label={`${giverName(t, me)} thanked ${thankedNames(t, me)}`}>
    <ThanksFace t={t} me={me} org={s.org.name} small={small} />
    {own && t.onProfile === false && <p class="thx-off"><Icon name="eyeoff" size={12} /> Not on your profile. Only you see it here.</p>}
    {items.length > 0 && <span class="thx-more"><IconButton icon="more" size={14} label={`More for the thanks from ${mine ? "you" : t.from.name}`} haspopup="menu" expanded={!!menu}
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, r.right - WIDTH), y: r.bottom + 4 }); }} /></span>}
    {menu && <Popover x={menu.x} y={menu.y} width={WIDTH} label="More" onClose={() => setMenu(null)}>
      {items.map((x) => <MenuItem key={x.label} icon={x.icon} {...("danger" in x ? { danger: true } : {})} onClick={() => { setMenu(null); x.run(); }}>{x.label}</MenuItem>)}
    </Popover>}
  </article>;
}
