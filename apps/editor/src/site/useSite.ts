// Your page, checked as you save (Labs, `labsYourPage`), the Editor's half. While the switch is on, the Browser tells how the pages
// from this computer that are open there are (`coding.site`): the errors of the one being built are marked on their lines, and each
// save has that page looked at again. Nothing is stored and no file is changed from here.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import type { LinkConsumer } from "@mini/sdk/link";
import { parseSites, type Site, SITE_CHECK, SITE_LINK, SITE_RANGE, SITE_SHOW } from "@mini/sdk/site";
import { fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import type { ErrorField } from "../runerrors/errorField";
import { askFiles } from "../runerrors/model";
import { type ErrorMarks, type ErrorMarksDeps, useErrorMarks } from "../runerrors/useErrorMarks";
import { pageAsk, type PageNow, pageOf, tookSave } from "./model";

export interface SiteDeps extends ErrorMarksDeps {
  docOf(path: string): Text | undefined;
  /** Every file of the workspace, by path. */
  all(): Promise<readonly string[]>;
}
/** The marks of the page's errors, in the lazy editor chunk. */
const siteField = (core: { siteMarks: ErrorField }) => core.siteMarks;

export interface YourPage extends Omit<ErrorMarks, "restart"> {
  on: boolean;
  now: PageNow | null;
  /** The last save the page was asked about, "" when none. */
  save: string;
  /** A file was written. */
  saved(path: string): void;
  /** Bring the page forward. */
  show(): void;
  ask(): Promise<void>;
}

export function useSite(d: SiteDeps): YourPage {
  const on = useLabSwitch("labsYourPage");
  const [sites, setSites] = useState<Site[]>([]);
  const [files, setFiles] = useState<readonly string[]>([]);
  const [save, setSave] = useState("");
  const [ours, setOurs] = useState<ReadonlySet<string>>(new Set());
  const link = useRef<LinkConsumer | null>(null), up = useRef(false), count = useRef(0);
  const now = useRef({ d, on, save });
  now.current = { d, on, save };

  useEffect(() => {
    if (!on || !mini.link) return;
    const c = mini.link.consume(SITE_LINK, { range: SITE_RANGE });
    link.current = c;
    const offs = [
      c.on("status", (s) => { up.current = s.state === "up"; if (!up.current) setSites([]); }),
      c.on("state", (v) => setSites(parseSites(v))),
      // Another workspace is another folder: which page is built here is not known yet.
      mini.on("context", () => { setFiles([]); setOurs(new Set()); setSave(""); }),
    ];
    return () => { for (const off of offs) off(); c.close(); link.current = null; up.current = false; setSites([]); setFiles([]); setOurs(new Set()); setSave(""); };
  }, [on]);

  // Which file a build's path is, is looked up among the folder's own, and only once a page names one. Again when it names another.
  const named = sites.flatMap((s) => s.errors.map((e) => e.path ?? "")).filter(Boolean).join("\n");
  useEffect(() => {
    if (!on || !named) return;
    let dead = false;
    void now.current.d.all().then((all) => { if (!dead) setFiles(all); }, () => { /* the folder can't be read: nothing is placed in it */ });
    return () => { dead = true; };
  }, [on, named]);

  // A page that took in a save of ours is the one being built, also after the next save has nothing to do with it.
  useEffect(() => {
    const took = sites.filter((s) => tookSave(s, save)).map((s) => s.id);
    if (took.length) setOurs((o) => (took.every((id) => o.has(id)) ? o : new Set([...o, ...took])));
  }, [sites, save]);

  const page = useMemo(() => pageOf(sites, files, ours, save), [sites, files, ours, save]);
  const known = useMemo(() => (page?.placed.length ? { id: `${page.site.id} ${page.site.at} ${page.placed.map((e) => `${e.file}:${e.line}:${e.words}`).join("|")}`, errors: page.placed, read: page.site.at } : null), [page]);
  const marks = useErrorMarks(d, on, known, siteField);

  const saved = useCallback((path: string) => {
    const c = link.current;
    if (!now.current.on || !c || !up.current) return;
    const id = `s-${++count.current}`;
    setSave(id);
    void c.call(SITE_CHECK, { save: id, files: [path] }).catch(() => { /* the Browser went away: what it said last goes with it */ });
  }, []);
  const show = useCallback(() => {
    const id = page?.site.id;
    if (id) void link.current?.call(SITE_SHOW, { id }).catch(() => { mini.ui.toastError("Browser did not answer. Open the page there."); });
  }, [page]);
  const { gone } = marks;
  const ask = useCallback(async () => {
    if (!page) return;
    const texts = new Map<string, string>();
    for (const path of askFiles(page.placed)) {
      const open = now.current.d.docOf(path);
      try { texts.set(path, open ? open.toString() : await fsx.read(path)); } catch { /* gone or not text: its errors are still named */ }
    }
    try { await mini.intents.send(pageAsk(page, gone, texts)); }
    catch { mini.ui.toastError("Could not hand the errors to the Agent. Try again."); }
  }, [page, gone]);

  return { on, now: page, save, gone, said: marks.said, step: marks.step, goTo: marks.goTo, saved, show, ask };
}
