// What one person was thanked for, on their profile: the newest three, and the rest under a press. No number says how many.
import { useState } from "preact/hooks";
import { Button, Section } from "@mini/kit";
import type { Person } from "../types";
import { useSession } from "../session";
import { useThanks, type ThanksList } from "../useThanks";
import { bare } from "../util";
import { ThanksCard } from "./ThanksCard";

const FEW = 3;
export const useProfileThanks = (person: Pick<Person, "userId">, on: boolean): ThanksList => { const s = useSession(); return useThanks(s.account, bare(s.org.id), { user: bare(person.userId) }, on); };

export function ProfileThanks({ list, name, self }: { list: ThanksList; name: string; self: boolean }) {
  const [all, setAll] = useState(false);
  const rows = list.page?.rows ?? [];
  if (!rows.length) return null;
  const more = rows.length > FEW || list.page?.more;
  return <Section title={self ? "Thanks you were given" : `Thanks for ${name}`}>
    <div class="thx-few">{(all ? rows : rows.slice(0, FEW)).map((t) => <ThanksCard key={t.id} t={t} small own={self} onChange={(now) => list.set(t.id, now)} />)}</div>
    {more && !all && <div><Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show more</Button></div>}
    {all && list.page?.more && <div><Button size="sm" kind="ghost" disabled={list.busy} onClick={() => void list.more()}>{list.busy ? "Loading…" : "Show earlier ones"}</Button></div>}
  </Section>;
}
