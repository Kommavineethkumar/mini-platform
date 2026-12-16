// mini://permissions (everyday basics, round two): every site with a remembered answer, in one list. Each answer can be changed
// (Allowed or Blocked), taken back (Ask again: Mini asks the next time the site wants it), or the whole site forgotten. The rows
// come from core/sitePermissions.ts; the changes go through the same functions site information uses (live.ts, loginSave.ts), so
// both always agree. Private tabs keep no answers, so none appear here.
import { useState } from "preact/hooks";
import { Button, Chip, Empty, Field, PageHead, Select } from "@mini/kit";
import { NEVER_ROW } from "../core/loginSave";
import { siteRows, sitesLine, type Decision, type SiteRow } from "../core/sitePermissions";
import { forgetAnswer, forgetSiteAnswers, rememberAnswer, sitePerms } from "../live";
import { neverSites, offerSaveAgain } from "../loginSave";
import { profiles } from "../profileState";

const CHOICES: { value: Decision; label: string }[] = [{ value: "allow", label: "Allowed" }, { value: "deny", label: "Blocked" }];

function forgetSite(row: SiteRow) {
  if (row.origin) forgetSiteAnswers(row.origin, row.profile);
  if (row.neverSave) void offerSaveAgain(row.host);
}

export function SitePermissionsPage() {
  const [q, setQ] = useState("");
  const found = siteRows(sitePerms.value, neverSites.value, profiles.value, q);
  const cut = sitesLine(found);
  const none = found.total === 0;
  return (
    <div class="int"><div class="int-in" data-testid="permissions-page">
      <PageHead icon="lock" title="Site permissions" sub={none && !q ? undefined : `${found.total.toLocaleString()} ${found.total === 1 ? "site" : "sites"}`}
        right={<div class="sp-search"><Field icon="search" value={q} onInput={setQ} placeholder="Search sites" /></div>} />
      <p class="sp-lead muted">Answers you asked Mini to remember for a site. Change one here, or take it back and Mini asks again the next time the site wants it.</p>
      {none && (q.trim()
        ? <Empty icon="search" title="No matching sites" sub="Try fewer letters." />
        : <Empty icon="lock" title="No remembered answers" sub="When you ask Mini to remember an answer for a site, or tell it never to offer to save a login there, the site is listed here. Private tabs never keep one." />)}
      <ul class="sp-list" aria-label="Sites with a remembered answer">
        {found.rows.map((row) => (
          <li key={row.key} class="sp-site" data-testid="site-row">
            <div class="sp-head">
              <b class="sp-host">{row.host}</b>
              {row.profileName && <Chip size="sm">{row.profileName}</Chip>}
              {row.origin?.startsWith("http://") && <Chip size="sm">Not secure</Chip>}
              <span class="sp-grow" />
              {row.answers.length + (row.neverSave ? 1 : 0) > 1 && <Button size="sm" kind="ghost" label={`Forget every answer for ${row.host}`} onClick={() => forgetSite(row)}>Forget this site</Button>}
            </div>
            {row.origin && row.answers.map((a) => (
              <div key={a.permission} class="perm-row">
                <span class="t">{a.name}</span>
                <Select ariaLabel={`${a.name} for ${row.host}`} value={a.decision} options={CHOICES} width={130}
                  onChange={(d) => { if (row.origin && d !== a.decision) rememberAnswer(row.origin, a.permission, d, row.profile); }} />
                <Button size="sm" kind="ghost" label={`Ask again for ${a.name} on ${row.host}`} onClick={() => { if (row.origin) forgetAnswer(row.origin, a.permission, row.profile); }}>Ask again</Button>
              </div>
            ))}
            {row.neverSave && (
              <div class="perm-row">
                <span class="t muted">{NEVER_ROW}</span>
                <Button size="sm" kind="ghost" label={`Offer to save logins for ${row.host} again`} onClick={() => void offerSaveAgain(row.host)}>Offer again</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {cut && <p class="sp-lead muted" role="status">{cut}</p>}
    </div></div>
  );
}
