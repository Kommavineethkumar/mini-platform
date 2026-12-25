// The reading list a team shares, under Saved; the dialog that puts an article on it; and what the article itself says about it.
import { Badge, Button, Dialog, ErrorNote, MenuItem, MenuSep, TextArea } from "@mini/kit";
import { useState } from "preact/hooks";
import { explain, openAddress } from "../api";
import { readersText, sharedAddress, type TeamArticle, waiting, WHY_MAX } from "../core/teamReading";
import { Filter, focusFilter, has, LONG } from "./Filter";
import { MoreMenu } from "./Menu";
import { Heading, Row } from "./Row";
import { Rows } from "./Rows";
import type { Store } from "./store";
import { type TeamReading, useTalk } from "./useTeamReading";
import { fullDate, iso, plural, shortAge } from "./words";

const from = (a: TeamArticle): string => (a.mine ? "from you" : `from ${a.who.name}`);
const quote = (why: string) => <p class="team-why" dir="auto">{`“${why}”`}</p>;
export const teamRow = (id: string): string => `shared:${id}`;

export async function sayRead(store: Store, team: TeamReading, a: TeamArticle, read: boolean): Promise<void> {
  try { await team.markRead(a, read); store.say(team.offline ? `${team.place} sees that once you are back online` : read ? `${team.place} sees that you read it` : `Not marked as read for ${team.place} any more`); }
  catch (e) { store.failed(read ? "Could not mark it as read." : "Could not take your mark back.", e); }
}
export async function takeOff(store: Store, team: TeamReading, a: TeamArticle): Promise<void> {
  try {
    const undo = await team.takeOff(a);
    store.toast({ text: team.offline ? `It leaves ${team.place}'s list once you are back online.` : `Taken off ${team.place}'s list.`, sub: a.title, duration: 8000, actions: [{ label: "Undo", run: async () => { try { await undo(); } catch (e) { store.failed("Could not put it back.", e); } } }] });
  } catch (e) { store.failed("Could not take it off.", e); }
}

/** The way in, at the top of Saved, once the team shares something. */
export function TeamLink({ team, onOpen }: { team: TeamReading | undefined; onOpen: () => void }) {
  if (!team?.articles?.length) return null;
  const n = team.articles.filter(waiting).length;
  return (
    <div class="to-marks" data-to="team">
      <Button kind="ghost" icon="users" onClick={onOpen}>{`Shared with ${team.place}`}</Button>
      <span>{n ? `${n} to read` : plural(team.articles.length, "article")}</span>
    </div>
  );
}

export function TeamPage({ store, team, current, onOpen, onBack }: { store: Store; team: TeamReading; /** The article that is open. */ current: string | null; onOpen: (a: TeamArticle) => void; onBack: () => void }) {
  const [query, setQuery] = useState("");
  const all = team.articles ?? [], found = query.trim() ? all.filter((a) => has(query, a.title, a.site, a.why, a.who.name)) : all, todo = all.filter(waiting).length;
  const copy = async (a: TeamArticle) => { try { await navigator.clipboard.writeText(a.url); store.toast({ text: "Link copied." }); } catch { store.toast({ text: "Could not copy the link.", kind: "danger", icon: "warn" }); } };
  const groups: [string, string, TeamArticle[]][] = [["todo", "To read", found.filter(waiting)], ["rest", "Read, or shared by you", found.filter((a) => !waiting(a))]];
  return (
    <div class="marks mini-settle-sm">
      <div class="site-bar"><Button kind="ghost" size="sm" icon="left" onClick={onBack}>Back to saved</Button></div>
      <div class="marks-head">
        <h2 class="site-title" tabIndex={-1}>{`Shared with ${team.place}`}</h2>
        {all.length > 0 && <p class="row-facts"><span>{plural(all.length, "article")}</span><span>{todo ? `${todo} to read` : "You are up to date"}</span></p>}
      </div>
      {team.articles && !all.length && <div class="end blank"><p class="end-title">Nothing to read together yet</p><p class="end-sub">{team.mayWrite ? `Open an article and choose “Share with ${team.place}” under More. Everyone there finds it here.` : "What your team shares shows here."}</p></div>}
      {!team.articles && team.unreachable && <div class="end blank" role="status"><p class="end-title">Mini cannot reach your team just now</p><p class="end-sub">The list shows here as soon as it can.</p></div>}
      {all.length > LONG && <Filter value={query} onChange={setQuery} label={`Search what ${team.place} shares`} />}
      <Rows keys={groups.flatMap(([, , list]) => list.map((a) => teamRow(a.id)))}>
        {groups.map(([id, title, list]) => list.length > 0 && (
          <section key={id} class="group" aria-labelledby={`team-${id}`}>
            <Heading id={`team-${id}`} title={title} />
            {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
            <ul role="list">
              {list.map((a) => (
                <Row key={a.id} id={teamRow(a.id)} title={a.title} current={current === a.id} dim={!waiting(a)} side={<time dateTime={iso(a.at)} title={fullDate(a.at)}>{shortAge(a.at)}</time>} onOpen={() => onOpen(a)}
                  end={<div class="row-end"><MoreMenu label={`More for ${a.title}`}>{(close) => <>
                    {team.mayWrite && <MenuItem icon="check" onClick={() => { close(); void sayRead(store, team, a, !a.read); }}>{a.read ? "I haven't read this" : "I've read this"}</MenuItem>}
                    <MenuItem icon="globe" onClick={() => { close(); void openAddress(a.url).catch((e) => store.failed("Could not open the page.", e)); }}>Open page</MenuItem>
                    <MenuItem icon="link" onClick={() => { close(); void copy(a); }}>Copy link</MenuItem>
                    {team.mayWrite && team.mayTakeOff(a) && <><MenuSep /><MenuItem icon="trash" onClick={() => { close(); void takeOff(store, team, a); }}>Take off the list</MenuItem></>}
                  </>}</MoreMenu></div>}>
                  <p class="row-facts">{a.site && <span>{a.site}</span>}<span>{from(a)}</span></p>
                  {a.why && quote(a.why)}
                  {a.readers.length > 0 && <p class="row-where">{readersText(a)}</p>}
                </Row>
              ))}
            </ul>
          </section>
        ))}
      </Rows>
      {all.length > 0 && !found.length && <div class="end blank" role="status"><p class="end-title">No article matches</p><Button onClick={() => { focusFilter(); setQuery(""); }}>Clear search</Button></div>}
    </div>
  );
}

/** What goes to whom is said before it goes: the address in full, because some carry a code that is the person's own. */
export function ShareDialog({ store, team, article, onClose, onList }: { store: Store; team: TeamReading; article: { url: string; title: string; site: string }; onClose: () => void; onList: () => void }) {
  const [why, setWhy] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const address = sharedAddress(article.url) ?? article.url;
  const send = async () => {
    setBusy(true); setError(null);
    try {
      const undo = await team.share({ ...article, why });
      store.toast({ text: team.offline ? `${team.place} gets it once you are back online.` : `Shared with ${team.place}.`, sub: article.title, duration: 8000, actions: [
        { label: "See the list", run: onList },
        { label: "Undo", run: async () => { try { await undo(); } catch (e) { store.failed("Could not take it back.", e); } } },
      ] });
      onClose();
    } catch (e) { setError(explain(e)); setBusy(false); }
  };
  return (
    <Dialog title={`Share with ${team.place}`} width={420} typed={[why]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void send()}>Share</Button></>}>
      <div class="team-share">
        <div><p class="team-title" dir="auto">{article.title}</p><p class="team-address">{address}</p></div>
        <TextArea ariaLabel="Why it is worth reading" placeholder="Why it is worth reading, if you like" rows={3} maxLength={WHY_MAX} value={why} onInput={setWhy} />
        <p class="team-note" data-tells>{`Everyone in ${team.place} sees the title, this address, your line and your name. Your highlights, and how far you read, stay with you.`}{address.includes("?") && " Look at the address first: what comes after the “?” is sometimes a code of your own."}</p>
        {error && <ErrorNote error={error} />}
      </div>
    </Dialog>
  );
}

/** Under the article's title: who shared it, and why. */
export const TeamLine = ({ team, a }: { team: TeamReading; a: TeamArticle }) => (
  <div class="team-line"><p>{a.mine ? `You shared this with ${team.place}` : `${a.who.name} shared this with ${team.place}`}</p>{a.why && quote(a.why)}</div>
);
/** After its last line: one press says to the team that the person read it, and another opens its discussion. Nothing says so by itself. */
export function TeamRead({ store, team, a }: { store: Store; team: TeamReading; a: TeamArticle }) {
  const read = readersText(a), talk = useTalk();
  if (!team.mayWrite && !read && !talk) return null;
  return (
    <div class="team-read">
      {team.mayWrite && <Button icon="check" pressed={a.read} onClick={() => void sayRead(store, team, a, !a.read)}>I've read this</Button>}
      {talk && <Button kind="ghost" icon="chat" label={talk.count ? `Discuss, ${plural(talk.count, "message")}` : undefined} onClick={talk.open}>Discuss{talk.count > 0 && <Badge>{talk.count}</Badge>}</Button>}
      <p>{read || `${team.place} sees your name when you press this.`}</p>
    </div>
  );
}
