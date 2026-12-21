// E-Rechnung für Deutschland (21.12.2026, Skript 100): Summen, Pflichtangaben-Prüfung,
// XRechnung 3.0 (UBL 2.1) und ZUGFeRD/Factur-X EN 16931 (UN/CEFACT CII, für das PDF/A-3).
// Reines JavaScript ohne Abhängigkeiten – läuft im Browser und in Node (Tests).
// Geprüft mit den offiziellen Regeln: EN 16931 (CEN, ConnectingEurope) und XRechnung (KoSIT).

export const r2 = (x) => Math.round((Number(x) || 0) * 100 + Number.EPSILON * 100) / 100;
const n = (v) => { const x = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : 0; };
const f2 = (x) => r2(x).toFixed(2);
const fq = (x) => { const v = Math.round(n(x) * 10000) / 10000; return String(v); }; // Menge: bis 4 Nachkommastellen

// Einheiten (UN/ECE Rec. 20) – Anzeige deutsch
export const UNITS = [
  ["HUR", "Std."], ["H87", "Stück"], ["LS", "Pauschale"], ["DAY", "Tag"], ["KMT", "km"], ["MTK", "m²"], ["C62", "Einheit"],
];
export const unitLabel = (c) => (UNITS.find((u) => u[0] === c) || [c, c])[1];

// Steuer-Modus der Rechnung
//   standard: je Position 19 / 7 / 0 %   · klein: § 19 UStG (keine USt)   · rc: § 13b UStG (Steuerschuldnerschaft des Leistungsempfängers)
export const VAT_MODES = [["standard", "Mit Umsatzsteuer"], ["klein", "Kleinunternehmer (§ 19 UStG)"], ["rc", "Reverse Charge (§ 13b UStG)"]];
export const NOTE_KLEIN = "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.";
export const NOTE_RC = "Steuerschuldnerschaft des Leistungsempfängers (§ 13b UStG).";

function catOf(mode, rate) {
  if (mode === "klein") return { code: "E", rate: 0, reason: NOTE_KLEIN };
  if (mode === "rc") return { code: "AE", rate: 0, reason: NOTE_RC };
  return n(rate) > 0 ? { code: "S", rate: n(rate) } : { code: "Z", rate: 0 };
}

// Summen: Netto je Position gerundet, USt je Steuersatz auf die Summe (EN 16931, BR-CO-14/17)
export function calcDoc(lines, mode) {
  const ls = (lines || []).map((l, i) => {
    const net = r2(n(l.qty) * n(l.unit_price));
    const c = catOf(mode, l.vat_rate);
    return { ...l, pos: i + 1, net, cat: c.code, rate: c.rate, reason: c.reason };
  });
  const groups = {};
  ls.forEach((l) => { const k = `${l.cat}|${l.rate}`; (groups[k] = groups[k] || { cat: l.cat, rate: l.rate, reason: l.reason, base: 0 }).base += l.net; });
  const taxes = Object.values(groups).map((g) => ({ ...g, base: r2(g.base), tax: r2(r2(g.base) * g.rate / 100) }));
  const subtotal = r2(ls.reduce((a, l) => a + l.net, 0));
  const vat = r2(taxes.reduce((a, t) => a + t.tax, 0));
  return { lines: ls, taxes, subtotal, vat, total: r2(subtotal + vat) };
}

// Pflichtangaben (§ 14 UStG + XRechnung) – Liste fehlender Angaben (leer = alles da)
export function missing({ seller = {}, buyer = {}, doc = {}, lines = [] }) {
  const out = [];
  const need = (v, t) => { if (!String(v ?? "").trim()) out.push(t); };
  need(seller.legal_name, "Firma: Name");
  need(seller.street, "Firma: Straße"); need(seller.zip, "Firma: PLZ"); need(seller.city, "Firma: Ort");
  if (!String(seller.vat_id || "").trim() && !String(seller.tax_number || "").trim()) out.push("Firma: USt-IdNr. oder Steuernummer");
  need(seller.contact_name, "Firma: Ansprechpartner"); need(seller.phone, "Firma: Telefon"); need(seller.email, "Firma: E-Mail");
  need(seller.iban, "Firma: IBAN");
  need(buyer.name, "Kunde: Name");
  need(buyer.street, "Kunde: Straße"); need(buyer.zip, "Kunde: PLZ"); need(buyer.city, "Kunde: Ort");
  need(buyer.email, "Kunde: E-Mail (für die E-Rechnung)");
  if (doc.vat_mode === "rc" && !String(buyer.vat_id || "").trim()) out.push("Kunde: USt-IdNr. (nötig bei Reverse Charge)");
  if (!doc.service_from && !doc.service_to) out.push("Leistungsdatum oder -zeitraum");
  if (!lines.length) out.push("Mindestens eine Position");
  lines.forEach((l, i) => { if (!String(l.description || "").trim()) out.push(`Position ${i + 1}: Beschreibung`); });
  return out;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const el = (tag, v, attrs = "") => (v === undefined || v === null || String(v).trim() === "" ? "" : `<${tag}${attrs}>${esc(v)}</${tag}>`);
const d102 = (iso) => String(iso || "").replace(/-/g, "");
const buyerRef = (doc, buyer) => doc.leitweg_id || doc.buyer_reference || buyer.leitweg_id || buyer.buyer_reference || buyer.customer_no || "-";
const payTerm = (doc) => (doc.due_date ? `Zahlbar ohne Abzug bis ${doc.due_date.slice(8, 10)}.${doc.due_date.slice(5, 7)}.${doc.due_date.slice(0, 4)}.` : "Zahlbar sofort ohne Abzug.");
const notesOf = (doc, totals) => {
  const t = [];
  if (doc.notes) t.push(doc.notes);
  if (doc.vat_mode === "klein") t.push(NOTE_KLEIN);
  if (doc.vat_mode === "rc") t.push(NOTE_RC);
  if (doc.kind === "credit" && doc.ref_number) t.push(`Rechnungskorrektur zur Rechnung ${doc.ref_number}.`);
  return t;
};

// ---------- XRechnung 3.0 · UBL 2.1 ----------
export function buildXRechnung({ doc, lines, seller, buyer, currency = "EUR" }) {
  const T = calcDoc(lines, doc.vat_mode);
  const credit = doc.kind === "credit";
  const root = credit ? "CreditNote" : "Invoice";
  const cur = ` currencyID="${currency}"`;
  const addr = (p) => `<cac:PostalAddress>${el("cbc:StreetName", p.street)}${el("cbc:CityName", p.city)}${el("cbc:PostalZone", p.zip)}<cac:Country><cbc:IdentificationCode>${esc(p.country || "DE")}</cbc:IdentificationCode></cac:Country></cac:PostalAddress>`;
  const taxSchemes = (p) => [
    p.vat_id ? `<cac:PartyTaxScheme><cbc:CompanyID>${esc(p.vat_id)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : "",
    p.tax_number ? `<cac:PartyTaxScheme><cbc:CompanyID>${esc(p.tax_number)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>FC</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : "",
  ].join("");
  const cat = (c, rate, reason, tag = "cac:TaxCategory") => `<${tag}><cbc:ID>${c}</cbc:ID><cbc:Percent>${f2(rate)}</cbc:Percent>${tag === "cac:TaxCategory" && reason ? `<cbc:TaxExemptionReason>${esc(reason)}</cbc:TaxExemptionReason>` : ""}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></${tag}>`;
  const x = [];
  x.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  x.push(`<ubl:${root} xmlns:ubl="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`);
  x.push(`<cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0</cbc:CustomizationID>`);
  x.push(`<cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>`);
  x.push(el("cbc:ID", doc.number));
  x.push(el("cbc:IssueDate", doc.issue_date));
  if (!credit) x.push(el("cbc:DueDate", doc.due_date));
  x.push(credit ? `<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>` : `<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>`);
  notesOf(doc, T).forEach((t) => x.push(el("cbc:Note", t)));
  x.push(`<cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>`);
  x.push(el("cbc:BuyerReference", buyerRef(doc, buyer)));
  if (doc.service_from || doc.service_to) x.push(`<cac:InvoicePeriod>${el("cbc:StartDate", doc.service_from || doc.service_to)}${el("cbc:EndDate", doc.service_to || doc.service_from)}</cac:InvoicePeriod>`);
  if (credit && doc.ref_number) x.push(`<cac:BillingReference><cac:InvoiceDocumentReference>${el("cbc:ID", doc.ref_number)}${el("cbc:IssueDate", doc.ref_date)}</cac:InvoiceDocumentReference></cac:BillingReference>`);
  x.push(`<cac:AccountingSupplierParty><cac:Party>${el("cbc:EndpointID", seller.email, ' schemeID="EM"')}<cac:PartyName>${el("cbc:Name", seller.legal_name)}</cac:PartyName>${addr(seller)}${taxSchemes(seller)}<cac:PartyLegalEntity>${el("cbc:RegistrationName", seller.legal_name)}</cac:PartyLegalEntity><cac:Contact>${el("cbc:Name", seller.contact_name)}${el("cbc:Telephone", seller.phone)}${el("cbc:ElectronicMail", seller.email)}</cac:Contact></cac:Party></cac:AccountingSupplierParty>`);
  x.push(`<cac:AccountingCustomerParty><cac:Party>${el("cbc:EndpointID", buyer.email, ' schemeID="EM"')}${addr(buyer)}${buyer.vat_id ? `<cac:PartyTaxScheme><cbc:CompanyID>${esc(buyer.vat_id)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ""}<cac:PartyLegalEntity>${el("cbc:RegistrationName", buyer.name)}</cac:PartyLegalEntity></cac:Party></cac:AccountingCustomerParty>`);
  if (doc.service_to || doc.service_from) x.push(`<cac:Delivery>${el("cbc:ActualDeliveryDate", doc.service_to || doc.service_from)}</cac:Delivery>`);
  if (seller.iban) x.push(`<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>${el("cbc:PaymentID", doc.number)}<cac:PayeeFinancialAccount>${el("cbc:ID", String(seller.iban).replace(/\s+/g, ""))}${el("cbc:Name", seller.account_holder || seller.legal_name)}${seller.bic ? `<cac:FinancialInstitutionBranch>${el("cbc:ID", seller.bic)}</cac:FinancialInstitutionBranch>` : ""}</cac:PayeeFinancialAccount></cac:PaymentMeans>`);
  x.push(`<cac:PaymentTerms>${el("cbc:Note", credit ? "Der Betrag wird erstattet bzw. verrechnet." : payTerm(doc))}</cac:PaymentTerms>`);
  x.push(`<cac:TaxTotal><cbc:TaxAmount${cur}>${f2(T.vat)}</cbc:TaxAmount>${T.taxes.map((t) => `<cac:TaxSubtotal><cbc:TaxableAmount${cur}>${f2(t.base)}</cbc:TaxableAmount><cbc:TaxAmount${cur}>${f2(t.tax)}</cbc:TaxAmount>${cat(t.cat, t.rate, t.reason)}</cac:TaxSubtotal>`).join("")}</cac:TaxTotal>`);
  x.push(`<cac:LegalMonetaryTotal><cbc:LineExtensionAmount${cur}>${f2(T.subtotal)}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount${cur}>${f2(T.subtotal)}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount${cur}>${f2(T.total)}</cbc:TaxInclusiveAmount><cbc:PayableAmount${cur}>${f2(T.total)}</cbc:PayableAmount></cac:LegalMonetaryTotal>`);
  T.lines.forEach((l) => {
    const tag = credit ? "CreditNoteLine" : "InvoiceLine", q = credit ? "CreditedQuantity" : "InvoicedQuantity";
    x.push(`<cac:${tag}><cbc:ID>${l.pos}</cbc:ID><cbc:${q} unitCode="${esc(l.unit || "C62")}">${fq(l.qty)}</cbc:${q}><cbc:LineExtensionAmount${cur}>${f2(l.net)}</cbc:LineExtensionAmount><cac:Item>${el("cbc:Name", String(l.description).slice(0, 200))}${cat(l.cat, l.rate, null, "cac:ClassifiedTaxCategory")}</cac:Item><cac:Price><cbc:PriceAmount${cur}>${f2(l.unit_price)}</cbc:PriceAmount></cac:Price></cac:${tag}>`);
  });
  x.push(`</ubl:${root}>`);
  return x.join("\n");
}

// ---------- ZUGFeRD 2.x / Factur-X · Profil EN 16931 (CII) ----------
export const CII_PROFILE = "urn:cen.eu:en16931:2017";
export function buildCII({ doc, lines, seller, buyer, currency = "EUR" }) {
  const T = calcDoc(lines, doc.vat_mode);
  const credit = doc.kind === "credit";
  const dt = (tag, iso) => (iso ? `<${tag}><udt:DateTimeString format="102">${d102(iso)}</udt:DateTimeString></${tag}>` : "");
  const addr = (p) => `<ram:PostalTradeAddress>${el("ram:PostcodeCode", p.zip)}${el("ram:LineOne", p.street)}${el("ram:CityName", p.city)}<ram:CountryID>${esc(p.country || "DE")}</ram:CountryID></ram:PostalTradeAddress>`;
  const mail = (p) => (p.email ? `<ram:URIUniversalCommunication><ram:URIID schemeID="EM">${esc(p.email)}</ram:URIID></ram:URIUniversalCommunication>` : "");
  const reg = (p) => `${p.tax_number ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">${esc(p.tax_number)}</ram:ID></ram:SpecifiedTaxRegistration>` : ""}${p.vat_id ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${esc(p.vat_id)}</ram:ID></ram:SpecifiedTaxRegistration>` : ""}`;
  const cur = ` currencyID="${currency}"`;
  const x = [];
  x.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  x.push(`<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">`);
  x.push(`<rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${CII_PROFILE}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>`);
  x.push(`<rsm:ExchangedDocument>${el("ram:ID", doc.number)}<ram:TypeCode>${credit ? 381 : 380}</ram:TypeCode>${dt("ram:IssueDateTime", doc.issue_date)}${notesOf(doc, T).map((t) => `<ram:IncludedNote>${el("ram:Content", t)}</ram:IncludedNote>`).join("")}</rsm:ExchangedDocument>`);
  x.push(`<rsm:SupplyChainTradeTransaction>`);
  T.lines.forEach((l) => {
    x.push(`<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>${l.pos}</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct>${el("ram:Name", String(l.description).slice(0, 200))}</ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${f2(l.unit_price)}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${esc(l.unit || "C62")}">${fq(l.qty)}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${l.cat}</ram:CategoryCode><ram:RateApplicablePercent>${f2(l.rate)}</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${f2(l.net)}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>`);
  });
  x.push(`<ram:ApplicableHeaderTradeAgreement>${el("ram:BuyerReference", buyerRef(doc, buyer))}<ram:SellerTradeParty>${el("ram:Name", seller.legal_name)}<ram:DefinedTradeContact>${el("ram:PersonName", seller.contact_name)}${seller.phone ? `<ram:TelephoneUniversalCommunication><ram:CompleteNumber>${esc(seller.phone)}</ram:CompleteNumber></ram:TelephoneUniversalCommunication>` : ""}${seller.email ? `<ram:EmailURIUniversalCommunication><ram:URIID>${esc(seller.email)}</ram:URIID></ram:EmailURIUniversalCommunication>` : ""}</ram:DefinedTradeContact>${addr(seller)}${mail(seller)}${reg(seller)}</ram:SellerTradeParty><ram:BuyerTradeParty>${el("ram:Name", buyer.name)}${addr(buyer)}${mail(buyer)}${buyer.vat_id ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${esc(buyer.vat_id)}</ram:ID></ram:SpecifiedTaxRegistration>` : ""}</ram:BuyerTradeParty></ram:ApplicableHeaderTradeAgreement>`);
  x.push(`<ram:ApplicableHeaderTradeDelivery>${doc.service_to || doc.service_from ? `<ram:ActualDeliverySupplyChainEvent>${dt("ram:OccurrenceDateTime", doc.service_to || doc.service_from)}</ram:ActualDeliverySupplyChainEvent>` : ""}</ram:ApplicableHeaderTradeDelivery>`);
  const pm = seller.iban ? `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount>${el("ram:IBANID", String(seller.iban).replace(/\s+/g, ""))}${el("ram:AccountName", seller.account_holder || seller.legal_name)}</ram:PayeePartyCreditorFinancialAccount>${seller.bic ? `<ram:PayeeSpecifiedCreditorFinancialInstitution>${el("ram:BICID", seller.bic)}</ram:PayeeSpecifiedCreditorFinancialInstitution>` : ""}</ram:SpecifiedTradeSettlementPaymentMeans>` : "";
  const taxes = T.taxes.map((t) => `<ram:ApplicableTradeTax><ram:CalculatedAmount>${f2(t.tax)}</ram:CalculatedAmount><ram:TypeCode>VAT</ram:TypeCode>${t.reason ? el("ram:ExemptionReason", t.reason) : ""}<ram:BasisAmount>${f2(t.base)}</ram:BasisAmount><ram:CategoryCode>${t.cat}</ram:CategoryCode><ram:RateApplicablePercent>${f2(t.rate)}</ram:RateApplicablePercent></ram:ApplicableTradeTax>`).join("");
  const period = doc.service_from || doc.service_to ? `<ram:BillingSpecifiedPeriod>${dt("ram:StartDateTime", doc.service_from || doc.service_to)}${dt("ram:EndDateTime", doc.service_to || doc.service_from)}</ram:BillingSpecifiedPeriod>` : "";
  const terms = `<ram:SpecifiedTradePaymentTerms>${el("ram:Description", credit ? "Der Betrag wird erstattet bzw. verrechnet." : payTerm(doc))}${!credit ? dt("ram:DueDateDateTime", doc.due_date) : ""}</ram:SpecifiedTradePaymentTerms>`;
  const sums = `<ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${f2(T.subtotal)}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${f2(T.subtotal)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount${cur}>${f2(T.vat)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${f2(T.total)}</ram:GrandTotalAmount><ram:DuePayableAmount>${f2(T.total)}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>`;
  const ref = credit && doc.ref_number ? `<ram:InvoiceReferencedDocument>${el("ram:IssuerAssignedID", doc.ref_number)}${doc.ref_date ? `<ram:FormattedIssueDateTime><qdt:DateTimeString format="102">${d102(doc.ref_date)}</qdt:DateTimeString></ram:FormattedIssueDateTime>` : ""}</ram:InvoiceReferencedDocument>` : "";
  x.push(`<ram:ApplicableHeaderTradeSettlement>${el("ram:PaymentReference", doc.number)}<ram:InvoiceCurrencyCode>${currency}</ram:InvoiceCurrencyCode>${pm}${taxes}${period}${terms}${sums}${ref}</ram:ApplicableHeaderTradeSettlement>`);
  x.push(`</rsm:SupplyChainTradeTransaction>`);
  x.push(`</rsm:CrossIndustryInvoice>`);
  return x.join("\n");
}
