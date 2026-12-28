// What the two windows that copy to another workspace share: one app (CarryApp.tsx) and a whole project (CarryProject.tsx).
import { Icon, Radio } from "@mini/kit";
import { api } from "../api/client";
import { type CarryParcel, type CarryPlace, COPIES, type CopyRow, knownTo, readCopies, TAKE } from "../state/carryApp";
import "./carryApp.css";

/** With more workspaces than this, the list scrolls. */
const SCROLL_FROM = 6;

/** Asks the Builder of `place`. Throws what the host or Builder says, with its code. */
export async function askThere(place: Pick<CarryPlace, "context">, action: string, input: Record<string, unknown>): Promise<unknown> {
  const r = await api.invoke({ action, input, context: place.context });
  if (r.status === "pending") throw new Error("Mini asks you about this first. Answer it under Requests, then look there before you copy it again.");
  if (r.status !== "ok") throw Object.assign(new Error(r.error?.message ?? "Builder did not answer there."), { code: r.error?.code });
  return r.output;
}

/** What that workspace has of the app: the app it was copied from, then its copies. `both`: also whether both sides' changes fit in one page. */
export async function copiesThere(place: CarryPlace, from: string, parcel: CarryParcel, both = false): Promise<CopyRow[]> {
  const { project: app, version, header, html, origin } = parcel, there = place.context.workspace;
  return readCopies(await askThere(place, COPIES, { workspace: from, app, version, ...(both ? { header, html } : {}), ...knownTo(parcel, there), ...(origin?.workspace === there ? { origin: origin.app } : {}) }));
}

/** The app, as the Builder that takes it wants it: `from` says where it comes from, and `known` what it has of the other one. */
export const given = ({ project, name, about, icon, tour, header, html, number, version }: CarryParcel, workspace: string, known: object): Record<string, unknown> =>
  ({ from: { workspace, app: project, number, version }, name, about, ...(icon ? { icon } : {}), ...(tour ? { tour } : {}), header, html, ...known });

/** A workspace's Builder keeps the app, and says what it is called there and which version that is. */
export async function takeWith(place: Pick<CarryPlace, "context">, parcel: CarryParcel, input: Record<string, unknown>): Promise<{ project: string; title: string; number: number; mark?: string }> {
  const out = await askThere(place, TAKE, input) as { project?: unknown; name?: unknown; number?: unknown; mark?: unknown } | null;
  if (typeof out?.project !== "string") throw new Error("Builder did not answer there.");
  return { project: out.project, title: typeof out.name === "string" && out.name ? out.name : parcel.name, number: typeof out.number === "number" ? out.number : parcel.number, ...(typeof out.mark === "string" ? { mark: out.mark } : {}) };
}

/** The other workspace's Builder keeps the app: as a new one, or as the next version of `row`, there already, put together with it when `both`.
 *  `token`: the press that asks, so that asking again makes no second copy. */
export const takeThere = (place: CarryPlace, from: string, parcel: CarryParcel, row?: CopyRow, both = false, token?: string) => takeWith(place, parcel, {
  ...given(parcel, from, knownTo(parcel, place.context.workspace)), ...(token ? { token } : {}),
  ...(row ? { onto: row.project, ...(row.source ? { origin: row.project } : {}), ...(row.at ? { at: row.at } : {}), ...(both ? { both: true } : {}) } : {}),
});

/** Where it goes: a choice only when there is one. */
export function CarryWhere({ places, place, busy, onPick }: { places: readonly CarryPlace[]; place: CarryPlace | undefined; busy: boolean; onPick: (workspace: string) => void }) {
  if (places.length > 1) return (
    <fieldset class="cya-part" disabled={busy}>
      <legend>Where</legend>
      <div class={`cya-rows${places.length > SCROLL_FROM ? " long" : ""}`}>
        {places.map((p) => <Radio key={p.context.workspace} name="carry-where" checked={p === place} disabled={busy} label={p.name} sub={p.whose === p.name ? undefined : p.whose} onChange={() => onPick(p.context.workspace)} />)}
      </div>
    </fieldset>
  );
  return place
    ? <div><h3 class="cya-h">Where</h3><p>{place.name}<span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)" }}>{place.whose}</span></p></div>
    : <p>You have no other workspace now.</p>;
}

export function CarryWords({ title, icon, rows }: { title: string; icon: string; rows: readonly string[] }) {
  return <div><h3 class="cya-h">{title}</h3><ul>{rows.map((r) => <li key={r}><Icon name={icon} size={14} /><span>{r}</span></li>)}</ul></div>;
}

export const CarryNotes = ({ notes }: { notes: readonly string[] }) => (notes.length > 0 ? <div class="cya-notes">{notes.map((n) => <p key={n}>{n}</p>)}</div> : null);
