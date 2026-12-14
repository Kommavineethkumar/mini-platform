// Path-name helper shared by session titles and dropped files; hosts report both `/` and `\` paths.

/** The last name in a path, split on `/` and `\`, ignoring trailing separators (`C:\` gives `C:`). Empty for a root or "". */
export const fileName = (p: string) => p.replace(/[\\/]+$/, "").split(/[\\/]+/).pop() ?? "";
