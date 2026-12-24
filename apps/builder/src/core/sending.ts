// The package an app leaves Builder as, for Publish (this Mini) and Share (other people): its stable id and its version. A
// version always means the same app: when nothing changed since the last package that was made, that version is sent again, so
// the copy a person has and the copy they share are one version and nobody is offered an update that changes nothing.
import { snapshotSha } from "./app/history";
import { sanitize } from "./app/sanitize";
import { surfacesOf } from "./app/surfaces";
import { teamKeyFor } from "./app/team";
import { MAX_SENT } from "./edit";
import { lookOf } from "./naming";
import { base64, installPackage } from "./package";
import type { Draft } from "./types";

export interface Sending {
  /** The draft to keep: the id, the version and what was sent. */
  draft: Draft;
  base64: string;
  /** The app keeps records its people can share (core/app/team.ts). */
  records: boolean;
}

/** What the package holds apart from its version number. */
const contentKey = async (d: Draft) => (await snapshotSha(base64(installPackage({ ...d, version: "0.0.0" })))).slice(0, 32);

/**
 * `next` is the draft with its id and the version it gets if it changed. `again: false` asks for a new version whatever happened
 * (adding the same version over itself would change nothing the person can see).
 */
export async function sendingOf(d: Draft, next: Draft, again = true): Promise<Sending> {
  const key = await contentKey(next);
  const last = d.sent?.[0];
  const same = again && last?.key === key && last.version === d.version && d.id === next.id;
  const out = same ? { ...next, version: d.version } : next;
  const turn = d.app?.turns[d.app.head]?.id;
  const sent = turn && !same ? [{ version: out.version, turn, key, look: lookOf(out) }, ...(d.sent ?? [])].slice(0, MAX_SENT) : d.sent;
  return { draft: { ...out, ...(sent ? { sent } : {}) }, base64: base64(installPackage(out)), records: Boolean(d.app && teamKeyFor(out, surfacesOf(sanitize(d.app.html).html))) };
}
