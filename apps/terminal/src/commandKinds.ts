// The kinds of command a project offers (projectCommands.ts). By itself, so that checking what was kept loads none of the readers.
export const COMMAND_KINDS = ["script", "make", "cargo", "python", "go", "php", "gradle", "maven", "just", "task", "deno", "ruby", "mix", "dotnet", "compose", "file"] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];
