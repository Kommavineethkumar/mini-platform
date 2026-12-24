// The line under a name: what they do and where. When others are from the same company, the company opens them in the list.
import type { Contact } from "../types";
import { peopleSaid, shownName } from "./words";
import "./views.css";

export interface AtCompany { count: number; onShow: () => void }

export function WorkLine({ contact: c, company }: { contact: Contact; company?: AtCompany }) {
  const name = shownName(c), role = c.role === name ? "" : c.role, at = c.company === name ? "" : c.company;
  if (!at || !company) { const work = [role, at].filter(Boolean).join(", "); return work ? <p><bdi>{work}</bdi></p> : null; }
  const said = `Show all ${peopleSaid(company.count)} from ${at}`;
  return <p>{role && <><bdi>{role}</bdi>, </>}<button type="button" class="pp-at" title={said} aria-label={`${at}. ${said}`} onClick={company.onShow}><bdi>{at}</bdi></button></p>;
}
