// What can be done with a file or folder from the launcher beside opening it and copying its path (hitActions.ts has those):
// a terminal in its folder, something new beside it, another name, and Trash. Each is one of Files' own actions, run on the
// person's press, with the way back Files gives. Pure.
import { FILE_CREATE, FOLDER_CREATE, TERMINAL, newPath } from "./make";
import type { HitContext, HitDo, HitVerb } from "./hitActions";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const RENAME = "files.rename.v1", TRASH = "files.trash.v1", RESTORE = "files.trash.restore.v1";
type Can = HitContext & { has: (id: string) => boolean };

const leafOf = (path: string): string => path.split("/").at(-1) ?? path;
const parentOf = (path: string): string => path.split("/").slice(0, -1).join("/");
const quoted = (name: string): string => { const c = [...name]; return `“${c.length > 60 ? `${c.slice(0, 59).join("")}…` : name}”`; };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Something new in `folder`, named first. A name with folders in it makes those too. */
const makeForm = (make: "file" | "folder", folder: string): HitDo => ({
  do: "form", label: make === "file" ? "Name, such as todo.md" : "Name, such as plans", submit: make === "file" ? "Make the file" : "Make the folder",
  next: (text) => { const at = newPath(text); return "problem" in at ? at.problem : { do: "make", pick: { make, name: folder ? `${folder}/${at.path}` : at.path } }; },
});

const terminal = (folder: string, c: Can): HitVerb[] => (c.installed(TERMINAL) ? [{
  id: "terminal", title: "Open in Terminal here", icon: "term",
  does: { do: "open", appId: TERMINAL, params: { intent: "open.terminal", data: { cwd: `${WORKSPACE}/${folder}` } } },
}] : []);

const makers = (folder: string, c: Can): HitVerb[] => [
  ...(c.has(FILE_CREATE) ? [{ id: "new-file", title: "New file here…", icon: "file", does: makeForm("file", folder) }] : []),
  ...(c.has(FOLDER_CREATE) ? [{ id: "new-folder", title: "New folder here…", icon: "folder", does: makeForm("folder", folder) }] : []),
];

const rename = (path: string, c: Can): HitVerb[] => {
  const old = leafOf(path), folder = parentOf(path);
  return c.has(RENAME) ? [{
    id: "rename", title: "Rename…", icon: "edit",
    does: {
      do: "form", label: "New name", submit: "Rename it", value: old,
      next: (text) => {
        const name = text.trim();
        if (name === old) return "That is its name already.";
        if (/[\\/]/.test(name)) return "A name cannot have a slash in it.";
        const at = newPath(name);
        if ("problem" in at) return at.problem;
        return { do: "run", action: RENAME, input: { path, name }, question: `Rename ${quoted(old)} to ${quoted(name)}?`, said: `Renamed ${quoted(old)} to ${quoted(name)}.`, back: { input: { path: folder ? `${folder}/${name}` : name, name: old }, said: `Renamed it back to ${quoted(old)}.` } };
      },
    },
  }] : [];
};

const trash = (path: string, c: Can): HitVerb[] => {
  const name = quoted(leafOf(path));
  return c.has(TRASH) ? [{
    id: "trash", title: "Move to Trash", icon: "trash", danger: true,
    does: {
      do: "run", action: TRASH, input: { path }, question: `Move ${name} to Trash?`, said: `Moved ${name} to Trash.`,
      backFrom: (out) => { const id = obj(obj(out).item).id; return typeof id === "string" ? { action: RESTORE, input: { id }, said: `Put ${name} back.` } : null; },
    },
  }] : [];
};

/** A file. What is new goes beside it; the two ways to make something share a row, so the menu stays short. */
export function fileVerbs(path: string, c: Can): HitVerb[] {
  const folder = parentOf(path), from = makers(folder, c);
  return [
    ...terminal(folder, c),
    ...(from.length ? [{ id: "new-here", title: "Make something new here…", icon: "plus", does: { do: "pick" as const, title: folder ? `New in ${folder}` : "New in this workspace", find: "Find what to make", from } }] : []),
    ...rename(path, c),
    ...trash(path, c),
  ];
}

export const folderVerbs = (path: string, c: Can): HitVerb[] => [...terminal(path, c), ...makers(path, c), ...rename(path, c), ...trash(path, c)];
