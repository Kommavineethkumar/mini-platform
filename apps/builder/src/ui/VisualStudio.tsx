import type { ComponentChildren } from "preact";
import { Inspector } from "./Inspector";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useEdgeCue } from "./edgeCue";
import { Button, Dialog, Field, Icon, Segmented, Select, Toolbar, ToolbarButton } from "@mini/kit";
import { CopyButton } from "./CopyButton";
import {
  applyVisual,
  block,
  BLOCKS,
  generatedFiles,
  visualOf,
  type InstalledAction,
  type VisualBlock,
  type VisualProject,
} from "../core/visual";
import type { Draft } from "../core/types";
import type { Store, ProjectInfo } from "../core/persist";
import { draftOf } from "../core/blueprints";
import { canReplaceVisualLayout, layoutFromDescription } from "../core/draftCreate";
import { suggestId } from "../core/validate";

const EDITOR_PREVIEW_WIDTH = "(min-width: 1100px)";

export function VisualStudio({
  draft,
  set,
  store,
  actions = [],
  description,
  onPreview,
  renderSuggestionPreview,
  renderEditingPreview,
  onEditCode,
}: {
  draft: Draft;
  set(d: Draft, expected?: Draft): void;
  store: Store;
  actions?: InstalledAction[];
  description?: { text: string; set(text: string): void; kept?: boolean; focus?(): void };
  onPreview(snapshot: Draft | null, selectedBlockId?: string): void;
  renderSuggestionPreview?(snapshot: Draft, back: () => void): ComponentChildren;
  renderEditingPreview?(draft: Draft): ComponentChildren;
  onEditCode?(): void;
}) {
  const visual = useMemo(() => visualOf(draft), [draft]);
  const ownsLayoutFiles = useMemo(() => canReplaceVisualLayout(draft), [draft]);
  const [selected, select] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [error, setError] = useState("");
  const [localPrompt, setLocalPrompt] = useState("");
  const prompt = description?.text ?? localPrompt;
  const setPrompt = description?.set ?? setLocalPrompt;
  const promptHint = [
    description?.kept && "Kept your Visual description. The other text is still in Compose.",
    visual.intent === "bot" && "Your flow and persona stay as they are.",
  ].filter(Boolean).join(" ");
  const promptForm = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!description?.focus) return;
    promptForm.current?.querySelector("input")?.focus();
    description.focus();
  }, [description?.focus]);
  const [switching, setSwitching] = useState(false);
  const editable = !switching && ownsLayoutFiles;
  const [wideEditor, setWideEditor] = useState(() =>
    typeof matchMedia === "function" && matchMedia(EDITOR_PREVIEW_WIDTH).matches);
  const [editingPreviewKey, setEditingPreviewKey] = useState<string>();
  const editingPreviewSwitch = useRef<HTMLDivElement>(null);
  const regularPreviewButton = useRef<HTMLButtonElement>(null);
  const editingPreviewRegion = useRef<HTMLElement>(null);
  const restoreNarrowPreviewFocus = useRef(false);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const width = matchMedia(EDITOR_PREVIEW_WIDTH);
    const updateWidth = () => {
      setWideEditor(width.matches);
      if (!width.matches) {
        const active = document.activeElement;
        restoreNarrowPreviewFocus.current = !!active &&
          (!!editingPreviewSwitch.current?.contains(active) || !!editingPreviewRegion.current?.contains(active));
        setEditingPreviewKey(undefined);
      }
    };
    width.addEventListener("change", updateWidth);
    updateWidth();
    return () => width.removeEventListener("change", updateWidth);
  }, []);
  useLayoutEffect(() => {
    if (wideEditor || !restoreNarrowPreviewFocus.current) return;
    restoreNarrowPreviewFocus.current = false;
    const active = document.activeElement;
    if (!active?.isConnected || active === document.body) regularPreviewButton.current?.focus({ preventScroll: true });
  }, [wideEditor]);
  const previewKey = draft.projectId ? `project:${draft.projectId}` : `blueprint:${draft.blueprint}`;
  const canPreviewWhileEditing = useMemo(() => wideEditor && draft.visual?.intent === "app" &&
    draft.surfaces.includes("main") && ownsLayoutFiles, [wideEditor, draft, ownsLayoutFiles]);
  const offerEditingPreview = !!renderEditingPreview && !switching && canPreviewWhileEditing;
  const editingPreview = offerEditingPreview && editingPreviewKey === previewKey;
  useLayoutEffect(() => {
    if (editingPreviewKey && !editingPreview) setEditingPreviewKey(undefined);
  }, [editingPreviewKey, editingPreview]);
  const projectPending = useRef(false);
  const canCommit = () => ownsLayoutFiles && !projectPending.current;
  const layoutSequence = useRef(0);
  const [layout, setLayout] = useState<{ source: Draft; blocks: VisualBlock[]; snapshot: Draft; sequence: number } | null>(null);
  const [previewSequence, setPreviewSequence] = useState<number | null>(null);
  const previewToggle = useRef<HTMLButtonElement>(null);
  const suggestionRegion = useRef<HTMLDivElement>(null);
  const pending = !switching && draft === layout?.source ? layout : null;
  const showingSuggestion = !!pending && pending.sequence === previewSequence;
  // The dialog's keyboard listener keeps its first close handler for the lifetime of this review.
  const showingSuggestionRef = useRef(false);
  showingSuggestionRef.current = showingSuggestion;
  useLayoutEffect(() => {
    if (showingSuggestion) suggestionRegion.current?.focus({ preventScroll: true });
  }, [showingSuggestion]);
  const showProposedBlocks = () => {
    showingSuggestionRef.current = false;
    setPreviewSequence(null);
    previewToggle.current?.focus({ preventScroll: true });
  };
  const closeLayout = () => { layoutSequence.current += 1; setPreviewSequence(null); setLayout(null); };
  useEffect(() => { if (layout && !pending) closeLayout(); }, [layout, pending]);
  const [pan, setPan] = useState(false);
  // BLD-06: the generated code beside the canvas, and which of its files is shown.
  const [showCode, setShowCode] = useState(false);
  const [codeFile, setCodeFile] = useState(0);
  const drag = useRef<string | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const inlineStartedAt = useRef(new WeakMap<HTMLSpanElement, string>());
  // The browser owns the editable text node while someone types. After a
  // draft change (including Undo), paint the committed text before refocus.
  useLayoutEffect(() => {
    for (const editor of viewport.current?.querySelectorAll<HTMLSpanElement>("[data-inline-block-text]") ?? []) {
      if (editable && editor === editor.ownerDocument.activeElement) continue;
      const text = visual.blocks[Number(editor.dataset.inlineBlockText)]?.text;
      if (text !== undefined && editor.textContent !== text) editor.textContent = text;
    }
  }, [visual.blocks, editable]);
  const panCleanup = useRef<() => void>(() => {});
  useEdgeCue(viewport);
  useEffect(() => () => panCleanup.current(), []);
  // The list is read at once when the project changes. A rename is read once, after App's 400 ms save pause (a read waits for
  // queued saves and includes the renamed entry), instead of once per key.
  const readFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => void store.projects().then((list) => { if (live) setProjects(list); });
    const now = readFor.current === undefined || readFor.current !== (draft.projectId ?? "");
    readFor.current = draft.projectId ?? "";
    if (now) { read(); return () => { live = false; }; }
    const t = setTimeout(read, 450);
    return () => { live = false; clearTimeout(t); };
  }, [draft.projectId, draft.name]);
  const reviewLayout = (makeBlocks: () => VisualBlock[]) => {
    if (projectPending.current) return;
    if (!ownsLayoutFiles) {
      setError("Visual can’t safely update these files. No files were changed.");
      return;
    }
    setError("");
    const blocks = makeBlocks();
    if (blocks.length) {
      const snapshot = applyVisual(draft, { ...visual, blocks });
      setLayout({ source: draft, blocks, snapshot, sequence: ++layoutSequence.current });
    }
  };
  // Generated files can only be replaced on the exact draft the control is editing.
  const commitVisual = (base: Draft, next: VisualProject) => {
    if (!canCommit()) return false;
    set(applyVisual(base, next), draft);
    return true;
  };
  const change = (patch: Partial<VisualProject>) => commitVisual(draft, { ...visual, ...patch });
  const current = visual.blocks.find((b) => b.id === selected);
  const update = (patch: Partial<VisualBlock>) => {
    change({
      blocks: visual.blocks.map((b) =>
        b.id === selected ? { ...b, ...patch } : b,
      ),
    });
  };
  const add = (kind: (typeof BLOCKS)[number]) => {
    if (!canCommit()) return;
    const next = block(kind);
    if (change({ blocks: [...visual.blocks, next] })) select(next.id);
  };
  // Moving a keyed DOM node can drop focus to the body. Restore only the control that requested the move.
  const moveFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = moveFocus.current;
    moveFocus.current = null;
    if (el?.isConnected && document.activeElement === document.body) el.focus();
  }, [visual.blocks]);
  const move = (id: string, to: number, control?: HTMLElement) => {
    const from = visual.blocks.findIndex((b) => b.id === id);
    if (!canCommit() || from < 0 || to < 0 || to >= visual.blocks.length || from === to) return;
    if (control && control === document.activeElement) moveFocus.current = control;
    const next = [...visual.blocks];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    change({ blocks: next });
  };
  const start = (intent: VisualProject["intent"]) => {
    if (!canCommit()) return;
    const next =
      intent === "app"
        ? draft
        : {
            ...draftOf("botpack"),
            name: draft.name,
            id: draft.id,
            projectId: draft.projectId,
          };
    const blocks =
      intent === "bot"
        ? [block("Trigger"), block("AI Step"), block("Handoff")]
        : visual.blocks;
    if (commitVisual(next, { ...visual, intent, blocks })) select(null);
  };
  const switchProject = async (load: () => Promise<Draft>) => {
    if (projectPending.current) return;
    projectPending.current = true;
    setSwitching(true);
    setEditingPreviewKey(undefined);
    onPreview(null);
    closeLayout();
    setError("");
    try {
      await store.save(draft);
      set(await load());
      select(null);
    } catch (e) {
      setError(String(e));
    } finally {
      projectPending.current = false;
      setSwitching(false);
    }
  };
  return (
    <section class="visual-studio" aria-label="Visual studio">
      <div class="studio-projects">
        <Select
          ariaLabel="Project"
          width={220}
          value={draft.projectId ?? `legacy:${draft.blueprint}`}
          options={[
            { value: draft.projectId ?? `legacy:${draft.blueprint}`, label: draft.name },
            ...projects
              .filter((p) => p.id !== (draft.projectId ?? `legacy:${draft.blueprint}`))
              .map((p) => ({ value: p.id, label: p.name })),
          ]}
          disabled={switching}
          onChange={(id) => void switchProject(() => store.project(id))}
        />
        <button type="button" class="btn" disabled={switching} onClick={() => void switchProject(() => store.create("Untitled project"))}>
          New project
        </button>
        <Field
          ariaLabel="Project name"
          width={260}
          value={draft.name}
          disabled={switching}
          onInput={(name) => {
            if (projectPending.current) return;
            const renamed = {
              ...draft,
              name,
              ...(!draft.visual && !draft.projectId
                ? { id: suggestId({ name, publisherId: draft.publisherId }) }
                : {}),
            };
            // Keep generated names in sync without rebuilding any hand-edited files.
            set(draft.visual && ownsLayoutFiles
              ? { ...renamed, files: applyVisual(renamed, draft.visual).files }
              : renamed, draft);
          }}
        />
      </div>
      {!switching && !ownsLayoutFiles && <div class="strip">
        <span>Visual can’t safely update these files. Preview shows the canvas, not your saved code.</span>{" "}
        {onEditCode && <Button kind="ghost" size="sm" onClick={onEditCode}>Edit in Code</Button>}
      </div>}
      <div class="intent-start" aria-label="What do you want to make?">
        {(
          [
            ["app", "Build an App", "Screens, dashboards and widgets"],
            ["skill", "Teach a Skill", "Inputs, instructions and examples"],
            ["bot", "Create a Bot", "Persona, triggers and handoffs"],
          ] as const
        ).map(([intent, title, sub]) => (
          <button type="button"
            key={intent}
            aria-pressed={visual.intent === intent}
            disabled={!editable}
            onClick={() => start(intent)}
          >
            <b>{title}</b>
            <small>{sub}</small>
          </button>
        ))}
      </div>
      <form
        class="studio-helper"
        ref={promptForm}
        onSubmit={(e) => {
          e.preventDefault();
          if (projectPending.current) return;
          if (visual.intent === "app") {
            reviewLayout(() => layoutFromDescription(prompt));
            return;
          }
          const title = prompt.trim().slice(0, 40);
          if (!canCommit() || !title) return;
          const next = {
            ...draft,
            name: title,
            id: draft.projectId
              ? draft.id
              : suggestId({ name: title, publisherId: draft.publisherId }),
            description: prompt.slice(0, 300),
          };
          // A bot's first node can be an authored predicate, not a title placeholder.
          commitVisual(next, visual.intent === "bot" ? visual : {
            ...visual,
            instructions: prompt,
            blocks: visual.blocks.map((b, i) => i === 0 ? { ...b, text: title } : b),
          });
        }}
      >
        <div>
          <Field
            label="Describe it in plain English"
            width="100%"
            value={prompt}
            onInput={(text) => { closeLayout(); setPrompt(text); }}
            hint={promptHint || undefined}
            placeholder="A weekly team dashboard with goals and a check-in button"
          />
          <button class="btn" type="submit" disabled={!editable || !prompt.trim()}>
            {visual.intent === "app" ? "Suggest layout"
              : visual.intent === "bot" ? "Set bot name and description" : "Use this idea"}
          </button>
        </div>
      </form>
      {pending && <Dialog title="Review suggested layout" sub="Local template, not AI. None of these blocks has a connected action."
        width={showingSuggestion ? 970 : 560}
        onClose={() => { if (showingSuggestionRef.current) showProposedBlocks(); else closeLayout(); }} footer={<>
          <Button onClick={closeLayout}>Back to editing</Button>
          {renderSuggestionPreview && pending.snapshot.visual?.intent === "app" && (
            <button type="button" class="btn" aria-expanded={showingSuggestion} ref={previewToggle} onClick={() => {
              if (projectPending.current || pending.sequence !== layoutSequence.current) return;
              if (showingSuggestion) showProposedBlocks();
              else setPreviewSequence(pending.sequence);
            }}>
              {showingSuggestion ? "Back to proposed blocks" : "Preview suggestion"}
            </button>
          )}
          <Button kind="danger" onClick={() => {
            if (!canCommit() || pending.sequence !== layoutSequence.current) return;
            closeLayout();
            set(pending.snapshot, pending.source);
            select(null);
          }}>Replace layout</Button>
        </>}>
        <p>Applying this replaces your current blocks and their connections, and rebuilds the draft’s generated view, worker, skill and bot files. You can undo it in one step.</p>
        <div class={showingSuggestion ? "proposal-review with-preview" : "proposal-review"}>
          <div class="proposal-outline">
            <h3 aria-hidden="true">Proposed blocks</h3>
            <ol class="stack" aria-label="Proposed blocks">
              {pending.blocks.map(b => <li key={b.id} style={{ overflowWrap: "anywhere" }}><b>{b.kind}:</b> {b.text}</li>)}
            </ol>
          </div>
          {showingSuggestion && (
            <div class="proposal-stage" ref={suggestionRegion} tabIndex={-1} role="region" aria-label="Suggested layout preview">
              <p class="muted">Not applied. This preview uses sample data only.</p>
              {renderSuggestionPreview?.(pending.snapshot, () => {
                if (!projectPending.current && pending.sequence === layoutSequence.current && showingSuggestionRef.current) showProposedBlocks();
              })}
            </div>
          )}
        </div>
      </Dialog>}
      {error && <p role="alert">{error}</p>}
      <div class={`studio-panes${editingPreview ? " with-left-preview" : ""}`}>
        <aside class="studio-left" aria-label={editingPreview ? "Preview rail" : "Layers and blocks"}>
          {offerEditingPreview && <div class="studio-left-mode" ref={editingPreviewSwitch}>
            <Segmented
              label="Left rail"
              value={editingPreview ? "preview" : "blocks"}
              items={[{ value: "blocks", label: "Blocks" }, { value: "preview", label: "Live view" }]}
              onChange={mode => {
                if (!projectPending.current) setEditingPreviewKey(mode === "preview" ? previewKey : undefined);
              }}
            />
          </div>}
          {editingPreview ? (!pending && <section class="studio-edit-preview" aria-label="Editing preview" ref={editingPreviewRegion}>
            <p class="muted">Simulated preview of the current draft. Connected actions do not run.</p>
            <Button kind="ghost" size="sm" onClick={event => {
              const opener = event.currentTarget;
              if (!canCommit() || !(opener instanceof HTMLButtonElement) || !editingPreviewRegion.current?.contains(opener)) return;
              const canvas = viewport.current;
              const index = current ? visual.blocks.indexOf(current) : -1;
              const inline = index < 0 ? undefined : canvas?.querySelector<HTMLElement>(`[data-inline-block-text="${index}"]`);
              (inline ?? canvas)?.focus();
            }}>{current ? "Edit selected block" : "Go to canvas"}</Button>
            {renderEditingPreview?.(draft)}
          </section>) : <>
            <h3>Templates</h3>
            {["Team dashboard", "Personal tracker", "Welcome screen"].map(
              (title, i) => (
                <button type="button"
                  class="studio-layer"
                  disabled={!editable}
                  onClick={() => reviewLayout(() => {
                    const blocks = [
                      block("Hero"),
                      block(i === 0 ? "Metric" : i === 1 ? "List" : "Card"),
                      block("Button"),
                    ];
                    blocks[0]!.text = title;
                    return blocks;
                  })}
                >
                  <Icon name="grid" size={14} />
                  {title}
                </button>
              ),
            )}
            <h3>Blocks</h3>
            <div class="block-grid">
              {BLOCKS.map((kind) => (
                <button type="button"
                  draggable={editable}
                  disabled={!editable}
                  onDragStart={(e) => {
                    if (!canCommit()) return;
                    e.dataTransfer?.setData("text/mini-block", kind);
                    drag.current = null;
                  }}
                  onClick={() => add(kind)}
                >
                  {kind}
                </button>
              ))}
            </div>
            <h3>Project layers</h3>
            <ol class="layer-tree">
              {visual.blocks.map((b, i) => (
                <li key={b.id}>
                  <button type="button"
                    draggable={editable}
                    aria-pressed={selected === b.id}
                    onDragStart={() => {
                      if (canCommit()) drag.current = b.id;
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (drag.current) move(drag.current, i);
                      drag.current = null;
                    }}
                    onClick={() => select(b.id)}
                  >
                    {i + 1}. {b.kind} · {b.text.slice(0, 24)}
                  </button>
                </li>
              ))}
            </ol>
          </>}
        </aside>
        <div class="studio-center">
          <Toolbar roving={false} class="canvas-toolbar">
            <b>
              {visual.intent === "bot"
                ? "Flow canvas"
                : visual.intent === "skill"
                  ? "Skill steps"
                  : draft.surfaces.includes("widget")
                    ? "Widget canvas"
                    : "App screen"}
            </b>
            <span class="grow" />
            <ToolbarButton kind="plain" onClick={() => setPan(!pan)} pressed={pan}>
              Pan
            </ToolbarButton>
            <ToolbarButton kind="plain" onClick={() => setShowCode(!showCode)} pressed={showCode}>
              Code
            </ToolbarButton>
            <ToolbarButton
              kind="plain"
              label="Zoom out"
              onClick={() => setZoom(Math.max(25, zoom - 10))}
            >
              −
            </ToolbarButton>
            <ToolbarButton kind="plain" onClick={() => setZoom(100)}>
              {zoom}%
            </ToolbarButton>
            <ToolbarButton
              kind="plain"
              label="Zoom in"
              onClick={() => setZoom(Math.min(200, zoom + 10))}
            >
              +
            </ToolbarButton>
            {!editingPreview && (
              <ToolbarButton
                kind="primary"
                buttonRef={regularPreviewButton}
                disabled={switching}
                onClick={() => {
                  if (!projectPending.current) onPreview(applyVisual(draft, visual), current?.id);
                }}
              >
                Live interactive preview
              </ToolbarButton>
            )}
          </Toolbar>
          {/* biome-ignore lint/a11y/useSemanticElements: a test pins the region role on this div; the label names it */}
          <div
            class={`canvas-viewport${pan ? " panning" : ""}`}
            ref={viewport}
            role="region"
            aria-label="Canvas, scrolls sideways"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard-scrollable region must be focusable so the canvas can be scrolled sideways without a pointer
            tabIndex={0}
            onPointerDown={(e) => {
              if (!pan || !viewport.current) return;
              panCleanup.current();
              const el = viewport.current;
              const x = e.clientX,
                y = e.clientY,
                left = el.scrollLeft,
                top = el.scrollTop;
              el.setPointerCapture(e.pointerId);
              const move = (event: PointerEvent) => {
                el.scrollLeft = left - (event.clientX - x);
                el.scrollTop = top - (event.clientY - y);
              };
              el.addEventListener("pointermove", move);
              const finish = () => {
                el.removeEventListener("pointermove", move);
                el.removeEventListener("pointerup", finish);
                el.removeEventListener("pointercancel", finish);
                el.removeEventListener("lostpointercapture", finish);
              };
              panCleanup.current = finish;
              el.addEventListener("pointerup", finish);
              el.addEventListener("pointercancel", finish);
              el.addEventListener("lostpointercapture", finish);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const kind = e.dataTransfer?.getData("text/mini-block");
              const found = BLOCKS.find((b) => b === kind);
              if (found) add(found);
            }}
          >
            {visual.intent === "skill" ? (
              <div class="skill-steps">
                {(
                  [
                    ["inputs", "Inputs", "What will the skill need?"],
                    [
                      "instructions",
                      "Instructions",
                      "What should it do, step by step?",
                    ],
                    [
                      "examples",
                      "Examples",
                      "Show a useful input and expected answer.",
                    ],
                  ] as const
                ).map(([key, title, hint], i) => (
                  <label>
                    <span>
                      {i + 1} / {title}
                    </span>
                    <textarea
                      aria-label={title}
                      placeholder={hint}
                      value={visual[key]}
                      readOnly={!editable}
                      onInput={(e) => change({ [key]: e.currentTarget.value })}
                    />
                  </label>
                ))}
              </div>
            ) : (
              <div
                class={`artboard${visual.intent === "bot" ? " flow-canvas" : ""}`}
                style={{
                  transform: `scale(${zoom / 100})`,
                  transformOrigin: "top left",
                }}
                aria-label="Artboard"
              >
                {visual.intent === "bot" && (
                  <svg
                    class="flow-wires"
                    width="100%"
                    height={visual.blocks.length * 128}
                    aria-label="Flow connections"
                  >
                    {visual.blocks.slice(1).map((b, i) => (
                      <path
                        key={b.id}
                        d={`M 220 ${i * 128 + 92} C 220 ${i * 128 + 120},220 ${i * 128 + 120},220 ${i * 128 + 140}`}
                        fill="none"
                        stroke="#8b80ef"
                        stroke-width="3"
                      />
                    ))}
                  </svg>
                )}
                {visual.blocks.map((b, i) => (
                  <div
                    key={b.id}
                    tabIndex={0}
                    role="group"
                    aria-label={`${b.kind}: ${b.text}`}
                    class={`canvas-block kind-${b.kind.toLowerCase().replace(/ /g, "-")}${selected === b.id ? " selected" : ""}`}
                    style={{
                      padding: b.padding,
                      textAlign: b.align,
                      borderColor: selected === b.id ? b.color : undefined,
                    }}
                    draggable={!pan && editable}
                    onDragStart={() => {
                      if (canCommit()) drag.current = b.id;
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      if (drag.current) move(drag.current, i);
                      drag.current = null;
                    }}
                    onClick={() => select(b.id)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
                      if (e.key === "Enter") select(b.id);
                      if (editable && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                        e.preventDefault();
                        move(b.id, i + (e.key === "ArrowUp" ? -1 : 1), e.currentTarget);
                      }
                    }}
                  >
                    {visual.intent === "bot" && <small>{b.kind}</small>}
                    <span
                      data-inline-block-text={i}
                      contentEditable={editable}
                      role={editable ? "textbox" : undefined}
                      aria-label={editable ? `Edit ${b.kind} text` : undefined}
                      onFocus={(e) => { inlineStartedAt.current.set(e.currentTarget, b.text); }}
                      onBlur={(e) => {
                        const editor = e.currentTarget;
                        const startedAt = inlineStartedAt.current.get(editor);
                        inlineStartedAt.current.delete(editor);
                        if (!editable) return;
                        const text = editor.textContent ?? "";
                        if (text === b.text) return;
                        if ((startedAt !== undefined && startedAt !== b.text) || !change({
                          blocks: visual.blocks.map((item) => item.id === b.id ? { ...item, text } : item),
                        })) editor.textContent = b.text;
                      }}
                    />
                    {b.kind === "Chart" && (
                      <div class="mini-chart">
                        {[40, 70, 55, 90].map((h) => (
                          <i style={{ height: h, background: b.color }} />
                        ))}
                      </div>
                    )}
                    {editable && selected === b.id && (
                      <div class="selection-tools">
                        <button type="button"
                          aria-label="Move block up"
                          onClick={(e) => {
                            e.stopPropagation();
                            move(b.id, i - 1, e.currentTarget);
                          }}
                        >
                          ↑
                        </button>
                        <button type="button"
                          aria-label="Move block down"
                          onClick={(e) => {
                            e.stopPropagation();
                            move(b.id, i + 1, e.currentTarget);
                          }}
                        >
                          ↓
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          {showCode && (
            <GeneratedCode
              draft={draft}
              visual={visual}
              index={codeFile}
              onIndex={setCodeFile}
              onEdit={onEditCode && (() => {
                if (projectPending.current) return;
                if (!draft.visual) commitVisual(draft, visual);
                onEditCode();
              })}
            />
          )}
        </div>
        <Inspector
          draft={draft}
          visual={visual}
          current={switching ? undefined : current}
          actions={actions}
          editable={editable}
          update={update}
          change={change}
          onRemove={() => {
            if (change({ blocks: visual.blocks.filter((b) => b.id !== selected) })) select(null);
          }}
        />
      </div>
    </section>
  );
}

/** BLD-06: the code the canvas generates, read only and following every change on the canvas. */
function GeneratedCode({
  draft,
  visual,
  index,
  onIndex,
  onEdit,
}: {
  draft: Draft;
  visual: VisualProject;
  index: number;
  onIndex(i: number): void;
  onEdit?(): void;
}) {
  const files = useMemo(() => generatedFiles(draft, visual), [draft, visual]);
  const at = Math.min(index, files.length - 1);
  const file = files[at] ?? { name: "", text: "" };
  return (
    <section class="studio-code" aria-label="Generated code">
      <div class="studio-code-bar">
        {files.length > 1 ? (
          <Segmented
            label="File"
            value={String(at)}
            onChange={(v) => onIndex(Number(v))}
            items={files.map((f, i) => ({ value: String(i), label: f.name }))}
          />
        ) : (
          <b class="mono">{file.name}</b>
        )}
        <span class="grow" />
        <CopyButton text={() => file.text} label={`Copy ${file.name}`} />
        {onEdit && <button type="button" class="btn sm" onClick={onEdit}>Edit as code</button>}
      </div>
      <textarea
        class="code mono ro"
        readOnly
        wrap="off"
        spellcheck={false}
        aria-label={`${file.name}, generated, read only`}
        value={file.text}
      />
      <p class="muted small">
        These files show what Builder generates from the canvas. When your saved source differs, Visual won’t overwrite it.
      </p>
    </section>
  );
}
