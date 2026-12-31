import { useEffect, useRef, useState } from "preact/hooks";
import { readTyped, type TypedBook, withTyped } from "../core/typedWords";

/** Where they are kept. Absent outside Mini, where they last as long as Builder is open. */
export interface TypedStore { get(): Promise<unknown>; set(book: TypedBook): Promise<void> }
export interface TypedWords {
  of: (key: string) => string | undefined;
  /** What a place held before Mini closed, until something is put there: for the box that is on screen already as the words are read. */
  before: (key: string) => string | undefined;
  put: (key: string, text: string) => void;
}

/** How long typing rests before the words are written. */
export const KEEP_AFTER_MS = 600;
/** When the storage refused them, how long until they are written again. */
export const KEEP_AGAIN_MS = 5000;

/**
 * The words typed and not sent, by place (core/typedWords.ts). Only the places changed here are written, on what is kept then, so two
 * Builder windows do not undo each other's. When it does not work, the words last as long as Builder is open, as they always did.
 */
export function useTypedWords(store: TypedStore | undefined): TypedWords {
  const book = useRef<TypedBook>({}), changes = useRef(new Map<string, string>()), read = useRef(!store);
  const before = useRef<TypedBook>({});
  const line = useRef<Promise<void>>(Promise.resolve()), timer = useRef<ReturnType<typeof setTimeout>>(), here = useRef(false);
  const [, setRead] = useState(false);
  const write = useRef(() => {});
  write.current = () => {
    clearTimeout(timer.current); timer.current = undefined;
    if (!store || !read.current || changes.current.size === 0) return;
    const now = changes.current;
    changes.current = new Map();
    line.current = line.current.then(async () => { await store.set(withTyped(readTyped(await store.get(), Date.now()), now, Date.now())); }).catch(() => {
      // Not kept this time: once more in a while, with what is typed until then, or when Builder is hidden.
      for (const [key, text] of now) if (!changes.current.has(key)) changes.current.set(key, text);
      if (here.current) timer.current ??= setTimeout(() => write.current(), KEEP_AGAIN_MS);
    });
  };
  useEffect(() => {
    if (!store) return;
    let live = true;
    here.current = true;
    // Words typed before this is read are newer.
    const done = (kept: TypedBook) => { if (!live) return; before.current = Object.fromEntries(Object.entries(kept).filter(([key]) => !changes.current.has(key))); book.current = withTyped(kept, changes.current, Date.now()); read.current = true; setRead(true); write.current(); };
    store.get().then((raw) => done(readTyped(raw, Date.now())), () => { /* unreadable: nothing is written over it */ });
    const flush = () => write.current(), hidden = () => { if (document.visibilityState === "hidden") flush(); };
    addEventListener("pagehide", flush); document.addEventListener("visibilitychange", hidden);
    return () => { live = false; here.current = false; removeEventListener("pagehide", flush); document.removeEventListener("visibilitychange", hidden); flush(); };
  }, [store]);
  const words = useRef<TypedWords>({
    of: (key) => book.current[key]?.text,
    before: (key) => before.current[key]?.text,
    put: (key, text) => {
      delete before.current[key];
      // A box that opens empty before the words are read says nothing of them.
      if ((book.current[key]?.text ?? "") === text.trim() || (book.current[key]?.text ?? "") === text) return;
      book.current = withTyped(book.current, new Map([[key, text]]), Date.now());
      changes.current.set(key, text);
      clearTimeout(timer.current);
      // Sent or cleared words go at once, so they cannot come back.
      if (text.trim()) timer.current = setTimeout(() => write.current(), KEEP_AFTER_MS); else write.current();
    },
  });
  return words.current;
}
