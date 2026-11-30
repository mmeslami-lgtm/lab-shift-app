// Gulf Accounting (30.11.2026) – Rechenregeln, Formate und Druck (Rechnung, Gehaltszettel) für Firmen in den Golfstaaten.
// Erste Version für die VAE: MwSt 5 %, Steuerrechnung nach FTA, Form 201, Gehalt fest im Monat (WPS), Gratuity,
// E-Rechnung (Peppol PINT AE) als XML-Datei für den Accredited Service Provider (ASP).
// Hinweis: keine Steuer- oder Rechtsberatung – die Zahlen ersetzen nicht die Prüfung durch Steuerberater/Wirtschaftsprüfer.

export const GULF = ["AE", "SA", "OM", "BH", "QA", "KW"];
export const GULF_VAT = { AE: 5, SA: 15, OM: 5, BH: 10, QA: 0, KW: 0 }; // Standardsatz (Stand Nov. 2026)
export const EMIRATES = [
  ["AZ", "Abu Dhabi", "أبوظبي"], ["DU", "Dubai", "دبي"], ["SH", "Sharjah", "الشارقة"], ["AJ", "Ajman", "عجمان"],
  ["UQ", "Umm Al Quwain", "أم القيوين"], ["RK", "Ras Al Khaimah", "رأس الخيمة"], ["FU", "Fujairah", "الفجيرة"],
];
export const emirateName = (c) => (EMIRATES.find((e) => e[0] === c) || [null, ""])[1];
// MwSt-Kategorien je Position (FTA / UNCL5305)
export const VAT_CATS = [["S", "Standard"], ["Z", "Nullsatz (0 %)"], ["E", "Steuerbefreit"], ["O", "Nicht steuerbar"]];
export const EXPENSE_CATS = [
  ["rent", "Miete"], ["utilities", "Strom, Wasser, Internet"], ["office", "Büro & Material"], ["it", "IT & Software"],
  ["travel", "Reisen"], ["fuel", "Fahrzeug & Kraftstoff"], ["marketing", "Werbung"], ["professional", "Beratung & Prüfung"],
  ["insurance", "Versicherung"], ["visa", "Visa & Arbeitserlaubnis"], ["bank", "Bankgebühren"], ["maintenance", "Wartung & Reparatur"],
  ["materials", "Waren & Material"], ["entertainment", "Bewirtung"], ["other", "Sonstiges"],
];
export const PAY_METHODS = [["bank", "Überweisung"], ["cash", "Bar"], ["card", "Karte"], ["cheque", "Scheck"], ["other", "Sonstiges"]];

export const r2 = (x) => Math.round((Number(x) || 0) * 100 + Number.EPSILON * 100) / 100;
export const num = (v) => { const n = Number(String(v ?? "").replace(/,/g, ".")); return Number.isFinite(n) ? n : 0; };
export function money(n, cur = "AED") {
  const v = r2(n);
  return `${cur} ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const ymd = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

// ---------- Belege ----------
export function lineCalc(l) {
  const net = r2(num(l.qty) * num(l.unit_price) * (1 - num(l.discount_pct) / 100));
  const vat = l.vat_cat === "S" ? r2(net * num(l.vat_rate) / 100) : 0;
  return { net, vat };
}
export function docTotals(lines) {
  let subtotal = 0, vat = 0;
  (lines || []).forEach((l) => { const c = lineCalc(l); subtotal += c.net; vat += c.vat; });
  return { subtotal: r2(subtotal), vat_total: r2(vat), total: r2(subtotal + vat) };
}
// Status für die Anzeige: Entwurf, offen, fällig in x Tagen, überfällig, bezahlt, storniert
export function docState(doc, today = isoToday()) {
  if (doc.status === "draft") return { key: "draft", label: "Entwurf", tone: "slate" };
  if (doc.status === "void") return { key: "void", label: "Ungültig", tone: "slate" };
  if (doc.kind !== "invoice") return { key: "issued", label: doc.kind === "quote" ? "Angebot" : "Ausgestellt", tone: "sky" };
  if (doc.status === "paid" || num(doc.paid) >= num(doc.total)) return { key: "paid", label: "Bezahlt", tone: "emerald" };
  const due = doc.due_date || doc.issue_date;
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  if (days < 0) return { key: "overdue", label: "Überfällig", days: -days, tone: "rose" };
  return { key: "open", label: "Offen", days, tone: days <= 7 ? "amber" : "sky" };
}
export const balanceOf = (doc) => r2(num(doc.total) - num(doc.paid));
export const toAed = (amount, doc) => r2(num(amount) * (doc && doc.currency !== "AED" ? num(doc.fx_rate) || 1 : 1));

// ---------- Gehalt (VAE, Federal Decree-Law 33/2021; Stundensatz nach MOHRE: Grundgehalt ÷ 30 ÷ 8) ----------
export const hourlyRate = (basic) => num(basic) / 30 / 8;
export function calcSlip(s) {
  const fixed = num(s.basic) + num(s.housing) + num(s.transport) + num(s.other_allow);
  const h = hourlyRate(s.basic);
  const ot = s.overtime_eligible === false ? 0 : r2(h * 1.25 * num(s.ot_hours) + h * 1.5 * num(s.ot_night_hours)); // +25 % / +50 % (22–4 Uhr)
  const unpaid = r2(fixed / 30 * num(s.unpaid_days));
  const gross = r2(fixed + ot + num(s.bonus));
  const net = r2(gross - unpaid - num(s.other_deduction));
  return { fixed: r2(fixed), ot_amount: ot, unpaid_amount: unpaid, gross, net };
}
// Abfindung (End-of-Service Gratuity): ab 1 Jahr; je Jahr 21 Tage Grundgehalt (Jahre 1–5), danach 30 Tage; höchstens 2 Jahresgehälter
export function serviceYears(joinIso, untilIso) {
  if (!joinIso) return 0;
  return Math.max(0, (Date.parse(`${untilIso}T12:00:00Z`) - Date.parse(`${joinIso}T12:00:00Z`)) / (365 * 86400000));
}
export function gratuity(basic, joinIso, untilIso) {
  const y = serviceYears(joinIso, untilIso);
  if (y < 1) return 0;
  const day = num(basic) / 30;
  const v = day * 21 * Math.min(y, 5) + day * 30 * Math.max(0, y - 5);
  return r2(Math.min(v, num(basic) * 24));
}
// Rückstellung je Monat (für Buchhaltung und Kosten): 21 bzw. 30 Tage pro Jahr ÷ 12
export function gratuityAccrual(basic, joinIso, untilIso) {
  if (!joinIso || num(basic) <= 0) return 0;
  const y = serviceYears(joinIso, untilIso);
  return r2(num(basic) / 30 * (y < 5 ? 21 : 30) / 12);
}
export const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // m = 1..12

// ---------- WPS: Salary Information File (SIF) ----------
// EDR = je Person, SCR = Kontrollsatz. Bitte vor dem ersten Upload mit der Bank / dem Agenten abgleichen.
export function buildSif({ employerId, routing, year, month, rows, now = new Date() }) {
  const pad = (n, l = 2) => String(n).padStart(l, "0");
  const start = `${year}-${pad(month)}-01`, end = lastDayOf(year, month);
  const days = Number(end.slice(8, 10));
  const lines = []; let total = 0;
  rows.forEach((r) => {
    const variable = r2(num(r.ot_amount) + num(r.bonus));
    const fixed = r2(Math.max(0, num(r.net) - variable));
    total += fixed + variable;
    lines.push(["EDR", r.mol_id || "", r.routing || "", r.iban || "", start, end, days, fixed.toFixed(2), variable.toFixed(2), Math.round(num(r.unpaid_days))].join(","));
  });
  const created = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  lines.push(["SCR", employerId || "", routing || "", created, `${pad(now.getHours())}${pad(now.getMinutes())}`, `${pad(month)}${year}`, rows.length, r2(total).toFixed(2), "AED", `SAL${year}${pad(month)}`].join(","));
  const stamp = `${String(now.getFullYear()).slice(2)}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return { name: `${employerId || "EMPLOYER"}${stamp}.SIF`, text: lines.join("\r\n") + "\r\n", total: r2(total) };
}
export function sifProblems(rows, employerId, routing) {
  const out = [];
  if (!/^[0-9]{13}$/.test(employerId || "")) out.push("Employer ID (13 Ziffern) fehlt – Einstellungen › WPS.");
  if (!/^[0-9]{9}$/.test(routing || "")) out.push("Routing Code der Firma (9 Ziffern) fehlt – Einstellungen › WPS.");
  rows.forEach((r) => {
    const miss = [!/^[0-9]{14}$/.test(r.mol_id || "") && "MOHRE Personal ID", !/^[0-9]{9}$/.test(r.routing || "") && "Routing Code", !r.iban && "IBAN"].filter(Boolean);
    if (miss.length) out.push(`${r.name}: ${miss.join(", ")}`);
  });
  return out;
}

// ---------- E-Rechnung: Peppol PINT AE (UBL 2.1) – Datei für den ASP ----------
const xe = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function buildUbl({ doc, lines, seller, buyer }) {
  const credit = doc.kind === "credit";
  const root = credit ? "CreditNote" : "Invoice";
  const cur = doc.currency || "AED";
  const a = (n) => r2(n).toFixed(2);
  const groups = {};
  lines.forEach((l) => { const c = lineCalc(l); const k = `${l.vat_cat}|${l.vat_cat === "S" ? num(l.vat_rate) : 0}`; groups[k] = groups[k] || { cat: l.vat_cat, rate: l.vat_cat === "S" ? num(l.vat_rate) : 0, net: 0, vat: 0 }; groups[k].net += c.net; groups[k].vat += c.vat; });
  const t = docTotals(lines);
  const party = (p, tag) => `
  <cac:${tag}>
    <cac:Party>
      ${p.peppol ? `<cbc:EndpointID schemeID="0235">${xe(p.peppol)}</cbc:EndpointID>` : ""}
      <cac:PostalAddress><cbc:StreetName>${xe(p.address)}</cbc:StreetName>${p.emirate ? `<cbc:CountrySubentity>${xe(p.emirate)}</cbc:CountrySubentity>` : ""}<cac:Country><cbc:IdentificationCode>${xe(p.country || "AE")}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
      ${p.trn ? `<cac:PartyTaxScheme><cbc:CompanyID>${xe(p.trn)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ""}
      <cac:PartyLegalEntity><cbc:RegistrationName>${xe(p.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:${tag}>`;
  const lineTag = credit ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = credit ? "CreditedQuantity" : "InvoicedQuantity";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Dienstigo Gulf Accounting – Peppol PINT AE (UBL 2.1). Vor dem Versand prüft und ergänzt der Accredited Service Provider (ASP) die Datei. -->
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:peppol:pint:billing-1@ae-1</cbc:CustomizationID>
  <cbc:ProfileID>urn:peppol:bis:billing</cbc:ProfileID>
  <cbc:ID>${xe(doc.number)}</cbc:ID>
  <cbc:UUID>${xe(doc.einv_uuid)}</cbc:UUID>
  <cbc:IssueDate>${xe(doc.issue_date)}</cbc:IssueDate>
  ${!credit && doc.due_date ? `<cbc:DueDate>${xe(doc.due_date)}</cbc:DueDate>` : ""}
  <cbc:${credit ? "CreditNoteTypeCode" : "InvoiceTypeCode"}>${credit ? "381" : "380"}</cbc:${credit ? "CreditNoteTypeCode" : "InvoiceTypeCode"}>
  <cbc:DocumentCurrencyCode>${xe(cur)}</cbc:DocumentCurrencyCode>
  ${cur !== "AED" ? "<cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>" : ""}
  ${doc.ref_number ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${xe(doc.ref_number)}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>` : ""}${party(seller, "AccountingSupplierParty")}${party(buyer, "AccountingCustomerParty")}
  ${doc.supply_date ? `<cac:Delivery><cbc:ActualDeliveryDate>${xe(doc.supply_date)}</cbc:ActualDeliveryDate></cac:Delivery>` : ""}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${xe(cur)}">${a(t.vat_total)}</cbc:TaxAmount>${Object.values(groups).map((g) => `
    <cac:TaxSubtotal><cbc:TaxableAmount currencyID="${xe(cur)}">${a(g.net)}</cbc:TaxableAmount><cbc:TaxAmount currencyID="${xe(cur)}">${a(g.vat)}</cbc:TaxAmount><cac:TaxCategory><cbc:ID>${g.cat}</cbc:ID><cbc:Percent>${g.rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`).join("")}
  </cac:TaxTotal>
  ${cur !== "AED" ? `<cac:TaxTotal><cbc:TaxAmount currencyID="AED">${a(toAed(t.vat_total, doc))}</cbc:TaxAmount></cac:TaxTotal>` : ""}
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${xe(cur)}">${a(t.subtotal)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${xe(cur)}">${a(t.subtotal)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${xe(cur)}">${a(t.total)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${xe(cur)}">${a(t.total)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${lines.map((l, i) => { const c = lineCalc(l); return `
  <cac:${lineTag}>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:${qtyTag} unitCode="C62">${num(l.qty)}</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="${xe(cur)}">${a(c.net)}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>${xe(l.description)}</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>${l.vat_cat}</cbc:ID><cbc:Percent>${l.vat_cat === "S" ? num(l.vat_rate) : 0}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${xe(cur)}">${r2(num(l.unit_price) * (1 - num(l.discount_pct) / 100)).toFixed(2)}</cbc:PriceAmount></cac:Price>
  </cac:${lineTag}>`; }).join("")}
</${root}>
`;
}

// ---------- MwSt-Erklärung VAE (Form 201) für einen Zeitraum ----------
// Grundlage: Ausstellungsdatum der Rechnung/Gutschrift (vereinfachter Steuerzeitpunkt), Beträge in AED.
export function vatReturn({ docs, linesByDoc, expenses, from, to, defaultEmirate }) {
  const box1 = Object.fromEntries(EMIRATES.map((e) => [e[0], { amount: 0, vat: 0 }]));
  let zero = 0, exempt = 0; const rcSupplies = { amount: 0, vat: 0 }, inputs = { amount: 0, vat: 0 }, rcInputs = { amount: 0, vat: 0 };
  docs.filter((d) => d.kind !== "quote" && d.status !== "draft" && d.issue_date >= from && d.issue_date <= to).forEach((d) => {
    const sign = d.kind === "credit" ? -1 : 1;
    const em = d.place_emirate || defaultEmirate || "DU";
    (linesByDoc[d.id] || []).forEach((l) => {
      const c = lineCalc(l); const net = toAed(c.net, d) * sign, vat = toAed(c.vat, d) * sign;
      if (l.vat_cat === "S") { if (d.reverse_charge) { /* B2B reverse charge: Käufer meldet */ } else { box1[em].amount += net; box1[em].vat += vat; } }
      else if (l.vat_cat === "Z") zero += net;
      else if (l.vat_cat === "E") exempt += net;
    });
  });
  expenses.filter((e) => e.exp_date >= from && e.exp_date <= to).forEach((e) => {
    if (e.reverse_charge) { const v = r2(num(e.net) * 0.05); rcSupplies.amount += num(e.net); rcSupplies.vat += v; if (e.vat_recoverable) { rcInputs.amount += num(e.net); rcInputs.vat += v; } }
    else if (e.vat_recoverable && num(e.vat) > 0) { inputs.amount += num(e.net); inputs.vat += num(e.vat); }
  });
  const outAmount = Object.values(box1).reduce((a, b) => a + b.amount, 0) + rcSupplies.amount + zero + exempt;
  const outVat = Object.values(box1).reduce((a, b) => a + b.vat, 0) + rcSupplies.vat;
  const fix = (o) => ({ amount: r2(o.amount), vat: r2(o.vat) });
  return {
    box1: Object.fromEntries(Object.entries(box1).map(([k, v]) => [k, fix(v)])), box3: fix(rcSupplies), box4: r2(zero), box5: r2(exempt),
    box8: { amount: r2(outAmount), vat: r2(outVat) }, box9: fix(inputs), box10: fix(rcInputs),
    box11: fix({ amount: inputs.amount + rcInputs.amount, vat: inputs.vat + rcInputs.vat }),
    box12: r2(outVat), box13: r2(inputs.vat + rcInputs.vat), box14: r2(outVat - inputs.vat - rcInputs.vat),
  };
}
export const quarterOf = (iso) => { const m = Number(iso.slice(5, 7)); const y = Number(iso.slice(0, 4)); const q = Math.ceil(m / 3); return { y, q, from: `${y}-${String((q - 1) * 3 + 1).padStart(2, "0")}-01`, to: lastDayOf(y, q * 3) }; };

// ---------- Doppelte Buchführung (aus den Belegen abgeleitet) ----------
const ACC = { ar: "1100 Accounts receivable", bank: "1000 Bank", vin: "1400 VAT input", vout: "2200 VAT output", ap: "2100 Accounts payable", rev: "4000 Revenue", sal: "6000 Salaries", grat: "6100 End-of-service gratuity", gratp: "2500 Gratuity provision", dedu: "2300 Payroll deductions" };
export function journal({ docs, linesByDoc, payments, expenses, payruns, payslips }) {
  const out = [];
  const add = (date, ref, memo, rows) => rows.filter((r) => r2(r[1]) || r2(r[2])).forEach(([acc, dr, cr]) => out.push({ date, ref, memo, account: acc, debit: r2(dr), credit: r2(cr) }));
  docs.filter((d) => d.kind !== "quote" && d.status !== "draft").forEach((d) => {
    const t = docTotals(linesByDoc[d.id] || []); const sub = toAed(t.subtotal, d), vat = toAed(t.vat_total, d), tot = r2(sub + vat);
    if (d.kind === "invoice") add(d.issue_date, d.number, "Invoice", [[ACC.ar, tot, 0], [ACC.rev, 0, sub], [ACC.vout, 0, vat]]);
    else add(d.issue_date, d.number, "Credit note", [[ACC.rev, sub, 0], [ACC.vout, vat, 0], [ACC.ar, 0, tot]]);
  });
  payments.forEach((p) => { const d = docs.find((x) => x.id === p.doc_id); const a = toAed(p.amount, d); add(p.pay_date, d ? d.number : "", "Payment received", [[ACC.bank, a, 0], [ACC.ar, 0, a]]); });
  expenses.forEach((e) => {
    const cat = (EXPENSE_CATS.find((c) => c[0] === e.category) || [0, e.category])[1];
    const rec = e.vat_recoverable ? num(e.vat) : 0;
    add(e.exp_date, e.ref_no || "", `Expense: ${cat}`, [[`6500 ${cat}`, num(e.net) + (e.vat_recoverable ? 0 : num(e.vat)), 0], [ACC.vin, rec, 0], [ACC.bank, 0, num(e.total)]]);
  });
  payruns.filter((r) => r.status === "final").forEach((r) => {
    const sl = payslips.filter((s) => s.payrun_id === r.id);
    const gross = sl.reduce((a, s) => a + num(s.gross) - num(s.unpaid_amount), 0), net = sl.reduce((a, s) => a + num(s.net), 0), ded = sl.reduce((a, s) => a + num(s.other_deduction), 0), gr = sl.reduce((a, s) => a + num(s.gratuity_accrual), 0);
    const date = lastDayOf(r.year, r.month);
    add(date, `PAY-${r.year}-${String(r.month).padStart(2, "0")}`, "Payroll", [[ACC.sal, gross, 0], [ACC.bank, 0, net], [ACC.dedu, 0, ded]]);
    add(date, `PAY-${r.year}-${String(r.month).padStart(2, "0")}`, "Gratuity provision", [[ACC.grat, gr, 0], [ACC.gratp, 0, gr]]);
  });
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function csvDownload(name, head, rows) {
  const q = (v) => { const s = String(v ?? ""); return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(["﻿" + [head.map(q).join(";"), ...rows.map((r) => r.map(q).join(";"))].join("\r\n")], { type: "text/csv;charset=utf-8" });
  fileDownload(name, blob);
}
export function fileDownload(name, blobOrText, type = "application/octet-stream") {
  const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ---------- Druck: Steuerrechnung (Englisch + Arabisch) ----------
const AR = {
  invoice: "فاتورة ضريبية", credit: "إشعار دائن ضريبي", quote: "عرض سعر", no: "الرقم", date: "التاريخ", supply: "تاريخ التوريد", due: "تاريخ الاستحقاق",
  trn: "الرقم الضريبي", billTo: "فاتورة إلى", desc: "الوصف", qty: "الكمية", price: "سعر الوحدة", disc: "الخصم", rate: "نسبة الضريبة", vat: "مبلغ الضريبة",
  amount: "المبلغ", sub: "المجموع غير شامل الضريبة", vatTotal: "إجمالي الضريبة", total: "الإجمالي شامل الضريبة", paid: "المبلغ المدفوع", bal: "الرصيد المستحق",
  bank: "التفاصيل المصرفية", rc: "آلية الاحتساب العكسي", ref: "الفاتورة الأصلية", aed: "بالدرهم الإماراتي", generated: "هذا مستند صادر إلكترونياً",
  payslip: "قسيمة الراتب", employee: "الموظف", job: "المسمى الوظيفي", month: "الشهر", basic: "الراتب الأساسي", housing: "بدل السكن", transport: "بدل المواصلات",
  other: "بدلات أخرى", ot: "العمل الإضافي", bonus: "مكافأة", unpaid: "إجازة بدون راتب", ded: "استقطاعات أخرى", gross: "إجمالي الراتب", net: "صافي الراتب", earnings: "المستحقات", deductions: "الاستقطاعات",
};
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const bi = (en, ar) => `<span>${esc(en)}</span> <span class="ar" dir="rtl" lang="ar">${esc(ar)}</span>`;
const CSS = `*{box-sizing:border-box}body{font-family:system-ui,-apple-system,"Segoe UI",Tahoma,Arial,sans-serif;color:#1B2433;margin:0;padding:28px;font-size:12.5px}
.ar{font-family:Tahoma,"Geeza Pro","Noto Naskh Arabic",Arial,sans-serif;color:#475569}h1{font-size:22px;margin:0 0 2px}table{width:100%;border-collapse:collapse}
th{background:#F1F5F9;text-align:left;font-weight:600;font-size:11px;padding:6px;border-bottom:1px solid #CBD5E1}td{padding:6px;border-bottom:1px solid #E2E8F0;vertical-align:top}
.r{text-align:right}.box{border:1px solid #CBD5E1;border-radius:8px;padding:10px}.muted{color:#64748B}.tot td{border:0;padding:3px 6px}.big td{font-size:15px;font-weight:700;border-top:2px solid #1B2433}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:14px 0}.page{page-break-after:always}.page:last-child{page-break-after:auto}@media print{body{padding:12mm}button{display:none}}`;
export function invoiceHtml({ doc, lines, seller, buyer, lh, refNumber }) {
  const cur = doc.currency || "AED";
  const t = docTotals(lines);
  const title = doc.kind === "credit" ? ["Tax Credit Note", AR.credit] : doc.kind === "quote" ? ["Quotation", AR.quote] : seller.vatRegistered === false ? ["Invoice", "فاتورة"] : ["Tax Invoice", AR.invoice];
  const row = (l) => { const c = lineCalc(l); return `<tr><td>${esc(l.description)}</td><td class="r">${num(l.qty)}${l.unit ? ` ${esc(l.unit)}` : ""}</td><td class="r">${r2(l.unit_price).toFixed(2)}</td><td class="r">${num(l.discount_pct) ? `${num(l.discount_pct)}%` : "–"}</td><td class="r">${l.vat_cat === "S" ? `${num(l.vat_rate)}%` : l.vat_cat === "Z" ? "0%" : l.vat_cat === "E" ? "Exempt" : "Out of scope"}</td><td class="r">${c.vat.toFixed(2)}</td><td class="r">${(c.net + c.vat).toFixed(2)}</td></tr>`; };
  const aedNote = cur !== "AED" ? `<tr><td colspan="2" class="muted">Exchange rate 1 ${esc(cur)} = ${num(doc.fx_rate)} AED · VAT in AED ${bi("", AR.aed)}: <b>${money(toAed(t.vat_total, doc))}</b> · Total in AED: <b>${money(toAed(t.total, doc))}</b></td></tr>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.number || "Draft")}</title><style>${CSS}</style></head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px">
  <div>${lh && lh.logo ? `<img src="${lh.logo}" alt="" style="max-height:60px;max-width:220px;margin-bottom:6px"><br>` : ""}<b style="font-size:15px">${esc(seller.name)}</b>${seller.nameAr ? `<div class="ar" dir="rtl">${esc(seller.nameAr)}</div>` : ""}
    <div class="muted">${esc(seller.address)}</div>${seller.addressAr ? `<div class="ar" dir="rtl">${esc(seller.addressAr)}</div>` : ""}${seller.trn ? `<div>${bi("TRN", AR.trn)}: <b>${esc(seller.trn)}</b></div>` : ""}${lh && (lh.phone || lh.email) ? `<div class="muted">${esc([lh.phone, lh.email].filter(Boolean).join(" · "))}</div>` : ""}</div>
  <div style="text-align:right"><h1>${esc(title[0])}</h1><div class="ar" dir="rtl" style="font-size:18px">${esc(title[1])}</div>${doc.status === "draft" ? '<div style="color:#B91C1C;font-weight:700">DRAFT – not valid</div>' : ""}${doc.status === "void" ? '<div style="color:#B91C1C;font-weight:700">VOID</div>' : ""}</div>
</div>
<div class="grid">
  <div class="box"><div class="muted">${bi("Bill to", AR.billTo)}</div><b>${esc(buyer.name)}</b>${buyer.nameAr ? `<div class="ar" dir="rtl">${esc(buyer.nameAr)}</div>` : ""}<div>${esc(buyer.address)}</div>${buyer.trn ? `<div>${bi("TRN", AR.trn)}: <b>${esc(buyer.trn)}</b></div>` : ""}</div>
  <div class="box"><table class="tot"><tr><td>${doc.kind === "quote" ? bi("Quotation no.", "رقم العرض") : doc.kind === "credit" ? bi("Credit note no.", "رقم الإشعار") : bi("Invoice no.", "رقم الفاتورة")}</td><td class="r"><b>${esc(doc.number || "—")}</b></td></tr>
    <tr><td>${bi("Date", AR.date)}</td><td class="r">${ymd(doc.issue_date)}</td></tr>${doc.supply_date && doc.supply_date !== doc.issue_date ? `<tr><td>${bi("Date of supply", AR.supply)}</td><td class="r">${ymd(doc.supply_date)}</td></tr>` : ""}
    ${doc.kind === "invoice" && doc.due_date ? `<tr><td>${bi("Due date", AR.due)}</td><td class="r">${ymd(doc.due_date)}</td></tr>` : ""}${refNumber ? `<tr><td>${bi("Original invoice", AR.ref)}</td><td class="r">${esc(refNumber)}</td></tr>` : ""}</table></div>
</div>
<table><thead><tr><th>${bi("Description", AR.desc)}</th><th class="r">${bi("Qty", AR.qty)}</th><th class="r">${bi("Unit price", AR.price)}</th><th class="r">${bi("Discount", AR.disc)}</th><th class="r">${bi("VAT %", AR.rate)}</th><th class="r">${bi("VAT", AR.vat)}</th><th class="r">${bi(`Amount (${cur})`, AR.amount)}</th></tr></thead><tbody>${lines.map(row).join("")}</tbody></table>
<div style="display:flex;justify-content:flex-end;margin-top:10px"><table class="tot" style="width:auto;min-width:320px">
  <tr><td>${bi("Subtotal excl. VAT", AR.sub)}</td><td class="r">${money(t.subtotal, cur)}</td></tr><tr><td>${bi("Total VAT", AR.vatTotal)}</td><td class="r">${money(t.vat_total, cur)}</td></tr>
  <tr class="big"><td>${bi("Total incl. VAT", AR.total)}</td><td class="r">${money(t.total, cur)}</td></tr>
  ${doc.kind === "invoice" && num(doc.paid) > 0 ? `<tr><td>${bi("Amount paid", AR.paid)}</td><td class="r">${money(doc.paid, cur)}</td></tr><tr><td><b>${bi("Balance due", AR.bal)}</b></td><td class="r"><b>${money(balanceOf(doc), cur)}</b></td></tr>` : ""}
</table></div>
<table style="margin-top:6px">${aedNote}</table>
${doc.reverse_charge ? `<p><b>${bi("Reverse charge: VAT to be accounted for by the recipient.", AR.rc)}</b></p>` : ""}
${doc.notes ? `<p>${esc(doc.notes).replace(/\n/g, "<br>")}</p>` : ""}
${seller.iban && doc.kind === "invoice" ? `<div class="box" style="margin-top:12px"><div class="muted">${bi("Bank details", AR.bank)}</div>${esc(seller.bank || "")} · IBAN <b>${esc(seller.iban)}</b>${seller.swift ? ` · SWIFT ${esc(seller.swift)}` : ""}</div>` : ""}
${seller.note ? `<p class="muted">${esc(seller.note)}</p>` : ""}
<p class="muted" style="margin-top:18px;font-size:10.5px">${bi("This is a computer generated document.", AR.generated)}${doc.einv_uuid && doc.status !== "draft" ? ` · UUID ${esc(doc.einv_uuid)}` : ""}</p>
<button onclick="window.print()" style="margin-top:12px;padding:8px 14px">Print / PDF</button>
</body></html>`;
}

// ---------- Druck: Gehaltszettel (eine Seite je Person) ----------
export function payslipsHtml({ slips, seller, lh, year, month, profiles }) {
  const mName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const page = (s) => {
    const p = (profiles || {})[s.staff_id] || {};
    const r = (en, ar, v) => (num(v) ? `<tr><td>${bi(en, ar)}</td><td class="r">${r2(v).toFixed(2)}</td></tr>` : "");
    return `<div class="page">
<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px"><div>${lh && lh.logo ? `<img src="${lh.logo}" alt="" style="max-height:50px;max-width:200px"><br>` : ""}<b>${esc(seller.name)}</b><div class="muted">${esc(seller.address)}</div></div>
<div style="text-align:right"><h1>Payslip</h1><div class="ar" dir="rtl" style="font-size:17px">${AR.payslip}</div><div>${bi(mName, AR.month)}</div></div></div>
<div class="grid"><div class="box">${bi("Employee", AR.employee)}<br><b>${esc(s.name)}</b>${p.job_title ? `<div>${bi(p.job_title, AR.job)}</div>` : ""}</div>
<div class="box" style="font-size:11.5px">${p.mol_id ? `MOHRE ID ${esc(p.mol_id)}<br>` : ""}${p.iban ? `IBAN ${esc(p.iban)}<br>` : ""}${p.join_date ? `Joined ${ymd(p.join_date)}` : ""}</div></div>
<div class="grid"><table><thead><tr><th>${bi("Earnings", AR.earnings)}</th><th class="r">AED</th></tr></thead><tbody>
${r("Basic salary", AR.basic, s.basic)}${r("Housing allowance", AR.housing, s.housing)}${r("Transport allowance", AR.transport, s.transport)}${r("Other allowances", AR.other, s.other_allow)}
${num(s.ot_amount) ? `<tr><td>${bi(`Overtime (${num(s.ot_hours)} h + ${num(s.ot_night_hours)} h night)`, AR.ot)}</td><td class="r">${r2(s.ot_amount).toFixed(2)}</td></tr>` : ""}${r("Bonus", AR.bonus, s.bonus)}
<tr class="big"><td>${bi("Gross salary", AR.gross)}</td><td class="r">${r2(s.gross).toFixed(2)}</td></tr></tbody></table>
<table><thead><tr><th>${bi("Deductions", AR.deductions)}</th><th class="r">AED</th></tr></thead><tbody>
${num(s.unpaid_amount) ? `<tr><td>${bi(`Unpaid leave (${num(s.unpaid_days)} days)`, AR.unpaid)}</td><td class="r">${r2(s.unpaid_amount).toFixed(2)}</td></tr>` : ""}
${num(s.other_deduction) ? `<tr><td>${bi(s.deduction_note || "Other deductions", AR.ded)}</td><td class="r">${r2(s.other_deduction).toFixed(2)}</td></tr>` : ""}
${!num(s.unpaid_amount) && !num(s.other_deduction) ? '<tr><td class="muted">–</td><td></td></tr>' : ""}</tbody></table></div>
<table class="tot" style="width:auto;margin-left:auto;min-width:300px"><tr class="big"><td>${bi("Net salary", AR.net)}</td><td class="r">${money(s.net)}</td></tr></table>
<p class="muted" style="margin-top:24px;font-size:10.5px">${bi("This is a computer generated document.", AR.generated)}</p></div>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>Payslips ${esc(mName)}</title><style>${CSS}</style></head><body>${slips.map(page).join("")}<button onclick="window.print()" style="margin-top:12px;padding:8px 14px">Print / PDF</button></body></html>`;
}
export function openHtml(html) {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}
