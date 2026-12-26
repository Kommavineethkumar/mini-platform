// A file's path on one line. When it is too long, the folders give way first and the file's own name stays readable: two
// rows in one folder are told apart by their ends, and a plain ellipsis cuts exactly that. The text is the path unchanged.

export function PathName({ path, class: cls }: { path: string; class?: string }) {
  const at = path.lastIndexOf("/");
  return (
    <span class={`ag-path${cls ? ` ${cls}` : ""}`}>
      {at > 0 && <span class="ag-path-dir" data-cuts={at > 2 ? "" : undefined}>{path.slice(0, at)}</span>}
      <span class="ag-path-name">{at > 0 ? path.slice(at) : path}</span>
    </span>
  );
}
