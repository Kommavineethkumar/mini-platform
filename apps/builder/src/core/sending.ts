// The package an app leaves Builder as, for Publish (this Mini) and Share (other people): its stable id and its version. A
// version always means the same app: when nothing changed since the last package that was made, that version is sent again, so
// the copy a person has and the copy they share are one version and nobody is offered an update that changes nothing.
import { snapshotSha } from "./app/history";
import { newsText, type Note, notesFor } from "./app/news";
import { sanitize } from "./app/sanitize";
import { surfacesOf } from "./app/surfaces";
import { teamKeyFor } from "./app/team";
import { base64, installPackage } from "./package";
import { isGiven, sentEntry, withSent } from "./published";
import type { Draft } from "./types";

export interface Sending {
  /** The draft to keep: the id, the version and what was sent. */
  draft: Draft;
  base64: string;
  /** The app keeps records its people can share (core/app/team.ts). */
  records: boolean;
}

/** What the package holds apart from its version number and what its maker says is new. */
const contentKey = async (d: Draft) => (await snapshotSha(base64(installPackage({ ...d, version: "0.0.0", sent: undefined })))).slice(0, 32);

/** What is new, as its maker wrote it, and the notes of the version people have now. */
export interface News { text: string; before: readonly Note[] }

/**
 * `next` is the draft with its id and the version it gets if it changed. `again: false` asks for a new version whatever happened
 * (adding the same version over itself would change nothing the person can see). `news` goes into the version. One that was made ready
 * without any gets it, unless it was given to someone: then its number stands for what they got. Other words than the ones it had make a
 * new version for the same reason. A new number for the same app keeps the words it had.
 */
export async function sendingOf(d: Draft, next: Draft, again = true, news?: News): Promise<Sending> {
  const key = await contentKey(next);
  const last = d.sent?.[0];
  const same = again && last?.key === key && last.version === d.version && d.id === next.id
    && (!news || (!last.news && !isGiven(last)) || (last.news?.find((n) => n.version === last.version)?.text ?? "") === newsText(news.text));
  const out = same ? { ...next, version: d.version } : next;
  const turn = d.app?.turns[d.app.head]?.id;
  // Words nobody read yet go with the new number; ones people have read stay with the number they read them in.
  const had = !news && last?.key === key ? last.news?.map((n) => (n.version === last.version && !isGiven(last) ? { ...n, version: out.version } : n)) : undefined;
  const told = news ? { news: notesFor(out.version, news.text, news.before) } : had ? { news: had } : {};
  const sent = turn && !same ? withSent(d.sent, { ...await sentEntry(out, turn, key), ...told })
    : same && news && !last.news ? d.sent?.map((x) => (x === last ? { ...x, ...told } : x)) : d.sent;
  const draft = { ...out, ...(sent ? { sent } : {}) };
  return { draft, base64: base64(installPackage(draft)), records: Boolean(d.app && teamKeyFor(out, surfacesOf(sanitize(d.app.html).html))) };
}
