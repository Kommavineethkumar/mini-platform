// Labs: X-ray (browse.html#xray), what your cut changed: once a page has been loaded again with sites newly cut, site
// information compares this load with the tab's last load of the same page before the cut (core/xrayBefore.ts): what the
// cut sites sent then and now, the size they no longer sent, and the whole page on both loads. It only shows: sites,
// counts and sizes, in memory, never stored or sent, and nothing reaches the Agent.
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { SAVED_NOTE, SAVED_PARTIAL, SAVED_TITLE, savedLess, savedLine, siteSavedFigures, wholeLine, type CutSaved } from "../core/xrayBefore";

const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };
const nameStyle = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" };
const metaStyle = { fontSize: "var(--fs-meta)" };

export function XrayCutSaved({ saved }: { saved: CutSaved }) {
  const [open, setOpen] = useState(false);
  const less = savedLess(saved);
  const many = saved.sites.length > 1;
  return (
    <div class="xray-saved" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)", paddingTop: "var(--sp-15)" }}>
      <div class="sec-title" style={{ padding: 0 }}>{SAVED_TITLE}</div>
      <div class="xray-saved-line" style={{ fontSize: "var(--fs-sm)" }}>{less ? `${savedLine(saved)} ${less}` : savedLine(saved)}</div>
      <div class="xray-saved-whole muted" style={metaStyle}>{wholeLine(saved)}</div>
      {many && (
        <div>
          <Button size="sm" kind="ghost" expanded={open} title="What each site you cut sent on both loads" onClick={() => setOpen(!open)}>{`${saved.sites.length} sites`}</Button>
        </div>
      )}
      {many && open && (
        <ul class="xray-saved-sites" aria-label="What each site you cut sent" style={{ listStyle: "none", margin: 0, padding: "0 0 0 var(--sp-2)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" }}>
          {saved.sites.map((x) => (
            <li key={x.site} class="xray-saved-site" style={rowStyle}>
              <span style={nameStyle}>{x.site}</span>
              <span class="muted">{siteSavedFigures(x)}</span>
            </li>
          ))}
        </ul>
      )}
      {saved.partial && <div class="muted" style={metaStyle}>{SAVED_PARTIAL}</div>}
      <div class="muted" style={metaStyle}>{SAVED_NOTE}</div>
    </div>
  );
}
