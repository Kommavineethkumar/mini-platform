// Your page, checked as you save (Labs, `labsYourPage`), the Editor's half. While the switch is on, the Browser tells how the pages
// from this computer that are open there are (`coding.page`): the errors of the one being built are marked on their lines, and each
// save has that page looked at again. Nothing is stored and no file is changed from here.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import type { LinkConsumer } from "@mini/sdk/link";
import { parseSitePicture, parseSites, type Site, SITE_BEFORE, SITE_CHECK, SITE_LINK, SITE_PICTURE, SITE_RANGE, SITE_SHOW, type SitePicture } from "@mini/sdk/site";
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
  /** What the last save changed on the page, while that is out of sight. */
  shown: { save: string; picture: SitePicture } | null;
  dismiss(): void;
  /** A file was written. True when the page being built is known, so that the bar goes on to say what became of it. */
  saved(path: string): boolean;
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
  const now = useRef({ d, on, save, known: false });
  now.current = { d, on, save, known: ours.size > 0 };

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

  // The person begins to change something: the page is kept as it looks now, to say later what the save changed.
  const editing = d.files.some((f) => f.dirty);
  useEffect(() => { if (on && editing && up.current) void link.current?.call(SITE_BEFORE, {}).catch(() => { /* an older Browser, or none: nothing is shown */ }); }, [on, editing]);

  const page = useMemo(() => pageOf(sites, files, ours, save), [sites, files, ours, save]);
  const known = useMemo(() => (page?.placed.length ? { id: `${page.site.id} ${page.site.at} ${page.placed.map((e) => `${e.file}:${e.line}:${e.words}`).join("|")}`, errors: page.placed, read: page.site.at } : null), [page]);
  const marks = useErrorMarks(d, on, known, siteField);

  const saved = useCallback((path: string) => {
    const c = link.current;
    if (!now.current.on || !c || !up.current) return false;
    const id = `s-${++count.current}`;
    setSave(id);
    void c.call(SITE_CHECK, { save: id, files: [path] }).catch(() => { /* the Browser went away: what it said last goes with it */ });
    return now.current.known;
  }, []);
  const show = useCallback(() => {
    const id = page?.site.id;
    if (id) void link.current?.call(SITE_SHOW, { id }).catch(() => { mini.ui.toastError("Browser did not answer. Open the page there."); });
  }, [page]);
  const [shown, setShown] = useState<YourPage["shown"]>(null);
  const after = page?.site.after, looked = after?.save === save && after.look === "changed" && !after.sight ? page?.site.id : undefined;
  useEffect(() => {
    if (!looked) { setShown(null); return; }
    let dead = false;
    void link.current?.call(SITE_PICTURE, { id: looked }).then((v) => { const picture = parseSitePicture(v); if (!dead && picture) setShown({ save, picture }); }, () => { /* the words in the bar say it */ });
    return () => { dead = true; };
  }, [looked, save]);
  const dismiss = useCallback(() => setShown(null), []);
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

  return { on, now: page, save, gone, said: marks.said, step: marks.step, goTo: marks.goTo, shown, dismiss, saved, show, ask };
}
