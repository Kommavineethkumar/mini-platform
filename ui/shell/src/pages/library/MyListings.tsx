// My listings (BLD-14, minimal): what the caller has sent to a portal, as status chips with counts over one row per submission.
import { useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Banner, Button, Chip, ChipGroup, Dialog, EmptyPanel, ListRow, Select } from "@mini/kit";
import { api } from "../../api/client";
import { useLoad, useSettleSm } from "../common/hooks";
import { scopeLabel } from "../common/scopes";
import { ErrorState, Loading } from "../common/ui";
import { LISTING_CHIPS, listingCounts, listingStatusLabel, myListingRows, type ListingRow, type ListingStatus, type PublishOutcome } from "./publish";

/** The account's Resubmit, when the host can open Publish. */
const resubmitOn = (f: ((row: ListingRow, account: string) => void) | undefined, account: string) => (f ? (r: ListingRow) => f(r, account) : undefined);
const bare = (id: string) => id.slice(id.lastIndexOf("/") + 1);
const TONE: Record<string, "warn" | "ok" | "danger" | "neutral"> = { pending: "warn", approved: "ok", rejected: "danger", withdrawn: "neutral" };

/** Every org of the account, asked at once. One org that fails does not hide the others; all failing is an error. */
async function loadListings(tree: ContextsTree | undefined, accountId: string): Promise<{ rows: ListingRow[]; partial: boolean }> {
  const acct = tree?.accounts.find((a) => a.id === accountId);
  if (!acct) return { rows: [], partial: false };
  const got = await Promise.allSettled(acct.orgs.map(async (o) => myListingRows(await api.portal(acct.id, "GET", `orgs/${encodeURIComponent(bare(o.id))}/listings`), acct.user.id)));
  const ok = got.flatMap((g) => (g.status === "fulfilled" ? [g.value] : []));
  if (acct.orgs.length && !ok.length) throw new Error("Portal listings could not be checked.");
  return { rows: ok.flat().sort((a, b) => b.requestedAt - a.requestedAt), partial: ok.length !== got.length };
}

export function MyListings(props: { tree: ContextsTree | undefined; account?: string; outcome?: PublishOutcome; onClose: () => void;
  /** BLD-14: Resubmit a listing that was sent back: the host opens Publish for its next version. Without it, no Resubmit shows. */
  onResubmit?: (row: ListingRow, account: string) => void }) {
  const accounts = props.tree?.accounts ?? [];
  const [account, setAccount] = useState(props.account && accounts.some((a) => a.id === props.account) ? props.account : accounts[0]?.id ?? "");
  const current = accounts.find(a => a.id === account);
  const listKey = JSON.stringify([account, current?.user.id, current?.orgs.map(o => o.id)]);
  const outcome = account === props.account ? props.outcome : undefined;
  const tone = outcome?.status === "approved" ? "ok" : outcome?.status === "rejected" ? "danger" : "warn";
  return (
    <Dialog title="My listings" sub="What you have sent to a portal, and what came of it." width={560} onClose={props.onClose} footer={<Button kind="primary" onClick={props.onClose}>Done</Button>}>
      <div class="pub-stack">
        {outcome && <Banner tone={tone} role="status" title={outcome.status === "pending" ? "Sent for approval" : outcome.status === "unknown" ? "Publication not confirmed" : listingStatusLabel(outcome.status)}>{outcome.text}</Banner>}
        {accounts.length > 1 && <Select label="Portal account" value={account} onChange={setAccount}
          options={accounts.map((a) => ({ value: a.id, label: `${a.user.email} · ${a.portalUrl.replace(/^https?:\/\//, "")}` }))} />}
        <AccountListings key={listKey} tree={props.tree} account={account} outcome={outcome} onResubmit={resubmitOn(props.onResubmit, account)} />
      </div>
    </Dialog>
  );
}

function AccountListings(props: { tree: ContextsTree | undefined; account: string; outcome?: PublishOutcome; onResubmit?: (row: ListingRow) => void }) {
  const { account } = props;
  const resubmit = props.onResubmit;
  const [filter, setFilter] = useState<ListingStatus | undefined>();
  const res = useLoad(() => loadListings(props.tree, account), [account]);
  const rows = res.data?.rows ?? [];
  const incomplete = !!res.data && (!!res.error || res.data.partial);
  const counts = listingCounts(rows);
  const shown = filter ? rows.filter((r) => r.status === filter) : rows;
  // Another status picked: the rows under the chips settle into place.
  const list = useRef<HTMLDivElement>(null);
  useSettleSm(list, filter);
  return <>
        {incomplete && <Banner tone="warn" title="Some listings couldn’t be checked">
          {res.error ? "Showing what was returned before the last check failed." : "Showing only the organisations that answered."}
          {" "}<Button size="sm" disabled={res.loading} onClick={() => void res.reload()}>Retry listing check</Button>
        </Banner>}
        {res.error && !res.data ? <ErrorState error={res.error} cause={res.cause} onRetry={res.reload} title="Mini cannot load your listings" safe="Your listings were not changed." />
          : res.loading && !res.data ? <Loading rows={3} />
          : !rows.length && incomplete ? <p role="status">No listings were confirmed by this check.</p>
          : !rows.length ? <EmptyPanel size="compact" icon="upload" title={props.outcome?.status === "unknown" ? "No listing was returned" : "Nothing published yet"} body={props.outcome?.status === "unknown" ? "An empty list does not confirm what happened to the submission." : "Apps you publish to a project, workspace or organisation wait here for an approver."} />
          : <>
            <ChipGroup label="Status">
              {LISTING_CHIPS.map((c) => <Chip key={c.value} pressed={filter === c.value} onClick={() => setFilter(filter === c.value ? undefined : c.value)}>{c.label} {counts[c.value]}</Chip>)}
            </ChipGroup>
            {shown.length ? <div class="pub-list" ref={list}>{shown.map((r) => (
              <ListRow key={r.id} wrap title={`${r.name} ${r.version}`} sub={r.note ? `${scopeLabel({ kind: r.scopeKind, id: r.scopeId } as never, props.tree)} · ${r.note}` : scopeLabel({ kind: r.scopeKind, id: r.scopeId } as never, props.tree)}
                trail={<span class="pub-trail">
                  <Chip tone={TONE[r.status] ?? "neutral"} size="sm">{listingStatusLabel(r.status)}</Chip>
                  {r.status === "rejected" && resubmit && <Button size="sm" label={`Resubmit ${r.name}`} onClick={() => resubmit(r)}>Resubmit…</Button>}
                </span>} />
            ))}</div> : <div class="muted pub-small" role="status">{incomplete ? "No listing shown has this status." : "No listing has this status."}</div>}
          </>}
  </>;
}
