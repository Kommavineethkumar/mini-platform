// Test helper: a PDF with real form fields, built byte by byte like synth-pdf.ts, so pdf.js reads the same widgets it would from
// a form someone made. ASCII only.

export interface FormWidget {
  type: "text" | "tick" | "radio" | "list" | "button" | "signature";
  name: string;
  /** PDF user space, from the bottom left. */
  rect: [number, number, number, number];
  /** Text or the chosen item; for a tick box or a radio button, whether it is on. */
  value?: string | boolean;
  /** The alternative text (/TU). */
  alt?: string;
  required?: boolean; readOnly?: boolean; hidden?: boolean;
  /** The state a radio button or tick box stands for. */
  state?: string;
  options?: string[];
  /** The form's own default (/DV) of a text field or a list; without `value` the field holds nothing. */
  fallback?: string;
  /** Has something drawn in it (a signature that may be signed). */
  drawn?: boolean;
}
export interface FormPage { /** Words, each at a place. */ words?: [text: string, x: number, y: number][]; widgets?: FormWidget[]; rotate?: number }

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

export function formPdf(pages: FormPage[], o: { xfa?: boolean } = {}): Uint8Array {
  const objs: string[] = [], add = (body: string) => { objs.push(body); return objs.length; };
  add("<< >>"); add("<< >>"); // the catalog and the page tree, filled in last
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const drawing = "0 0 10 10 re f", look = add(`<< /Type /XObject /Subtype /Form /BBox [0 0 10 10] /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`);
  const fields: number[] = [], groups = new Map<string, { parent: number; kids: number[]; w: FormWidget; on?: string }>();
  const kids = pages.map((p) => {
    const text = (p.words ?? []).map(([t, x, y]) => `BT /F1 10 Tf ${x} ${y} Td (${esc(t)}) Tj ET`).join("\n");
    const content = add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    const annots = (p.widgets ?? []).map((w) => {
      const common = `/Type /Annot /Subtype /Widget /Rect [${w.rect.join(" ")}] /F ${w.hidden ? 2 : 4}${w.alt ? ` /TU (${esc(w.alt)})` : ""}`;
      const flags = (w.readOnly ? 1 : 0) | (w.required ? 2 : 0);
      if (w.type === "radio") {
        const state = w.state ?? "Yes";
        let g = groups.get(w.name);
        if (!g) { g = { parent: add("<< >>"), kids: [], w }; groups.set(w.name, g); fields.push(g.parent); }
        if (w.value) g.on = state;
        const id = add(`<< ${common} /Parent ${g.parent} 0 R /AS /${w.value ? state : "Off"} /AP << /N << /${state} ${look} 0 R >> >> >>`);
        g.kids.push(id);
        return id;
      }
      const state = w.state ?? "Yes";
      const dv = w.fallback ? ` /DV (${esc(w.fallback)})` : "";
      const own = w.type === "text" ? `/FT /Tx /Ff ${flags}${dv}${typeof w.value === "string" ? ` /V (${esc(w.value)})` : ""}`
        : w.type === "tick" ? `/FT /Btn /Ff ${flags} /V /${w.value ? state : "Off"} /AS /${w.value ? state : "Off"} /AP << /N << /${state} ${look} 0 R >> >>`
        : w.type === "button" ? `/FT /Btn /Ff ${65536 | flags} /A << /S /ResetForm >>`
        : w.type === "list" ? `/FT /Ch /Ff ${131072 | flags}${dv} /Opt [${(w.options ?? []).map((x) => `(${esc(x)})`).join(" ")}]${typeof w.value === "string" ? ` /V (${esc(w.value)})` : ""}`
        : `/FT /Sig /Ff ${flags}${w.drawn ? ` /AP << /N ${look} 0 R >>` : ""}`;
      const id = add(`<< ${common} /T (${esc(w.name)}) /DA (/F1 10 Tf 0 g) ${own} >>`);
      fields.push(id);
      return id;
    });
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${p.rotate ? ` /Rotate ${p.rotate}` : ""} /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R /Annots [${annots.map((a) => `${a} 0 R`).join(" ")}] >>`);
  });
  for (const g of groups.values()) objs[g.parent - 1] = `<< /FT /Btn /Ff ${32768 | (g.w.readOnly ? 1 : 0) | (g.w.required ? 2 : 0)} /T (${esc(g.w.name)}) /V /${g.on ?? "Off"} /Kids [${g.kids.map((k) => `${k} 0 R`).join(" ")}] >>`;
  const xml = "<xdp></xdp>", xfa = o.xfa ? add(`<< /Length ${xml.length} >>\nstream\n${xml}\nendstream`) : 0;
  objs[0] = `<< /Type /Catalog /Pages 2 0 R${fields.length || xfa ? ` /AcroForm << /Fields [${fields.map((f) => `${f} 0 R`).join(" ")}] /DR << /Font << /F1 ${font} 0 R >> >>${xfa ? ` /XFA ${xfa} 0 R` : ""} >>` : ""} >>`;
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  let out = "%PDF-1.7\n";
  const at = objs.map((body, i) => { const from = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return from; }), xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
