// What the two windows that copy to another workspace share: one app (CarryApp.tsx) and a whole project (CarryProject.tsx).
import { Icon, Radio } from "@mini/kit";
import { api } from "../api/client";
import { type CarryParcel, type CarryPlace, TAKE } from "../state/carryApp";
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

/** The other workspace's Builder keeps the app: as a new one, or as the next version of the copy `onto`. */
export async function takeThere(place: CarryPlace, from: string, parcel: CarryParcel, onto?: string): Promise<{ project: string; title: string }> {
  const { name, about, icon, header, html, number, version } = parcel;
  const out = await askThere(place, TAKE, { from: { workspace: from, app: parcel.project, number, version }, name, about, ...(icon ? { icon } : {}), header, html, ...(onto ? { onto } : {}) }) as { project?: unknown; name?: unknown } | null;
  if (typeof out?.project !== "string") throw new Error("Builder did not answer there.");
  return { project: out.project, title: typeof out.name === "string" && out.name ? out.name : name };
}

/** Where it goes: a choice only when there is one. */
export function CarryWhere({ places, place, busy, onPick }: { places: readonly CarryPlace[]; place: CarryPlace | undefined; busy: boolean; onPick: (workspace: string) => void }) {
  if (places.length > 1) return (
    <fieldset class="cya-part" disabled={busy}>
      <legend>Where</legend>
      <div class={`cya-rows${places.length > SCROLL_FROM ? " long" : ""}`}>
        {places.map((p) => <Radio key={p.context.workspace} name="carry-where" checked={p === place} disabled={busy} label={p.name} sub={p.whose} onChange={() => onPick(p.context.workspace)} />)}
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
