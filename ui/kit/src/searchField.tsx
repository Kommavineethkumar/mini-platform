// The search box over a list, the same in every app: "/" goes to it (a small key at its end says so while it is empty), and Escape
// empties it before it closes what it is in.
import { useEffect, useRef } from "preact/hooks";
import { Field } from "./components";

const NOT_TYPED = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);
function takesTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t instanceof HTMLInputElement) return !NOT_TYPED.has(t.type);
  return t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT";
}

/** Out of reach: in a part that is not shown, or behind a dialog or a menu that has the keys. */
function covered(input: HTMLElement, from: EventTarget | null): boolean {
  if (input.closest("[hidden], [inert]")) return true;
  const modals = [...document.querySelectorAll('[aria-modal="true"]')], top = modals[modals.length - 1];
  if (top && !top.contains(input)) return true;
  const menu = from instanceof Element ? from.closest('[role="menu"], [role="listbox"]') : null;
  return !!menu && !menu.contains(input);
}

export function SearchField({ label, placeholder = label, value, onInput, onEnter, width }: { label: string; placeholder?: string; value: string; onInput: (v: string) => void; onEnter?: () => void; width?: string }) {
  const box = useRef<HTMLDivElement>(null), latest = useRef({ value, onInput });
  latest.current = { value, onInput };
  useEffect(() => {
    const input = box.current?.querySelector("input");
    if (!input) return;
    input.setAttribute("aria-keyshortcuts", "/");
    const slash = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || takesTyping(e.target) || covered(input, e.target)) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    // Heard on the window, because an open dialog takes the key on the document before the box gets it.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || e.target !== input || !latest.current.value) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      latest.current.onInput("");
    };
    document.addEventListener("keydown", slash);
    window.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("keydown", slash); window.removeEventListener("keydown", escape, true); };
  }, []);
  return <div ref={box} class="mini-search" style={{ width, maxWidth: "100%" }}><Field type="search" icon="search" ariaLabel={label} placeholder={placeholder} value={value} onInput={onInput} onEnter={onEnter}
    trailing={value ? undefined : <kbd class="kbd" aria-hidden="true" title="Press / to search">/</kbd>} /></div>;
}
