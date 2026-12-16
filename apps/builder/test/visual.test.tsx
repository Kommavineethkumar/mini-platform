// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { draftOf } from "../src/core/blueprints";
import { History, Store } from "../src/core/persist";
import { applyVisual, block, visualOf } from "../src/core/visual";
import { installedHost, installedRuntime } from "../src/core/installedRuntime";
import type { visualRuntime } from "../src/core/visualRuntime";
import { installPackage } from "../src/core/package";
import { draftToManifest } from "../src/core/generate";
import { usedCapabilities } from "../src/core/capabilities";
import { validateDraft } from "../src/core/validate";

it("keeps two named projects using the same template through reload", async () => {
  const memory = new Map<string, unknown>();
  const kv = {
    get: async (key: string) => memory.get(key),
    set: async (key: string, value: unknown) => {
      memory.set(key, structuredClone(value));
    },
  };
  const store = new Store(kv);
  const a = await store.create("Sales dashboard", "live"),
    b = await store.create("Team dashboard", "live");
  await Promise.all([
    store.save({ ...a, description: "Sales" }),
    store.save({ ...b, description: "Team" }),
  ]);
  const reload = new Store(kv);
  expect((await reload.projects()).map((p) => p.name)).toEqual([
    "Sales dashboard",
    "Team dashboard",
  ]);
  expect((await reload.project(a.projectId!)).description).toBe("Sales");
  expect((await reload.project(b.projectId!)).description).toBe("Team");
  expect(a.id).not.toBe(b.id);
});
it("undo and redo preserve the document and discard abandoned redo edits", () => {
  const history = new History("start");
  history.push("one");
  history.push("two");
  expect(history.undo()).toBe("one");
  expect(history.redo()).toBe("two");
  history.undo();
  history.push("other");
  expect(history.canRedo).toBe(false);
});
it("runs generated visual code and its connected action without a build step", async () => {
  const initial = draftOf("live");
  const draft = applyVisual(initial, {
    ...visualOf(initial),
    blocks: [
      {
        ...block("Button"),
        text: "Check notes",
        action: "notes.list.v1",
        input: { limit: 5 },
      },
    ],
  });
  const root = document.createElement("div");
  root.id = "app";
  document.body.append(root);
  const call = vi.fn(async () => ({ items: 2 }));
  const source = draft.files.view.replace(/^import[^;]*;\s*/gm, "");
  await act(async () => {
    new Function("mini", "h", "render", "useState", source)(
      { call },
      h,
      render,
      useState,
    );
  });
  await act(async () => {
    root.querySelector("button")!.click();
  });
  expect(call).toHaveBeenCalledWith("notes.list.v1", { limit: 5 });
  expect(root.querySelector("output")!.textContent).toContain('"items":2');
  const bytes = installPackage(draft);
  expect(new DataView(bytes.buffer).getUint32(0, true)).toBe(0x04034b50);
  expect(new TextDecoder().decode(bytes)).toContain("ui/index.html");
  render(null, root);
  root.remove();
});
it("a visual project with no connected action neither calls ctx.invoke nor needs actions.invoke", () => {
  const initial = draftOf("live");
  const d = applyVisual(initial, { ...visualOf(initial), blocks: [block("Metric")] });
  expect(d.files.worker).not.toContain("ctx.invoke");
  expect(usedCapabilities(d.files.worker ?? "")).not.toContain("actions.invoke");
  expect(validateDraft(d).filter((i) => i.severity === "error")).toEqual([]);
});

it("generates a widget backed by the selected data block and a valid skill-only manifest", () => {
  const initial = draftOf("live");
  const widget = applyVisual(
    { ...initial, surfaces: ["widget"] },
    {
      ...visualOf(initial),
      blocks: [{ ...block("Metric"), action: "notes.count.v1" }],
    },
  );
  expect(widget.files.worker).toContain('ctx.invoke("notes.count.v1"');
  expect(draftToManifest(widget).widgets).toMatchObject([
    { action: "studio.widget.v1" },
  ]);
  const skill = applyVisual(draftOf("botpack"), {
    ...visualOf(initial),
    intent: "skill",
    inputs: "A URL",
    instructions: "Summarize it",
    examples: "Example",
  });
  expect(draftToManifest(skill).skills).toBe("skills/");
  expect(skill.files.skill).toContain("# Inputs\nA URL");
});

it("the installable runtime accepts the parent handshake and calls the real invoke route", async () => {
  const clients: Parameters<typeof visualRuntime>[1][]=[];
  const fetch=vi.fn(async()=>new Response(JSON.stringify({status:"ok",output:{count:3}})));
  vi.stubGlobal("fetch",fetch);
  try {
    installedRuntime([],(_blocks,mini)=>{clients.push(mini);},{h,render},{useState});
    window.dispatchEvent(new MessageEvent("message",{source:window.parent,data:{mini:1,type:"init",hostUrl:"http://127.0.0.1:7420",token:"app-token",context:{workspace:"local:one"},theme:"dark"}}));
    expect(await clients[0]!.call("notes.count.v1",{})).toEqual({count:3});
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:7420/api/v1/actions/invoke",expect.objectContaining({headers:{Authorization:"Bearer app-token","Content-Type":"application/json"}}));
  } finally {vi.unstubAllGlobals();document.documentElement.classList.remove("dark");}
});

it("the installable runtime follows the shell's text size, density, transparency, motion and accent", () => {
  const root = document.documentElement;
  const send = (data: object) => window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { mini: 1, ...data } }));
  try {
    installedRuntime([], () => {}, { h, render }, { useState });
    send({ type: "init", hostUrl: "http://127.0.0.1:7420", token: "app-token", textScale: 1.3, density: "compact", transparency: "reduced", motion: "reduced", off: true, accent: "#ff0000", packTokens: { ground: "#101010" } });
    expect(root.hasAttribute("data-motion-off")).toBe(true);
    expect(root.style.getPropertyValue("--text-scale")).toBe("1.3");
    expect(root.getAttribute("data-density")).toBe("compact");
    expect(root.getAttribute("data-transparency")).toBe("reduced");
    expect(root.getAttribute("data-motion")).toBe("reduced");
    expect(root.style.getPropertyValue("--accent")).toBe("#ff0000");
    expect(root.style.getPropertyValue("--ground")).toBe("#101010");
    send({ type: "appearance", textScale: null, density: null, transparency: null });
    send({ type: "motion", motion: "system" });
    send({ type: "accent", accent: null });
    send({ type: "pack", tokens: null });
    expect(root.style.getPropertyValue("--text-scale")).toBe("");
    expect(root.hasAttribute("data-density")).toBe(false);
    expect(root.hasAttribute("data-transparency")).toBe(false);
    expect(root.hasAttribute("data-motion")).toBe(false);
    expect(root.hasAttribute("data-motion-off")).toBe(false);
    expect(root.style.getPropertyValue("--accent")).toBe("");
    expect(root.style.getPropertyValue("--ground")).toBe("");
  } finally {
    for (const p of ["--text-scale", "--accent", "--sys-accent", "--focus-ring", "--ground"]) root.style.removeProperty(p);
    for (const a of ["data-density", "data-transparency", "data-motion", "data-motion-off"]) root.removeAttribute(a);
  }
});

it("the installable runtime still asks the shell for a bundled init", () => {
  expect(installedHost.toString()).toMatch(/bundle:\s*1/);
});
