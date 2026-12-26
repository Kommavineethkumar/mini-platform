// @vitest-environment happy-dom
// What makes room above the text and the list (ui/motion.ts): opened by a press it comes in and what is under it follows; while someone
// types nothing moves.
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useMakesRoom } from "@mini/kit";
import { useBrought, useModeSettle, useSinceAsked, useSwapped } from "../src/ui/motion";
import type { Mode } from "../src/ui/types";

const name = (node: HTMLElement) => node.className;
let el: HTMLDivElement;
let played: string[] = [];
const animate = HTMLElement.prototype.animate, rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  el = document.body.appendChild(document.createElement("div"));
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(name(this)); return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation; };
  // Everything stands 20 px under what comes before it in the document, as rows do.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const y = [...el.querySelectorAll("*")].indexOf(this) * 20;
    return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20 } as DOMRect;
  };
});
afterEach(() => { act(() => render(null, el)); el.remove(); HTMLElement.prototype.animate = animate; HTMLElement.prototype.getBoundingClientRect = rect; });
const press = () => document.body.click();
const typeKey = () => { const box = document.createElement("textarea"); el.after(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); box.remove(); };

describe("what opens above the text", () => {
  function Note({ holds }: { holds: string }) {
    const room = useRef<HTMLDivElement>(null);
    useMakesRoom(room, holds);
    return <><div class="bar" /><div ref={room} class="room">{holds && <div class="history">{holds === "versions" && <i />}</div>}</div><div class="panes" /></>;
  }
  const draw = (holds: string) => act(() => render(<Note holds={holds} />, el));
  it("comes in and pushes, again when it grows, and only lets go when it closes", () => {
    draw("");
    press();
    draw("loading");
    expect(played).toEqual(["panes", "history"]);
    draw("versions");
    expect(played).toEqual(["panes", "history", "panes", "history"]);
    played = [];
    draw("");
    expect(played).toEqual(["panes"]);
  });
  it("is simply there when nobody pressed, or while they type", () => {
    typeKey();
    draw("");
    draw("versions");
    expect(played).toEqual([]);
  });
});

describe("Write, Split and Preview", () => {
  function Panes({ mode }: { mode: Mode }) {
    const text = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null);
    useModeSettle(mode, text, page);
    return <>{mode !== "preview" && <div ref={text} class="text" />}{mode !== "write" && <div ref={page} class="page" />}</>;
  }
  it("moves only what was not on screen", () => {
    const seen: string[][] = [];
    act(() => render(<Panes mode="write" />, el));
    press();
    for (const mode of ["split", "preview", "split", "write"] as const) { played = []; act(() => render(<Panes mode={mode} />, el)); seen.push(played); }
    expect(seen).toEqual([["page"], [], ["text"], []]);
  });
});

describe("another tag, or the other view of a page", () => {
  function Page({ view }: { view: string }) {
    const root = useRef<HTMLDivElement>(null);
    useSwapped(root, view, ":scope > .links-scroll", ":not(.links-tidy)");
    return <div ref={root}><div class="bar" /><div key={view} class={`links-scroll${view === "tidy" ? " links-tidy" : ""}`} /></div>;
  }
  it("comes in after a press, and never as the page opens", () => {
    press();
    act(() => render(<Page view="around" />, el));
    expect(played).toEqual([]);
    act(() => render(<Page view="tidy" />, el));
    expect(played).toEqual(["links-scroll links-tidy"]);
    act(() => render(<Page view="around" />, el));
    expect(played).toEqual(["links-scroll links-tidy", "links-scroll"]);
  });
});

describe("what a read brings, and what a press changes", () => {
  const seen: string[] = [];
  function Pairs({ state, asked }: { state: string; asked: boolean }) { seen.push(useSinceAsked(state, asked)); return null; }
  it("counts only from the press on", () => {
    for (const [state, asked] of [["", false], ["pairs", false], ["pairs", true], ["kept", true], ["pairs", true]] as const) act(() => render(<Pairs state={state} asked={asked} />, el));
    expect(seen).toEqual(["", "", "", "kept", ""]);
  });
});

describe("what a press brings beside the text", () => {
  function Bar({ there, visit }: { there: boolean; visit: number }) {
    const page = useRef<HTMLDivElement>(null);
    useBrought(page, ".ticked", there, visit);
    return <div ref={page}>{there && <span class="ticked">1 ticked</span>}</div>;
  }
  const draw = (there: boolean, visit = 1) => act(() => render(<Bar there={there} visit={visit} />, el));
  it("fades in after a tick, and not with another note, on its way out or while someone types", () => {
    draw(false);
    press();
    draw(true);
    expect(played).toEqual(["ticked"]);
    draw(false);
    draw(true, 2);
    expect(played).toEqual(["ticked"]);
    draw(false, 2);
    typeKey();
    draw(true, 2);
    expect(played).toEqual(["ticked"]);
  });
});
