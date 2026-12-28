// What an app's own pages say of who looks after it (docs/design/builder-share.md, "Who looks after an app"): one row, and a banner
// when there is something to know. Nothing at all where the Portal cannot say.
import { Banner, Button } from "@mini/kit";
import { keepRequest, type KeepRequest } from "../../state/keepApp";
import { appById, openCore } from "../../state/store";
import { keeperWords, mayKeep, type KeepPlace, type Keeping } from "./keepModel";
import "./share.css";

export const openKeep = (at: KeepPlace, name: string, start?: KeepRequest["start"]) => { keepRequest.value = { ...at, name, ...(start ? { start } : {}) }; };

/** The Library, on the app that people use from now on. */
export const openInstead = (packageId: string) => openCore("library", "", { tab: "apps", add: packageId });

/** What the button to that app says: somebody who has it already does not get it again. */
export const insteadLabel = (i: { packageId: string; name: string }) => `${appById.value.has(i.packageId) ? "See" : "Get"} ${i.name}`;

/** Who looks after it, and the way to change that for whoever may. Somebody who is only asked has the banner's Answer. */
export function KeeperValue({ at, keeping }: { at: KeepPlace; keeping: Keeping }) {
  const may = mayKeep({ ...keeping, can: { ...keeping.can, answer: false } });
  return (
    <span class="keep-who">
      {keeperWords(keeping)}
      {may && <Button size="sm" kind="ghost" label={`Change who looks after ${keeping.name}, or retire it`} onClick={() => openKeep(at, keeping.name)}>Change…</Button>}
    </span>
  );
}

/** Retired, asked, or left without anybody: the one of these that matters most. */
export function KeepBanner({ at, keeping, installed }: { at: KeepPlace; keeping: Keeping; installed: boolean }) {
  const { retired, offer, owner, name } = keeping, details = (label: string, start?: KeepRequest["start"]) => <Button size="sm" onClick={() => openKeep(at, name, start)}>{label}</Button>;
  if (retired) {
    const instead = retired.instead;
    return (
      <Banner tone="info" role="status" title={`${retired.by.name} retired this app`} action={instead ? <Button size="sm" onClick={() => openInstead(instead.packageId)}>{insteadLabel(instead)}</Button> : keeping.can.bringBack ? details("Details") : undefined}>
        {installed ? "Your copy and its records stay. No new versions come." : "You can still add it to see its records. No new versions come."}
      </Banner>
    );
  }
  if (keeping.can.answer && offer) return <Banner tone="info" role="status" title={`${offer.by.name} asks you to look after this app`} action={details("Answer")} />;
  if (!owner.here) {
    const may = keeping.can.handOver || keeping.can.take;
    return <Banner tone="warn" role="status" title={`${owner.name} looked after this app, and has left`} action={may && !offer ? details("Choose someone", "handOver") : undefined}>{offer ? `${offer.to.name} is asked to take it on.` : may ? "It works as before. Nobody sends new versions now." : "It works as before. Ask an admin who looks after it now."}</Banner>;
  }
  return null;
}
