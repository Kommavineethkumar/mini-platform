// For tests: the actions of an app made in Builder that shares one table, as its manifest has them (apps/builder/src/core/app/records.ts).
export interface FixtureAction { id: string; input: unknown; output: unknown }
export function made(output: Record<string, unknown> = {}, /** null: the app was built before it said so. */ key: unknown = "k3y1", ns = "repairs"): FixtureAction[] {
  const text = (description: string) => ({ type: "string", description });
  const takes = { name: text("What"), status: { type: "string", enum: ["New", "Doing", "Done"], description: "Status" }, takenBy: text("Taken by"), due: { type: "string", format: "date", description: "Due: a date, YYYY-MM-DD" }, at: text("At: local date and time, YYYY-MM-DDTHH:MM"), urgent: { type: "boolean", description: "Urgent" }, cost: { type: "number", description: "Cost" }, code: text("Code (no two may have the same)") };
  return [
    { id: `${ns}.repairs.list.v1`, input: {}, output: { type: "object", "x-record": { table: "repairs", one: "repair", many: "repairs", title: "name", fields: { name: "text", status: "choice", takenBy: "text", due: "date", at: "datetime", urgent: "yesno", cost: "number", code: "text", total: "number", photo: "file" } }, ...output } },
    { id: `${ns}.repairs.add.v1`, input: { type: "object", properties: takes, required: ["name"] }, output: {} },
    { id: `${ns}.repairs.change-shared.v1`, input: { type: "object", properties: { id: text("The repair"), ...takes } }, output: { type: "object", ...(key === null ? {} : { "x-shared": key }) } },
  ];
}
