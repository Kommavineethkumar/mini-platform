// How bringing many sites goes: one line over the list while it runs, then what came of it, until the person puts it away.
import { Banner, BusyButton, Button, Dialog, ProgressLine } from "@mini/kit";
import { useState } from "preact/hooks";
import { listedName } from "../core/siteList";
import { siteOf } from "../core/url";
import { type Bring, type Bringer, bringWords } from "./bring";
import { plural } from "./words";

export function BringLine({ bringer, bring }: { bringer: Bringer; bring: Bring }) {
  const [why, setWhy] = useState(false);
  if (bring.state === "running") return (
    <div class="bring-line">
      <span class="bring-at">Following {plural(bring.of, "site")}, {bring.done} done</span>
      <Button size="sm" kind="ghost" onClick={() => bringer.stop()}>Stop</Button>
      <ProgressLine value={bring.of ? bring.done / bring.of : 0} color="var(--ink2)" label={`Following ${plural(bring.of, "site")}`} />
    </div>
  );
  const undoing = bring.state === "undoing";
  return (
    <>
      <Banner layout="bleed" class="bring-end" tone={bring.made.length ? "ok" : "info"} onDismiss={undoing ? undefined : () => bringer.clear()} action={<>
        {bring.made.length > 0 && <BusyButton size="sm" busy={undoing} busyLabel="Undoing…" onClick={() => void bringer.undo()}>Undo</BusyButton>}
        {bring.missed.length > 0 && <Button size="sm" haspopup="dialog" disabled={undoing} onClick={() => setWhy(true)}>See why</Button>}
      </>}>{bringWords(bring)}</Banner>
      {why && (
        <Dialog title={bring.missed.length === 1 ? "One site could not be followed" : `${bring.missed.length} sites could not be followed`} width={440} onClose={() => setWhy(false)}
          footer={<Button kind="primary" onClick={() => { setWhy(false); void bringer.start(bring.missed.map((m) => m.site), true); }}>Try {bring.missed.length === 1 ? "it" : "them"} again</Button>}>
          {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
          <ul role="list" class="bring-list">
            {bring.missed.map(({ site, why }) => <li key={site.feed} class="bring-missed"><span dir="auto">{listedName(site)}</span><span class="bring-sub">{siteOf(site.feed)} · {why}</span></li>)}
          </ul>
        </Dialog>
      )}
    </>
  );
}
