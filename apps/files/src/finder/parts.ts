// Folders that hold the parts of programs, thousands at a time, and nothing a person put there.
const PARTS = new Set(["node_modules", "bower_components", "__pycache__", "site-packages"]);
/** These are such folders only beside the file of the tool that makes them; else they are a person's own. */
const MADE_BY: Record<string, string> = { target: "Cargo.toml", dist: "package.json", venv: "requirements.txt" };
export const isParts = (name: string, beside: ReadonlySet<string>): boolean => PARTS.has(name) || !!(Object.hasOwn(MADE_BY, name) && MADE_BY[name] && beside.has(MADE_BY[name]));
