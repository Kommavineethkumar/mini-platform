// "The bar knows the pane", a dry run in the Browser's pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over the Browser and the person arrows onto one of the Browser's own actions, what it would do is drawn as a strip
// under the page, in the Browser's own chrome (a native page is drawn above the view's HTML, so nothing is drawn over it).
// Only drawn: nothing here can be pressed, no page is read and nothing is fetched or stored, and the strip goes when the
// shell says so (the row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { browserDryRun, DRY_TABS, short, type BrowserDryContext, type BrowserDryRun, type DryAsk } from "../core/barPreview";
import { snoozeLabel } from "../core/snooze";
import { displayUrl } from "../core/url";

/** The part of `mini.bar` the Browser uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => BrowserDryContext, bar: BarLike | undefined): BrowserDryRun | null {
  const [run, setRun] = useState<BrowserDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = browserDryRun(req, held.current());
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function caption(run: BrowserDryRun): string {
  switch (run.kind) {
    case "open": return `A new tab would open at ${short(displayUrl(run.url))}`;
    case "newtab": return "A new tab would open on the start page";
    case "reader":
      if (run.state === "none") return "Reader needs a web page in front";
      if (run.state === "close") return "Reader would close";
      if (run.state === "loading") return "The page is still loading";
      return `Reader would show “${run.title}” as an article`;
    case "bookmark":
      if (run.state === "same") return `${short(displayUrl(run.url))} is already bookmarked`;
      if (run.state === "update") return `The bookmark for ${short(displayUrl(run.url))} would change`;
      return `${short(displayUrl(run.url))} would be bookmarked`;
    case "wake":
      if (!run.due.length) return run.later ? "No snoozed tab is due yet" : "No tab is snoozed";
      return run.due.length === 1 ? `“${run.due[0]}” would come back` : `${count(run.due.length, "snoozed tab", "snoozed tabs")} would come back`;
    case "refused": return "The Browser would refuse this";
  }
}

function detail(run: BrowserDryRun, now: number): string {
  switch (run.kind) {
    case "open":
      return `It opens in ${run.profile} and comes to the front.${run.already ? ` ${count(run.already, "tab already shows", "tabs already show")} this page, and ${run.already === 1 ? "it stays" : "they stay"} open.` : ""}`;
    case "newtab": return `It opens in ${run.profile}, with the address field ready to type in.`;
    case "reader":
      if (run.state === "none") return "Open a web page first. Nothing would change.";
      if (run.state === "close") return "The page shows again as it was. Nothing on the page changes.";
      if (run.state === "loading") return "Reader would ask you to wait for the page to load. Nothing would change.";
      return `Text and pictures from ${run.host || "this page"} in a clean layout, on this device only. If the page doesn't read like an article, Reader says so and nothing changes.`;
    case "bookmark": {
      const into = run.folder ? `in “${short(run.folder, 30)}”${run.newFolder ? ", a folder that would be made for it" : ""}` : "with no folder";
      if (run.state === "same") return "Nothing would change.";
      if (run.state === "update" && run.was) {
        const parts: string[] = [];
        if (run.title !== run.was.title) parts.push(`its title would become “${short(run.title)}”`);
        if (run.folder !== run.was.folder || run.newFolder) parts.push(`it would move ${run.folder ? `to “${short(run.folder, 30)}”${run.newFolder ? ", a folder that would be made for it" : ""}` : "out of its folder"}`);
        const said = parts.join(", and ");
        return said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}. It stays one bookmark.` : "It stays one bookmark.";
      }
      return `Named “${short(run.title)}”, ${into}.`;
    }
    case "wake": {
      const later = run.later && run.next ? `${count(run.later, "tab stays", "tabs stay")} snoozed, the next until ${snoozeLabel(run.next, now)}.` : "";
      if (!run.due.length) return later || "Nothing would change.";
      return `${run.due.length === 1 ? "It comes back" : "They come back"} as open tabs.${later ? ` ${later}` : ""}`;
    }
    case "refused": return run.problem;
  }
}

/** The strip under the page: what would happen, and the snoozed tabs that would come back. */
export function BarDryRunView({ run, now = Date.now() }: { run: BrowserDryRun; now?: number }) {
  const names = run.kind === "wake" && run.due.length > 1 ? run.due.slice(0, DRY_TABS) : [];
  const more = run.kind === "wake" ? run.due.length - names.length : 0;
  return (
    <div class="bar-dry" data-dry={run.kind}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{caption(run)}. Nothing has run yet.</span></div>
      {names.length > 0 && (
        <ul class="bar-dry-list">
          {names.map((n, i) => <li key={i}>{n}</li>)}
          {more > 0 && names.length > 0 && <li class="bar-dry-more">and {count(more, "more", "more")}</li>}
        </ul>
      )}
      <div class="bar-dry-sub">{detail(run, now)}</div>
    </div>
  );
}
