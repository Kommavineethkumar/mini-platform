import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Tabs, formatShortcut } from "@mini/kit";
import { byteLength } from "../core/generate";
import { resetFile, setFile } from "../core/edit";
import type { Draft, FileKey, Issue, SurfaceId } from "../core/types";

const FILES: { key: FileKey; tab: string; path: string; lang: string }[] = [
  { key: "view", tab: "View", path: "src/main.tsx", lang: "TSX" },
  { key: "styles", tab: "Styles", path: "src/styles.css", lang: "CSS" },
  { key: "worker", tab: "Worker", path: "src/worker.ts", lang: "TypeScript" },
  { key: "skill", tab: "Skill", path: "static/skills/…/SKILL.md", lang: "Markdown" },
  { key: "bot", tab: "Bot", path: "static/bots/….bot.json", lang: "JSON" },
];

/** The code of the app. Plain text areas on purpose: they work with the keyboard, the screen reader and the system's own text tools. */
export function CodeEditor({ draft, set, issues, file, onFile }: { draft: Draft; set: (d: Draft) => void; issues: Issue[]; file: FileKey; onFile: (k: FileKey) => void }) {
  const [armedFor, setArmedFor] = useState<object | null>(null);
  const timer = useRef<number>(0);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  const on = (s: SurfaceId) => draft.surfaces.includes(s);
  const visible = FILES.filter((f) => (f.key === "worker" ? true : f.key === "skill" ? on("skill") : f.key === "bot" ? on("bot") : on("main")));
  const cur = visible.find((f) => f.key === file) ?? visible[0];
  const text = draft.files[cur.key];
  const mine = issues.filter((i) => i.path === `files.${cur.key}`);
  // The file as the draft started with it fits the whole blueprint to the draft: worked out once per file and blueprint, not per key.
  const start = useMemo(() => resetFile(draft, cur.key).files[cur.key], [draft.blueprint, draft.tailor, cur.key]);
  const changed = text !== start;
  // Confirm the particular draft, actual visible file, reviewed text and reset baseline, not another file in the same editor.
  const target = useMemo(() => ({ id: draft.id, project: draft.projectId, blueprint: draft.blueprint, file: cur.key, text, start }),
    [draft.id, draft.projectId, draft.blueprint, cur.key, text, start]);
  useLayoutEffect(() => { clearTimeout(timer.current); setArmedFor(null); }, [target]);
  const armed = armedFor === target;

  // A destructive action asks once, in the button itself: the second press does it.
  const reset = () => {
    if (!armed) { setArmedFor(target); clearTimeout(timer.current); timer.current = window.setTimeout(() => setArmedFor(null), 3000); return; }
    clearTimeout(timer.current); setArmedFor(null); set(resetFile(draft, cur.key));
  };
  return (
    <div class="editor">
      <Tabs label="Files" items={visible.map((f) => ({ value: f.key, label: f.tab }))} value={cur.key} onChange={onFile} />
      <div class="ed-bar">
        <span class="mono ell">{cur.path}</span>
        <span class="muted num">{text.split("\n").length} lines · {(byteLength(text) / 1024).toFixed(1)} KB</span>
        <button type="button" class="btn sm ghost" disabled={!changed} onClick={reset} aria-label={armed ? `Confirm: reset ${cur.path} to the blueprint` : `Reset ${cur.path} to the blueprint`}>
          {armed ? "Press again to reset" : "Reset file"}
        </button>
      </div>
      <textarea class="code mono" spellcheck={false} autocapitalize="off" autocomplete="off" wrap="off" value={text} aria-label={`Edit ${cur.path} (${cur.lang})`}
        aria-describedby="ed-help" onInput={(e) => set(setFile(draft, cur.key, (e.target as HTMLTextAreaElement).value))} />
      <p id="ed-help" class="muted small">Tab moves to the next control. The preview updates as you type, or at once with {formatShortcut("Mod+S")}.</p>
      {mine.length > 0 && (
        <ul class="ed-issues" aria-label="Problems in this file">
          {mine.map((i, k) => <li key={k}><b>{i.severity === "error" ? "Error" : "Check"}</b> {i.message}</li>)}
        </ul>
      )}
    </div>
  );
}
