// Made-up files with the header names and shapes each tool writes, as remembered: what each is, and which app gets it.
import { describe, expect, it } from "vitest";
import { type Kind, kindOfBytes, kindOfName, kindOfText } from "./kinds";

const says = (k: Kind | null): string => (k ? `${k.what}${k.amount ? `, ${k.amount}` : ""} -> ${k.to.join("/") || "nobody"}${k.sure ? "" : " ?"}` : "null");
const csv = (header: string, ...rows: string[]): string => `${[header, ...rows].join("\r\n")}\r\n`;

describe("tables", () => {
  const cases: [string, string, string][] = [
    ["Chrome passwords", csv("name,url,username,password,note", "a.example,https://a.example,ann,hunter2,"), "Saved passwords, 1 entry -> vault"],
    ["Firefox", csv('"url","username","password","httpRealm","formActionOrigin","guid"', '"https://a.example","ann","x","","",""', '"https://b.example","ann","y","","",""'), "Saved passwords, 2 entries -> vault"],
    ["1Password", csv("Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes", "A,https://a.example,ann,x,,,,,"), "Saved passwords, 1 entry -> vault"],
    ["KeePass", csv('"Account","Login Name","Password","Web Site","Comments"', '"A","ann","x","https://a.example",""'), "Saved passwords, 1 entry -> vault"],
    ["Todoist", csv("TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE", "task,Buy milk,,4,1,,,tomorrow,en,"), "Todoist project, 1 row -> board"],
    ["Asana", csv("Task ID,Created At,Completed At,Last Modified,Name,Section/Column,Assignee,Assignee Email,Start Date,Due Date,Tags,Notes,Projects,Parent task", "1,2026-01-01,,,Plan,To do,,,,,,,,"), "Asana project, 1 task -> board"],
    ["Jira", csv("Summary,Issue key,Issue id,Issue Type,Status,Project key,Assignee", "Fix it,AB-1,1,Bug,Open,AB,"), "Jira issues, 1 issue -> board"],
    ["Linear", csv("ID,Team,Title,Description,Status,Estimate,Priority,Creator,Assignee,Labels,Cycle Number", "AB-1,A,Fix,,Todo,,,,,,"), "Linear issues, 1 issue -> board"],
    ["Splitwise", csv("Date,Description,Category,Cost,Currency,Ann,Bo", "2026-01-01,Pizza,Dining out,20.00,EUR,10.00,-10.00"), "Splitwise group, 1 row -> sharedcosts"],
    ["Outlook calendar", csv("Subject,Start Date,Start Time,End Date,End Time,All day event,Location", "Lunch,1/2/2026,12:00 PM,1/2/2026,1:00 PM,False,"), "Calendar, 1 event -> schedule"],
    ["Google contacts", csv("First Name,Middle Name,Last Name,Birthday,Notes,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Value", "Ann,,Lee,,,,ann@a.example,"), "Contacts, 1 person -> people/contacts"],
    ["a bank with a title above", csv("Account statement", "Ann Lee;;", "Date,Description,Debit,Credit,Balance", "01/02/2026,Shop,12.00,,88.00", "02/02/2026,Pay,,100.00,188.00"), "Bank or card statement, 2 rows -> spending/bills"],
    ["a German bank", csv("Buchungstag;Verwendungszweck;Betrag;Währung", "01.02.2026;Laden;-12,00;EUR"), "Bank or card statement, 1 row -> spending/bills"],
    ["Loop habits", csv("Position,Name,Question,Description,NumRepetitions,Interval,Color", "001,Read,,,1,1,#fff"), "Habits from Loop, 1 habit -> habits"],
    ["our own habits", csv("Date,Read,Walk", "2026-01-01,1,", 'Kept by Mini,{},{}'), "Habits, 2 habits -> habits"],
    ["our own board", csv("Title,Status,Due date,Labels,Notes,Checklist,Milestone,Assigned to,Created,Board task", "A,To do,,,,,,,,t1"), "Tasks from Board, 1 task -> board"],
    ["our own cards", csv("Deck,Front,Back,Paused,Stage", "Spanish,hola,hello,,"), "Flashcards, 1 card -> flashcards"],
    ["our own bills", csv("Name,Amount,Currency,How often,Next payment", "Rent,900,EUR,Every month,2026-01-01"), "Bills, 1 bill -> bills"],
    ["our own chores", csv("Name,How often,Last done,Place", "Mop,Every week,2026-01-01,Kitchen"), "Chores, 1 chore -> chores"],
    ["subscriptions", csv("Service,Price,Billing cycle", "Films,9.99,Monthly"), "Bills or subscriptions, 1 row -> bills/spending"],
    ["a home inventory", csv("Item,Room,Brand,Serial Number,Purchase Date,Purchase Price", "Lamp,Hall,Lux,S1,2025-01-01,40"), "List of belongings, 1 thing -> belongings"],
    ["words to learn", csv("Term,Definition", "hola,hello"), "Flashcards, 1 card -> flashcards"],
    ["a plain list of tasks", csv("Task,Status,Due", "Mop,Open,"), "Task list, 1 row -> board/chores"],
  ];
  for (const [name, text, want] of cases) it(name, () => expect(says(kindOfText("export.csv", text))).toBe(want));

  it("knows the files of banks and other money apps", () => {
    const cases: [string, string, string][] = [
      ["a.qfx", "OFXHEADER:100\nDATA:OFXSGML\n\n<OFX><STMTTRN><TRNAMT>-1</STMTTRN><STMTTRN></STMTTRN></OFX>", "Bank or card statement, 2 payments -> spending"],
      ["a.ofx", '<?xml version="1.0"?>\n<?OFX OFXHEADER="200"?><OFX></OFX>', "Bank or card statement, 0 payments -> spending"],
      ["feeds.opml", '<?xml version="1.0"?>\n<!-- made by a reader -->\n<opml version="2.0"><body><outline text="A"><outline type="rss" xmlUrl="https://a.example/feed"/></outline></body></opml>', "Sites from another reader, 1 site -> articles"],
      ["a.qif", "!Type:Bank\nD1/2/26\nT-5\n^\n", "Payments from Quicken or a bank, 1 payment -> spending"],
      ["r.csv", csv("Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared", "a,,1/2/2026,Shop,,,,,1,0,"), "Spending from YNAB, 1 row -> spending"],
      ["m.csv", csv("Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags", "2026-01-02,Shop,,,,,-1,"), "Spending from Monarch, 1 row -> spending"],
      ["t.csv", csv("Date,Description,Original Description,Amount,Transaction Type,Category,Account Name,Labels,Notes", "1/2/2026,Shop,SHOP,1,debit,Food,Visa,,"), "Spending from Mint, 1 row -> spending"],
    ];
    for (const [name, text, want] of cases) expect(says(kindOfText(name, text)), name).toBe(want);
  });
  it("knows workouts, books and films", () => {
    const cases: [string, string][] = [
      [csv("Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE", "2026-12-01 18:00:00,A,1h,Squat,1,5,5,0,0,,,"), "Workouts from Strong, 1 set -> workouts"],
      [csv("title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_kg,reps,distance_km,duration_seconds,rpe", "A,1 Dec 2026,,,Squat,,,0,normal,5,5,,,"), "Workouts from Hevy, 1 set -> workouts"],
      [csv("Date,Exercise,Category,Weight (kgs),Reps,Distance,Distance Unit,Time", "2026-12-01,Squat,Legs,5,5,,,"), "Workouts, 1 set -> workouts"],
      [csv("Book Id,Title,Author,My Rating,Date Read,Date Added,Bookshelves,Exclusive Shelf", "1,Dune,F,5,2026/12/01,2026/11/01,,read"), "Books from Goodreads, 1 book -> watchread"],
      ['"## Vehicle"\n"Name","DistUnit","FuelUnit"\n"Swift","0","0"\n"## Log"\n"Data","Odo (km)","Fuel (litres)","Full"\n"2026-12-01","1","2","1"\n', "Fill-ups -> vehicles"],
      [csv("Date,Odometer (km),Litres,Cost", "2026-12-01,1,2,3"), "Fill-ups, 1 row -> vehicles"],
      [csv("Date,Name,Year,Letterboxd URI", "2026-12-01,Alien,1979,https://boxd.it/x"), "Films from Letterboxd, 1 film -> watchread"],
    ];
    for (const [text, want] of cases) expect(says(kindOfText("x.csv", text))).toBe(want);
  });
  it("says it is not sure when the columns settle nothing", () => {
    expect(says(kindOfText("x.csv", csv("Alpha,Beta", "1,2")))).toBe("Table, 1 row -> board/belongings/flashcards ?");
    expect(says(kindOfText("x.csv", csv("Name,Price", "Lamp,2")))).toBe("Table, 1 row -> spending/bills/belongings ?");
    expect(says(kindOfText("x.csv", "just words"))).toBe("Table -> files/canvas ?");
  });
  it("never repeats anything from a password file", () => {
    const k = kindOfText("p.csv", csv("name,url,username,password", "Zebra,https://zebra.example,ann,hunter2"));
    expect(k.secret).toBe(true);
    expect(JSON.stringify(k)).not.toMatch(/zebra|hunter2|ann/i);
    expect(k.note).toContain("Anyone who opens this file can read the passwords in it");
  });
  it("a list of passwords Vault cannot read goes nowhere", () => {
    for (const header of ["who,pwd", "Titel,Benutzername,Passwort", "サイト,パスワード"]) {
      const k = kindOfText("team.csv", csv(header, "a,b,c"));
      expect([k.what, k.to, k.secret], header).toEqual(["Passwords", [], true]);
    }
  });
  it("a table with prototype names for columns is a table", () => {
    expect(kindOfText("x.csv", csv("__proto__,constructor", "a,b")).what).toBe("Table");
  });
});

describe("JSON", () => {
  const j = (v: unknown): string => JSON.stringify(v);
  it("knows each tool's file", () => {
    expect(says(kindOfText("b.json", j({ name: "Trip", cards: [{ closed: false }, { closed: true }, {}], lists: [] })))).toBe("Trello board, 2 cards -> board");
    expect(says(kindOfText("b.json", j({ encrypted: false, folders: [], items: [{ type: 1, login: { password: "x" } }] })))).toBe("Saved passwords, 1 entry -> vault");
    expect(says(kindOfText("b.json", j({ encrypted: true, passwordProtected: true, data: "…" })))).toBe("Locked password file -> nobody");
    expect(says(kindOfText("Tasks.json", j({ kind: "tasks#taskLists", items: [{ title: "Home", items: [{ title: "a", status: "needsAction" }, { title: "b", status: "completed" }] }] })))).toBe("Google Tasks, 2 tasks -> board");
    expect(says(kindOfText("n.json", j({ color: "DEFAULT", isTrashed: false, isPinned: false, textContent: "Milk", title: "", userEditedTimestampUsec: 1 })))).toBe("Google Keep notes -> notes");
    expect(says(kindOfText("i.json", j([{ number: 1, state: "OPEN", title: "Fix" }])))).toBe("GitHub issues, 1 issue -> board");
    expect(says(kindOfText("r.json", j({ "@context": "https://schema.org", "@type": "Recipe", name: "Soup" })))).toBe("Recipe -> cookbook");
    expect(says(kindOfText("r.json", j([{ "@type": "Recipe" }, { "@type": ["Recipe"] }])))).toBe("Recipes, 2 recipes -> cookbook");
    expect(says(kindOfText("Bookmarks", j({ checksum: "", roots: { bookmark_bar: { children: [] } }, version: 1 })))).toBe("Browser bookmarks -> browser");
  });
  it("does not trust a damaged or odd file", () => {
    expect(says(kindOfText("b.json", '{"cards":[')))
      .toBe("Data file -> files ?");
    expect(says(kindOfText("b.json", '{"__proto__":{"cards":[],"lists":[]}}'))).toBe("Data file -> files ?");
    expect(says(kindOfText("b.json", "[]"))).toBe("Other files -> files");
  });
});

describe("other text", () => {
  it("goes by the content, whatever the name says", () => {
    const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
    expect(says(kindOfText("download.txt", ics))).toBe("Calendar, 1 event -> schedule/trips");
    expect(says(kindOfText("a.ics", "BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nEND:VTODO\r\nEND:VCALENDAR\r\n"))).toBe("Reminders from a calendar -> files");
    expect(says(kindOfText("x", "BEGIN:VCARD\nEND:VCARD\nBEGIN:VCARD\nEND:VCARD\n"))).toBe("Contacts, 2 people -> people/contacts");
    expect(says(kindOfText("x.html", '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><DT><A HREF="https://a.example">A</A></DL>'))).toBe("Browser bookmarks, 1 bookmark -> browser");
    expect(says(kindOfText("x.enex", '<?xml version="1.0"?>\n<!DOCTYPE en-export SYSTEM "x">\n<en-export><note></note><note></note></en-export>'))).toBe("Evernote notebook, 2 notes -> notes");
    expect(says(kindOfText("p.html", '<html><script type="application/ld+json">{"@type": "Recipe"}</script></html>'))).toBe("Recipe page -> cookbook/notes");
    expect(says(kindOfText("p.html", "<html><p>Hi</p></html>"))).toBe("Web page -> notes ?");
    expect(says(kindOfText("n.md", "# Hi"))).toBe("Notes in Markdown -> notes/cookbook");
    expect(says(kindOfText("n.txt", "Dear diary,\nit rained."))).toBe("Text -> notes/files");
    expect(says(kindOfText("anki.txt", "#separator:tab\n#html:true\nhola\thello\n"))).toBe("Anki deck, 1 card -> flashcards");
    expect(says(kindOfText("quizlet.txt", "hola\thello\nadiós\tbye\nsí\tyes\n"))).toBe("Flashcards, 3 cards -> flashcards/notes");
    expect(says(kindOfText("tabs.txt", "https://a.example\nhttps://b.example\n"))).toBe("List of web addresses, 2 addresses -> browser/notes");
  });
  it("counts nothing when only the beginning was read", () => {
    expect(kindOfText("a.ics", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n", false).amount).toBeUndefined();
    expect(kindOfText("a.csv", csv("Date,Description,Amount", "1,2,3"), false).amount).toBeUndefined();
  });
});

describe("names and bytes", () => {
  it("knows files nobody else makes, and those Mini cannot read", () => {
    expect(says(kindOfName("mini-backup-2026-12-24.minibackup"))).toBe("Backup of Mini -> restore");
    expect(says(kindOfName("Spanish.apkg"))).toBe("Anki deck, packed -> nobody");
    expect(says(kindOfName("a/b/Budget.ods"))).toBe("Spreadsheet -> files");
    expect(says(kindOfName("x.kdbx"))).toBe("Locked password file -> nobody");
    expect(kindOfName("notes.md")).toBeNull();
  });
  it("knows what a person read elsewhere, and which app takes it", () => {
    const clip = "\ufeffDune (Herbert, Frank)\r\n- Ihre Markierung auf Seite 12 | Hinzugefügt am Sonntag, 3. März 2019 20:24:11\r\n\r\nWords, words\tand words\r\n==========\r\n";
    expect(says(kindOfText("My Clippings.txt", clip + clip))).toBe("Highlights from Kindle, 2 entries -> notes");
    expect(says(kindOfText("a.txt", "Title\n==========\ntext"))).toBe("Text -> notes/files");
    expect(says(kindOfText("r.csv", csv("Highlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at,Document tags", "a,Dune,,,,,,,,,")))).toBe("Highlights from Readwise, 1 highlight -> notes");
    expect(says(kindOfText("i.csv", csv("URL,Title,Selection,Folder,Timestamp", "https://a.example,A,,Unread,1")))).toBe("Saved pages from Instapaper, 1 page -> browser");
    expect(says(kindOfText("i.csv", csv("URL,Title,Selection,Folder,Timestamp", "https://a.example,A,Words,Unread,1")))).toBe("Saved pages and highlights from Instapaper, 1 page -> browser/notes");
    expect(says(kindOfText("p.csv", csv("title,url,time_added,tags,status", "A,https://a.example,1,,unread")))).toBe("Saved pages from Pocket, 1 page -> browser");
    expect(says(kindOfText("ril_export.html", '<!DOCTYPE html><html><head><title>Pocket Export</title></head><body><h1>Unread</h1><ul><li><a href="https://a.example" time_added="1" tags="">A</a></li></ul></body></html>'))).toBe("Saved pages from Pocket, 1 page -> browser");
    expect(says(kindOfText("h.csv", csv("Created at,Author,Page,URL,Group,Type,Quote,Comment,Tags", ",ann,T,https://t.example,Public,Highlight,Q,,")))).toBe("Highlights from Hypothesis, 1 highlight -> notes");
    expect(says(kindOfText("h.json", JSON.stringify({ export_date: "x", annotations: [{ uri: "https://t.example", user: "acct:a@h", target: [] }] })))).toBe("Highlights from Hypothesis, 1 annotation -> notes");
    expect(says(kindOfText("lib.bib", "% Encoding: UTF-8\n@string{acm = \"ACM\"}\n@article{lee2020,\n title = {A}\n}\n@Book(ray, title = \"B\")\n@comment{x}"))).toBe("References in BibTeX, 2 references -> reader");
    expect(says(kindOfText("export.txt", "TY  - JOUR\nTI  - A\nER  - \n\nTY  - BOOK\nER  - \n"))).toBe("References in RIS, 2 references -> reader");
    // Code is no reference file, and a list of passwords is one whatever else its columns say.
    expect(says(kindOfText("a.ts", "@Component({ selector: 'x' })\nclass A {}"))).toBe("Other files -> files");
    expect(kindOfText("p.csv", csv("url,title,selection,folder,password", "https://a.example,A,W,F,INVENTED")).secret).toBe(true);
  });
  it("reads the first bytes", () => {
    const b = (s: string): Uint8Array => new TextEncoder().encode(s);
    expect(says(kindOfBytes("x", b("%PDF-1.7")))).toBe("PDF -> reader/files");
    expect(says(kindOfBytes("x.png", b("anything")))).toBe("Pictures -> files");
    expect(says(kindOfBytes("x.bin", new Uint8Array([1, 0, 2])))).toBe("Other files -> files");
    expect(kindOfBytes("x.csv", new Uint8Array([0xff, 0xfe, 0x41, 0]))).toBeNull();
    expect(kindOfBytes("x.txt", b("words"))).toBeNull();
  });
});

describe("boards", () => {
  it("go to Canvas, told by what is in them", () => {
    expect(says(kindOfText("a.miniboard", '{"format":"mini.canvas.board","v":1,"title":"x","shapes":[["a:1",{}],["a:2",{}]]}'))).toBe("Board from Canvas -> canvas");
    expect(says(kindOfText("a.json", '{"type":"excalidraw","version":2,"elements":[{"id":"a"},{"id":"b","isDeleted":true}],"files":{}}'))).toBe("Excalidraw drawing -> canvas");
    expect(says(kindOfText("a.excalidraw", '{\n  "type": "excalidraw", "elements": [{', false))).toBe("Excalidraw drawing -> canvas");
    expect(says(kindOfText("a.drawio", '<mxfile host="app.diagrams.net"><diagram id="a" name="Page-1">7V</diagram></mxfile>'))).toBe("draw.io diagram -> canvas");
    expect(says(kindOfText("a.xml", '<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="x"></mxfile>'))).toBe("draw.io diagram -> canvas");
    expect(says(kindOfText("flow.mmd", "flowchart TD\n A --> B"))).toBe("Mermaid diagram -> canvas");
    expect(says(kindOfText("stickies.csv", '"Content","Created by"\n"Hi","Ann"\n'))).toBe("Sticky notes from FigJam, 1 note -> canvas");
    expect(says(kindOfText("retro.csv", "Frame,Text,Color\nWent well,Tests,Green\n"))).toBe("Sticky notes, 1 note -> canvas");
    expect(says(kindOfText("passwords.csv", '"Content","Created by","password","url"\n"Hi","Ann","x","y"\n'))).toContain("-> vault");
  });
});
