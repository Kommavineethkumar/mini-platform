// Made-up files with the header names and shapes each tool's own export has, from memory of them (December 2026).
export const trelloBoard = (o: Record<string, unknown> = {}) => ({
  id: "b1", name: "Trip to Lisbon", closed: false, url: "https://trello.com/b/x/trip",
  lists: [
    { id: "l2", name: "Doing", closed: false, pos: 200 }, { id: "l1", name: "To Do", closed: false, pos: 100 },
    { id: "l3", name: "Done ✅", closed: false, pos: 300 }, { id: "l4", name: "Food places", closed: false, pos: 400 }, { id: "l5", name: "Old", closed: true, pos: 500 },
  ],
  members: [{ id: "m1", fullName: "Ana Diaz", username: "ana" }, { id: "m2", fullName: "Sam Okoro", username: "sam" }],
  labels: [{ id: "y1", name: "Bookings", color: "green" }],
  checklists: [
    { id: "k2", name: "Papers", idCard: "c1", pos: 2, checkItems: [{ id: "i3", name: "Passport", state: "complete", pos: 1 }] },
    { id: "k1", name: "Bags", idCard: "c1", pos: 1, checkItems: [{ id: "i2", name: "Shoes", state: "incomplete", pos: 2 }, { id: "i1", name: "Coat", state: "complete", pos: 1 }] },
    { id: "k3", name: "Checklist", idCard: "c2", pos: 1, checkItems: [{ id: "i4", name: "Compare prices", state: "incomplete", pos: 1 }] },
  ],
  cards: [
    { id: "c2", name: "Book flights", desc: "Morning if possible", idList: "l1", closed: false, pos: 2, due: "2027-03-05T12:00:00.000Z", dueComplete: false, start: null, idMembers: ["m1", "m2", "gone"], labels: [{ id: "y1", name: "Bookings", color: "green" }, { id: "y2", name: "", color: "red_dark" }],
      attachments: [{ name: "Fares", url: "https://example.test/fares", isUpload: false }, { name: "ticket.pdf", url: "https://trello.com/1/cards/c2/ticket.pdf", isUpload: true }, { name: "bad", url: "javascript:alert(1)", isUpload: false }], badges: { comments: 3, attachments: 3 } },
    { id: "c1", name: "Pack", desc: "", idList: "l1", closed: false, pos: 1, due: null, idMembers: [], labels: [], attachments: [], badges: { comments: 0 } },
    { id: "c3", name: "Learn some words", desc: "", idList: "l2", closed: false, pos: 1, due: null, labels: [], badges: {} },
    { id: "c4", name: "Renew passport", desc: "", idList: "l3", closed: false, pos: 1, due: null, labels: [], badges: {} },
    { id: "c5", name: "Pastel shop", desc: "", idList: "l4", closed: false, pos: 1, due: null, dueComplete: true, labels: [], badges: {} },
    { id: "c6", name: "Tram 28", desc: "", idList: "l4", closed: false, pos: 2, due: null, labels: [], badges: {} },
    { id: "c7", name: "Put away", desc: "", idList: "l1", closed: true, pos: 9, due: null, labels: [], badges: {} },
    { id: "c8", name: "In an old list", desc: "", idList: "l5", closed: false, pos: 1, due: null, labels: [], badges: {} },
  ],
  actions: [{ type: "commentCard", data: { text: "Nice" } }],
  ...o,
});

const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(",")).join("\r\n");

export const asanaCsv = csv([
  ["Task ID", "Created At", "Completed At", "Last Modified", "Name", "Section/Column", "Assignee", "Assignee Email", "Start Date", "Due Date", "Tags", "Notes", "Projects", "Parent task", "Blocked By (Dependencies)", "Blocking (Dependencies)", "Priority", "Budget"],
  ["1201", "2026-11-01", "", "2026-11-02", "Write the brief", "Planning", "Ana Diaz", "ana@example.test", "", "2027-01-15", "Copy,Website", "Two pages,\nno more", "Site", "", "", "", "High", "200"],
  ["1202", "2026-11-01", "2026-11-05", "2026-11-05", "Ask Sam", "", "", "", "", "2027-01-10", "", "", "", "Write the brief", "", "", "", ""],
  ["1203", "2026-11-01", "", "2026-11-05", "Read the old one", "", "", "", "", "", "", "It is long", "", "Ask Sam", "", "", "", ""],
  ["1204", "2026-11-01", "2026-11-09", "2026-11-09", "Buy the domain", "In progress", "", "", "", "", "", "", "Site", "", "", "", "Low", ""],
]);

export const todoistCsv = csv([
  ["TYPE", "CONTENT", "DESCRIPTION", "PRIORITY", "INDENT", "AUTHOR", "RESPONSIBLE", "DATE", "DATE_LANG", "TIMEZONE", "DURATION", "DURATION_UNIT"],
  ["meta", "view_style=list", "", "", "", "", "", "", "", "", "", ""],
  ["task", "Water the plants @home @weekly_jobs", "Not the cactus", "2", "1", "Ana (123)", "Sam (456)", "every Monday", "en", "Europe/Madrid", "", ""],
  ["", "", "", "", "", "", "", "", "", "", "", ""],
  ["section", "Garden", "", "", "", "", "", "", "", "", "", ""],
  ["task", "Plant bulbs", "", "1", "1", "Ana (123)", "", "2027-02-01", "en", "", "", ""],
  ["task", "Buy soil", "Two bags", "4", "2", "Ana (123)", "", "", "en", "", "", ""],
  ["task", "Check the shed @garden", "", "4", "3", "Ana (123)", "", "5 Feb 2027", "en", "", "", ""],
  ["note", "I have a spade", "", "", "", "Sam (456)", "", "", "", "", "", ""],
]);

export const jiraCsv = csv([
  ["Summary", "Issue key", "Issue id", "Issue Type", "Status", "Project key", "Priority", "Assignee", "Reporter", "Created", "Updated", "Due date", "Labels", "Labels", "Description", "Status Category", "Comment", "Comment", "Attachment", "Custom field (Story Points)", "Parent summary"],
  ["Sign-in fails", "WEB-12", "10012", "Bug", "Ready for QA", "WEB", "Highest", "Ana Diaz", "Sam", "01/Nov/26 9:00 AM", "02/Nov/26", "12/Jan/27 12:00 AM", "login", "mobile", "h2. Steps", "In Progress", "a comment", "another", "", "3", "Accounts"],
  ["Old page", "WEB-13", "10013", "Task", "Shelved", "WEB", "Lowest", "", "Sam", "01/Nov/26 9:00 AM", "02/Nov/26", "", "", "", "", "Done", "", "", "", "", ""],
]);

export const linearCsv = csv([
  ["ID", "Team", "Title", "Description", "Status", "Estimate", "Priority", "Project ID", "Project", "Creator", "Assignee", "Labels", "Cycle Number", "Cycle Name", "Created", "Updated", "Started", "Completed", "Canceled", "Archived", "Due Date", "Parent issue"],
  ["ENG-1", "Engineering", "Faster start", "Measure it", "In Review", "2", "Urgent", "p", "Speed", "ana@example.test", "sam@example.test", "Bug, Perf", "", "", "Tue Nov 03 2026 10:00:00 GMT+0000 (GMT)", "", "", "", "", "", "2027-01-20", ""],
  ["ENG-2", "Engineering", "Dropped idea", "", "Canceled", "", "No priority", "", "", "ana@example.test", "", "", "", "", "", "", "", "", "Tue Nov 03 2026", "", "", ""],
  ["ENG-3", "Engineering", "Split it", "", "Todo", "", "Low", "", "", "ana@example.test", "", "", "", "", "", "", "", "", "", "Tue Nov 03 2026", "", "ENG-1"],
]);

export const googleTakeout = {
  kind: "tasks#taskLists",
  items: [
    { kind: "tasks#taskList", id: "g1", title: "My Tasks", items: [
      { kind: "tasks#task", id: "t1", title: "Call the bank", notes: "Before 5", status: "needsAction", due: "2027-01-08T00:00:00Z", links: [{ type: "email", link: "https://mail.example.test/1" }] },
      { kind: "tasks#task", id: "t2", title: "Find the card", status: "completed", parent: "t1", completed: "2026-12-01T00:00:00Z" },
      { kind: "tasks#task", id: "t3", title: "Post the letter", status: "completed" }, { kind: "tasks#task", id: "t4", title: "Gone", status: "needsAction", deleted: true },
    ] },
    { kind: "tasks#taskList", id: "g2", title: "Shopping", items: [{ kind: "tasks#task", id: "t5", title: "Rice", status: "needsAction" }] },
  ],
};
export const microsoftLists = [
  { displayName: "Work", tasks: [{ id: "a", title: "Send the invoice", status: "notStarted", importance: "high", body: { content: "<p>For <b>May</b> &amp; June</p><script>alert(1)</script>", contentType: "html" }, dueDateTime: { dateTime: "2027-01-12T00:00:00.0000000", timeZone: "UTC" }, checklistItems: [{ displayName: "Check the sum", isChecked: true }] }] },
  { displayName: "Home", tasks: [{ id: "b", title: "Fix the tap", status: "completed", importance: "normal" }] },
];
export const githubIssues = [
  { number: 7, title: "Crash on save", state: "OPEN", body: "It stops", labels: [{ name: "bug" }], assignees: [{ login: "ana" }], url: "https://github.com/x/y/issues/7", comments: [{}, {}] },
  { number: 8, title: "Old wish", state: "CLOSED", stateReason: "NOT_PLANNED", labels: [], url: "https://github.com/x/y/issues/8" },
  { number: 9, title: "Fix it", state: "closed", labels: [], pull_request: {}, html_url: "https://github.com/x/y/pull/9" },
];
