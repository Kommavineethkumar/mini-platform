// A school's trip form, as people get them: boxes that ask for their own letters, one letter to a box, dates, choices, a list, a
// place to sign, a needed answer, a second page turned on its side and cut, and a file the form's own programs live in. Built with
// pdf-lib from plain dictionaries, so the tests know every number in it. Used by the unit tests and by tools/e2e/labs-fillpdf.
import { PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, degrees, rgb } from "pdf-lib";

export const PLACES = {
  child: [170, 640, 420, 660], born: [170, 610, 290, 630], postcode: [170, 580, 330, 600], meals: [170, 550, 330, 570], notes: [60, 430, 552, 500],
  swimYes: [170, 521, 182, 533], swimNo: [230, 521, 242, 533], photos: [60, 398, 72, 410], clubs: [360, 340, 552, 400], sign: [60, 330, 300, 370], office: [420, 700, 552, 716],
  phone: [120, 100, 140, 340],
};
/** @param {{ xfa?: boolean, only?: boolean, signed?: boolean, tabs?: string, name?: string }} [o] */
export async function formPdf(o = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(o.name ?? "River trip form");
  const ctx = doc.context, N = PDFName.of, helv = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([612, 792]), P = PLACES;
  const say = (p, text, x, y, size = 10, font = helv, more = {}) => p.drawText(text, { x, y, size, font, color: rgb(0.13, 0.15, 0.2), ...more });
  say(page, "Hillside Primary School", 60, 742, 10);
  say(page, "River trip, 14 May", 60, 716, 20, bold);
  say(page, "Fill in one form for each child and hand it in by 2 May.", 60, 690, 10);
  for (const [t, y] of [["Child's name", 646], ["Date of birth", 616], ["Postcode", 586], ["Lunch", 556]]) say(page, t, 60, y);
  say(page, "Can swim 50 m", 60, 523); say(page, "Yes", 188, 523); say(page, "No", 248, 523);
  say(page, "Anything we should know (medicine, allergies)", 60, 506);
  say(page, "My child may be in photos on the school's website", 80, 400);
  say(page, "After-school clubs", 360, 404); say(page, "Parent's signature", 60, 374); say(page, "Class", 385, 704);
  const refs = [], kids = [];
  const field = (p, name, rect, more, da = "/Helv 0 Tf 0 g") => {
    const ref = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Widget", F: 4, T: PDFHexString.fromText(name), Rect: rect, P: p.ref, DA: PDFString.of(da), ...more }));
    refs.push(ref); p.node.addAnnot(ref); return ref;
  };
  const js = (code) => ({ S: "JavaScript", JS: PDFString.of(code) });
  const edge = { MK: { BC: [0.4, 0.45, 0.55] }, BS: { W: 1, S: "S" } };
  const mark = (r, circle) => { // the form's own drawing of a ticked box
    const w = r[2] - r[0], on = ctx.register(ctx.stream(circle ? `0 0 0 rg ${w / 2 - 2} ${w / 2 - 2} 4 4 re f` : `1.4 w 2 6 m 5 2.5 l 10 10 l S`, { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, w] }));
    const off = ctx.register(ctx.stream("", { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, w] }));
    return { on, off };
  };
  // In the file the date comes before the name, so the order of the boxes on the page and in the file differ.
  field(page, "trip.dob", P.born, { FT: "Tx", ...edge, AA: { F: js('AFDate_FormatEx("dd/mm/yyyy");'), K: js('AFDate_KeystrokeEx("dd/mm/yyyy");') } });
  field(page, "trip.f1_01", P.child, { FT: "Tx", Ff: 2, ...edge }, "/Helv 11 Tf 0 0 0.6 rg");
  field(page, "trip.postcode", P.postcode, { FT: "Tx", Ff: 1 << 24, MaxLen: 8, ...edge });
  field(page, "trip.lunch", P.meals, { FT: "Ch", Ff: 1 << 17, ...edge, Opt: [[PDFString.of("std"), PDFString.of("School lunch")], [PDFString.of("veg"), PDFString.of("Vegetarian")], [PDFString.of("own"), PDFString.of("Brings their own")]] });
  const swim = ctx.nextRef();
  for (const [r, on] of [[P.swimYes, "Yes"], [P.swimNo, "No"]]) {
    const a = mark(r, true), ref = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Widget", F: 4, Rect: r, P: page.ref, Parent: swim, AS: "Off", ...edge, MK: { BC: [0.4, 0.45, 0.55], CA: PDFString.of("l") }, AP: { N: { [on]: a.on, Off: a.off } } }));
    kids.push(ref); page.node.addAnnot(ref);
  }
  ctx.assign(swim, ctx.obj({ FT: "Btn", Ff: 1 << 15, T: PDFHexString.fromText("trip.swim"), TU: PDFHexString.fromText("Can swim 50 m"), Kids: kids }));
  refs.push(swim);
  field(page, "trip.notes", P.notes, { FT: "Tx", Ff: 1 << 12, ...edge }, "/Helv 10 Tf 0 g");
  const box = mark(P.photos, false);
  field(page, "trip.photos", P.photos, { FT: "Btn", AS: "Off", ...edge, MK: { BC: [0.4, 0.45, 0.55], CA: PDFString.of("4") }, AP: { N: { Yes: box.on, Off: box.off } } });
  field(page, "trip.clubs", P.clubs, { FT: "Ch", Ff: 1 << 21, ...edge, Opt: ["Choir", "Chess", "Football", "Garden", "Robots"].map((s) => PDFString.of(s)) }, "/Helv 10 Tf 0 g");
  field(page, "trip.sign", P.sign, { FT: "Sig", ...(o.signed ? { V: { Type: "Sig", Filter: "Adobe.PPKLite" } } : {}) });
  field(page, "trip.class", P.office, { FT: "Tx", Ff: 1, V: PDFString.of("4B"), ...edge }, "/Helv 10 Tf 0 g");
  // On its side, and cut: 40 points off the left and the foot.
  const side = doc.addPage([612, 792]);
  side.setRotation(degrees(90));
  side.setCropBox(40, 40, 540, 712);
  say(side, "Who to call on the day", 90, 60, 16, bold, { rotate: degrees(90) });
  say(side, "Phone", 134, 40 + 12, 10, helv, { rotate: degrees(90) });
  field(side, "trip.phone", P.phone, { FT: "Tx", ...edge, MK: { BC: [0.4, 0.45, 0.55], R: 90 } });
  if (o.tabs) for (const p of doc.getPages()) p.node.set(N("Tabs"), N(o.tabs));
  const fonts = { Helv: helv.ref };
  doc.catalog.set(N("AcroForm"), ctx.obj({ Fields: o.only ? [] : refs, DA: PDFString.of("/Helv 0 Tf 0 g"), DR: { Font: fonts }, ...(o.xfa ? { XFA: ctx.register(ctx.stream("<xdp/>")) } : {}) }));
  if (o.only) for (const p of doc.getPages()) p.node.delete(N("Annots"));
  return doc.save({ updateFieldAppearances: false });
}
/** A letter with nothing to fill in, like a scan: no words either. @param {{ turn?: number, size?: [number, number] }} [o] */
export async function plainPdf(o = {}) {
  const doc = await PDFDocument.create({ updateMetadata: false }), page = doc.addPage(o.size ?? [595, 842]), h = page.getHeight();
  doc.setTitle("Letter from the landlord");
  if (o.turn) page.setRotation(degrees(o.turn));
  for (let i = 0; i < 14; i++) page.drawRectangle({ x: 60, y: h - 120 - i * 22, width: 300 + ((i * 53) % 150), height: 5, color: rgb(0.55, 0.57, 0.6) });
  page.drawLine({ start: { x: 60, y: 200 }, end: { x: 300, y: 200 }, thickness: 0.7, color: rgb(0.3, 0.3, 0.3) });
  page.drawLine({ start: { x: 360, y: 200 }, end: { x: 520, y: 200 }, thickness: 0.7, color: rgb(0.3, 0.3, 0.3) });
  return doc.save();
}
