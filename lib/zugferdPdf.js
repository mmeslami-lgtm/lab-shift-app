// ZUGFeRD 2.x / Factur-X (Profil EN 16931) als PDF/A-3b (21.12.2026, Skript 100).
// Das sichtbare PDF ist die Rechnung für Menschen, die eingebettete Datei „factur-x.xml“ (CII aus lib/eRechnung.js)
// ist die E-Rechnung. Schrift (Liberation Sans, SIL OFL 1.1) und sRGB-Profil liegen unter /public/erechnung/
// und werden vollständig eingebettet, wie PDF/A es verlangt. pdf-lib wird erst beim Erzeugen geladen.
import { calcDoc, unitLabel, NOTE_KLEIN, NOTE_RC } from "./eRechnung";

const eur = (v) => (Math.round(Number(v) * 100) / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const dmy = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const qty = (v) => String(Math.round(Number(v) * 10000) / 10000).replace(".", ",");
const xmlEsc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function xmp({ title, author, created }) {
  const d = created.toISOString().replace(/\.\d{3}Z$/, "Z");
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(title)}</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>${xmlEsc(author)}</rdf:li></rdf:Seq></dc:creator></rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreatorTool>Dienstigo</xmp:CreatorTool><xmp:CreateDate>${d}</xmp:CreateDate><xmp:ModifyDate>${d}</xmp:ModifyDate><xmp:MetadataDate>${d}</xmp:MetadataDate></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>Dienstigo</pdf:Producer></rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">
<pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
<pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
<pdfaSchema:prefix>fx</pdfaSchema:prefix>
<pdfaSchema:property><rdf:Seq>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentFileName</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>name of the embedded XML invoice file</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>DocumentType</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>INVOICE</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>Version</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The actual version of the Factur-X XML schema</pdfaProperty:description></rdf:li>
<rdf:li rdf:parseType="Resource"><pdfaProperty:name>ConformanceLevel</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>The conformance level of the embedded Factur-X data</pdfaProperty:description></rdf:li>
</rdf:Seq></pdfaSchema:property>
</rdf:li></rdf:Bag></pdfaExtension:schemas>
</rdf:Description>
<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>factur-x.xml</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>EN 16931</fx:ConformanceLevel></rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

// assets: { regular, bold, icc } als ArrayBuffer/Uint8Array (Browser: fetch("/erechnung/…"))
export async function buildZugferdPdf({ doc, lines, seller, buyer, xml, assets, now = new Date() }) {
  const PL = await import("pdf-lib");
  const fontkit = (await import("@pdf-lib/fontkit")).default;
  const { PDFDocument, rgb, PDFName, PDFString, PDFHexString, AFRelationship } = PL;
  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.registerFontkit(fontkit);
  const F = await pdf.embedFont(assets.regular, { subset: true });
  const B = await pdf.embedFont(assets.bold, { subset: true });
  const T = calcDoc(lines, doc.vat_mode);
  const credit = doc.kind === "credit";
  const title = `${credit ? "Rechnungskorrektur" : "Rechnung"} ${doc.number}`;
  const ink = rgb(0.1, 0.13, 0.2), mute = rgb(0.36, 0.4, 0.47), line = rgb(0.85, 0.87, 0.9);
  const W = 595.28, H = 841.89, L = 56, R = W - 56;
  let page, y;
  const text = (s, x, yy, size = 9.5, font = F, color = ink) => page.drawText(String(s ?? ""), { x, y: yy, size, font, color });
  const right = (s, xr, yy, size = 9.5, font = F, color = ink) => { const w = font.widthOfTextAtSize(String(s), size); text(s, xr - w, yy, size, font, color); };
  const wrap = (s, width, size = 9.5, font = F) => {
    const out = []; String(s || "").split(/\n/).forEach((para) => {
      let cur = ""; para.split(/\s+/).forEach((w) => { const t = cur ? `${cur} ${w}` : w; if (font.widthOfTextAtSize(t, size) > width && cur) { out.push(cur); cur = w; } else cur = t; });
      out.push(cur);
    });
    return out;
  };
  const footer = () => {
    const parts = [
      [seller.legal_name, [seller.street, `${seller.zip || ""} ${seller.city || ""}`.trim()].filter(Boolean).join(", ")],
      [seller.vat_id ? `USt-IdNr.: ${seller.vat_id}` : "", seller.tax_number ? `Steuernummer: ${seller.tax_number}` : ""],
      [seller.iban ? `IBAN: ${seller.iban}` : "", seller.bic ? `BIC: ${seller.bic}` : ""],
      [seller.email || "", seller.phone || ""],
    ];
    page.drawLine({ start: { x: L, y: 62 }, end: { x: R, y: 62 }, thickness: 0.5, color: line });
    parts.forEach((p, i) => { const col = L + i * ((R - L) / 4); p.filter(Boolean).forEach((s, k) => text(s, col, 50 - k * 9, 6.8, F, mute)); });
  };
  const newPage = () => { page = pdf.addPage([W, H]); y = H - 56; footer(); };
  newPage();
  // Absenderzeile + Empfänger
  text([seller.legal_name, seller.street, `${seller.zip || ""} ${seller.city || ""}`.trim()].filter(Boolean).join(" · "), L, H - 150, 7, F, mute);
  [buyer.name, buyer.contact_name, buyer.street, `${buyer.zip || ""} ${buyer.city || ""}`.trim(), buyer.country && buyer.country !== "DE" ? buyer.country : ""].filter(Boolean)
    .forEach((s, i) => text(s, L, H - 168 - i * 13, 10.5));
  // Kopf rechts
  text(seller.legal_name || "", 330, H - 70, 13, B);
  const meta = [
    [credit ? "Korrektur-Nr." : "Rechnungs-Nr.", doc.number],
    [credit ? "Datum" : "Rechnungsdatum", dmy(doc.issue_date)],
    ["Leistung", doc.service_from && doc.service_to && doc.service_from !== doc.service_to ? `${dmy(doc.service_from)} – ${dmy(doc.service_to)}` : dmy(doc.service_to || doc.service_from)],
    buyer.customer_no ? ["Kunden-Nr.", String(buyer.customer_no)] : null,
    doc.leitweg_id || doc.buyer_reference ? [doc.leitweg_id ? "Leitweg-ID" : "Ihre Referenz", doc.leitweg_id || doc.buyer_reference] : null,
    credit && doc.ref_number ? ["zur Rechnung", `${doc.ref_number}${doc.ref_date ? ` vom ${dmy(doc.ref_date)}` : ""}`] : null,
  ].filter(Boolean);
  meta.forEach(([k, v], i) => { text(k, 330, H - 168 - i * 13, 9, F, mute); right(v, R, H - 168 - i * 13, 9); });
  y = H - 168 - Math.max(5, meta.length) * 13 - 30;
  text(title, L, y, 16, B); y -= 26;
  // Tabelle
  const cols = { pos: L, desc: L + 22, qty: 350, unit: 360, price: 470, net: R };
  const head = () => {
    text("Pos.", cols.pos, y, 8.5, B, mute); text("Beschreibung", cols.desc, y, 8.5, B, mute); right("Menge", cols.qty, y, 8.5, B, mute); text("Einheit", cols.unit, y, 8.5, B, mute);
    right("Einzelpreis", cols.price, y, 8.5, B, mute); right("Gesamt", cols.net, y, 8.5, B, mute);
    y -= 6; page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.6, color: line }); y -= 13;
  };
  head();
  const multiRate = T.taxes.length > 1;
  T.lines.forEach((l) => {
    const desc = wrap(l.description + (multiRate ? ` (USt ${String(l.rate).replace(".", ",")} %)` : ""), cols.qty - cols.desc - 40);
    if (y - desc.length * 12 < 110) { newPage(); head(); }
    text(String(l.pos), cols.pos, y); desc.forEach((s, k) => text(s, cols.desc, y - k * 12));
    right(qty(l.qty), cols.qty, y); text(unitLabel(l.unit), cols.unit, y); right(eur(l.unit_price), cols.price, y); right(eur(l.net), cols.net, y);
    y -= desc.length * 12 + 5;
  });
  page.drawLine({ start: { x: L, y: y + 6 }, end: { x: R, y: y + 6 }, thickness: 0.6, color: line });
  if (y < 190) newPage();
  y -= 10;
  const sumRow = (k, v, bold) => { text(k, 360, y, bold ? 11 : 9.5, bold ? B : F); right(v, R, y, bold ? 11 : 9.5, bold ? B : F); y -= bold ? 18 : 14; };
  sumRow("Summe netto", eur(T.subtotal));
  T.taxes.forEach((t) => sumRow(t.cat === "S" ? `zzgl. USt ${String(t.rate).replace(".", ",")} % auf ${eur(t.base)}` : t.cat === "E" ? "USt (§ 19 UStG)" : t.cat === "AE" ? "USt (§ 13b UStG)" : "USt 0 %", eur(t.tax)));
  page.drawLine({ start: { x: 360, y: y + 9 }, end: { x: R, y: y + 9 }, thickness: 0.6, color: line });
  y -= 4; sumRow(credit ? "Korrekturbetrag" : "Rechnungsbetrag", eur(T.total), true);
  y -= 8;
  const notes = [];
  if (doc.vat_mode === "klein") notes.push(NOTE_KLEIN);
  if (doc.vat_mode === "rc") notes.push(`${NOTE_RC}${buyer.vat_id ? ` USt-IdNr. des Leistungsempfängers: ${buyer.vat_id}.` : ""}`);
  if (!credit) notes.push(doc.due_date ? `Bitte überweisen Sie den Betrag bis zum ${dmy(doc.due_date)} unter Angabe der Rechnungsnummer ${doc.number}${seller.iban ? ` auf das Konto IBAN ${seller.iban}${seller.bic ? `, BIC ${seller.bic}` : ""}` : ""}.` : "Zahlbar sofort ohne Abzug.");
  else notes.push("Der Betrag wird erstattet bzw. mit offenen Rechnungen verrechnet.");
  if (doc.notes) notes.push(doc.notes);
  notes.forEach((s) => wrap(s, R - L, 9).forEach((ln) => { if (y < 80) newPage(); text(ln, L, y, 9); y -= 12; }));
  y -= 6; if (y > 80) text("Diese Rechnung enthält eine elektronische Rechnung (ZUGFeRD / Factur-X, EN 16931) als eingebettete XML-Datei.", L, y, 7, F, mute);

  const pages = pdf.getPages();
  if (pages.length > 1) pages.forEach((pg, i) => { page = pg; right(`Seite ${i + 1} von ${pages.length}`, R, 70, 7.5, F, mute); });
  // E-Rechnung einbetten (Factur-X: factur-x.xml, AFRelationship Alternative)
  await pdf.attach(new TextEncoder().encode(xml), "factur-x.xml", {
    mimeType: "text/xml", description: "Factur-X / ZUGFeRD invoice (EN 16931)", creationDate: now, modificationDate: now, afRelationship: AFRelationship.Alternative,
  });
  // Metadaten (Info + XMP gleichlautend), Ausgabeprofil sRGB, Datei-ID
  const author = seller.legal_name || "Dienstigo";
  pdf.setTitle(title, { showInWindowTitleBar: true }); pdf.setAuthor(author); pdf.setCreator("Dienstigo"); pdf.setProducer("Dienstigo");
  pdf.setCreationDate(now); pdf.setModificationDate(now); pdf.setLanguage("de-DE");
  const ctx = pdf.context;
  const meta2 = ctx.stream(new TextEncoder().encode(xmp({ title, author, created: now })), { Type: "Metadata", Subtype: "XML" });
  pdf.catalog.set(PDFName.of("Metadata"), ctx.register(meta2));
  const icc = ctx.stream(new Uint8Array(assets.icc), { N: 3 });
  const oi = ctx.obj({ Type: "OutputIntent", S: "GTS_PDFA1", OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"), Info: PDFString.of("sRGB IEC61966-2.1"), DestOutputProfile: ctx.register(icc) });
  pdf.catalog.set(PDFName.of("OutputIntents"), ctx.obj([ctx.register(oi)]));
  const idBytes = new Uint8Array(16); globalThis.crypto.getRandomValues(idBytes);
  const id = PDFHexString.of(Array.from(idBytes, (b) => b.toString(16).padStart(2, "0")).join(""));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
  return pdf.save({ useObjectStreams: false });
}
