// Gulf Accounting (30.11.2026) – Buchhaltung für Firmen in den Golfstaaten (erste Version: VAE).
// Übersicht (Statistik), Rechnungen/Gutschriften/Angebote, Ausgaben mit Beleg, Gehalt mit Gehaltszettel und WPS-Datei,
// Kunden & Lieferanten, MwSt (Form 201) und Körperschaftsteuer-Schätzung, Berichte (GuV, Journal, CSV), E-Rechnung (wählbar),
// Einstellungen. Zugriff: Inhaber und Büro (SQL 74). Rechnen/Drucken: lib/gulfAcc.js.
import { DateField, MonthField } from "./DateFields";
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import PlannerShell from "./PlannerShell";
import { tx } from "../lib/i18n";
import { useLang } from "../lib/useLang";
import { loadLetterhead } from "../lib/letterhead";
import {
  GULF, GULF_VAT, EMIRATES, pension, DED_KINDS, loanState, SALARY_METHODS, cashReceiptsHtml, emirateName, VAT_CATS, EXPENSE_CATS, PAY_METHODS, r2, num, money, rcOf, isoToday, addDays, ymd,
  lineCalc, docTotals, docState, balanceOf, toAed, calcSlip, gratuity, gratuityAccrual, lastDayOf, buildSif, sifProblems,
  buildUbl, vatReturn, quarterOf, journal, csvDownload, fileDownload, invoiceHtml, payslipsHtml, openHtml,
} from "../lib/gulfAcc";
import { LayoutDashboard, FileText, Receipt, Wallet, Users, Percent, BarChart3, Send, Settings, LogOut, Plus, X, Printer, Download, Trash2, Check, MapPin, ClipboardList } from "lucide-react";

const ROLE_LABEL = { owner: "Inhaber", supervisor: "Leitung", office: "Büro", planner: "Schichtplaner", employee: "Mitarbeitende" };
const inpBase = "border border-slate-400 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white";
const inp = `w-full ${inpBase}`;
const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-teal-600 hover:bg-teal-700 text-white`;
const btnLight = `${btn} border border-slate-400 bg-white hover:bg-slate-100 text-slate-800`;
const btnDanger = `${btn} border border-rose-400 bg-white hover:bg-rose-50 text-rose-700`;
const lbl = "block text-xs font-medium text-slate-700 mb-1";
const card = "rounded-xl border border-slate-300 bg-white p-4";
const chip = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap";
const TONE = { slate: "border-slate-400 bg-slate-100 text-slate-800", sky: "border-sky-400 bg-sky-50 text-sky-900", emerald: "border-emerald-400 bg-emerald-50 text-emerald-900", amber: "border-amber-400 bg-amber-50 text-amber-900", rose: "border-rose-400 bg-rose-50 text-rose-900" };
const MOBILE_CSS = `
.ga-only-phone { display: none; }
@media (max-width: 639px) {
  .ga-only-phone { display: flex; }
  .ga-only-desk { display: none !important; }
  .ga-root { padding: 8px 10px calc(84px + env(safe-area-inset-bottom)) !important; }
  .ga-root .dg-side { display: none; }
  .ga-root .dg-shell { padding: 4px 0 0; gap: 0; }
  .ga-root .dg-pagehead h1 { font-size: 22px; }
  .ga-root input, .ga-root select, .ga-root textarea { font-size: 16px !important; }
  .ga-tabbar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 45; display: flex; overflow-x: auto; background: #fff; border-top: 1px solid #DFE4EC; padding-bottom: env(safe-area-inset-bottom); }
  .ga-tabbar button { flex: 1 0 64px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-height: 60px; font-size: 10.5px; color: #5B6577; }
  .ga-tabbar button[aria-current="page"] { color: #243B6B; font-weight: 600; }
}
.ga-tabbar { display: none; }
.ga-tbl th, .ga-tbl td { padding-right: 10px; }
@media (max-width: 639px) { .ga-tabbar { display: flex; } }`;
const errText = (e) => { const m = (e && (e.message || e.error_description)) || String(e || ""); return /acc_|gulf_accounting/.test(m) && /does not exist|schema cache/.test(m) ? tx("Bitte zuerst Skript 74 in Supabase ausführen.") : m; };

function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-0 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-5xl" : "max-w-xl"} min-h-full bg-white shadow-xl sm:min-h-0 sm:rounded-2xl`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-300 bg-white px-5 py-3 sm:rounded-t-2xl">
          <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tx("Schließen")} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
function Msg({ msg }) {
  if (!msg) return null;
  const cls = msg.kind === "ok" ? "bg-emerald-50 text-emerald-800" : msg.kind === "warn" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-800";
  return <div role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm ${cls}`}>{msg.text}</div>;
}
const Field = ({ label, children, className, hint, warn }) => <label className={className}><span className={lbl}>{label}</span>{children}{hint && <span className="mt-0.5 block text-[11px] leading-snug text-slate-500" data-field-hint>{hint}</span>}{warn && <span className="mt-0.5 block text-[11px] leading-snug text-amber-700">{warn}</span>}</label>;
const Stat = ({ label, value, sub, tone }) => (
  <div className="rounded-xl border border-slate-300 bg-slate-50 p-3">
    <div className="text-xs text-slate-600">{label}</div>
    <div className={`text-lg font-semibold ${tone === "rose" ? "text-rose-700" : "text-slate-800"}`}>{value}</div>
    {sub && <div className="text-[11px] text-slate-600">{sub}</div>}
  </div>
);
const StateChip = ({ doc }) => { const s = docState(doc); return <span className={`${chip} ${TONE[s.tone]}`}>{tx(s.label)}{s.key === "overdue" ? ` · ${s.days === 1 ? tx("1 Tag") : tx("{0} Tage", s.days)}` : s.key === "open" && s.days <= 7 ? ` · ${s.days === 1 ? tx("in 1 Tag") : tx("in {0} Tagen", s.days)}` : ""}</span>; };
const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

// ---------- Daten ----------
function useAccData(org) {
  const sb = org.supabase, o = org.orgId;
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const q = (t) => sb.from(t).select("*").eq("org_id", o);
    const res = await Promise.all([
      q("acc_settings").maybeSingle(), q("acc_contacts").order("name"), q("acc_docs").order("created_at", { ascending: false }), q("acc_doc_lines").order("pos"),
      q("acc_payments"), sb.from("acc_expenses").select("*").eq("org_id", o).order("exp_date", { ascending: false }), q("acc_pay_profiles"), q("acc_payruns"), q("acc_payslips"),
      sb.from("staff").select("id, name, active, personnel_no").eq("org_id", o).order("name"),
      q("acc_loans").order("given_on"), q("acc_payslip_deductions").order("pos"),
      q("acc_price_rates"), q("acc_packages").order("name"), q("acc_customer_prices"),
      sb.from("service_types").select("id, name, active, sort_order").eq("org_id", o).order("sort_order").order("name"),
    ]);
    // Preisliste (SQL 79) und Leistungsarten sind freiwillig: fehlen sie, läuft der Rest weiter
    const bad = res.slice(0, 12).find((r) => r.error);
    if (bad) { setErr(errText(bad.error)); return; }
    let [st, ct, docs, lines, pays, ex, prof, runs, slips, staff, loans, deds, prc, pkgs, cps, svcs] = res.map((r) => (r.error ? null : r.data));
    // 03.12.2026 (Wunsch): Kunden aus Touren kommen automatisch dazu – kein „Übernehmen“ mehr nötig.
    // Neue Touren-Kunden werden angelegt; bei verbundenen Kunden werden leere Felder (Telefon, E-Mail, Adresse) ergänzt.
    let tourenCust = {};
    if ((org.products || []).includes("touren")) {
      try {
        const [c, a] = await Promise.all([
          sb.from("customers").select("id, customer_no, kind, name, company, phone, email, active").eq("org_id", o).eq("active", true),
          sb.from("customer_addresses").select("customer_id, address, active").eq("org_id", o).eq("active", true),
        ]);
        if (!c.error) {
          const addr = {}; (a.data || []).forEach((x) => { if (!addr[x.customer_id] && x.address) addr[x.customer_id] = x.address; });
          (c.data || []).forEach((x) => { tourenCust[x.id] = { no: x.customer_no, phone: x.phone, email: x.email, address: addr[x.id] || null }; });
          const linked = {}; (ct || []).forEach((x) => { if (x.touren_customer_id) linked[x.touren_customer_id] = x; });
          const nameOf = (x) => String((x.kind === "company" && x.company) || x.name || x.company || `#${x.customer_no}`).slice(0, 160);
          const rows = (c.data || []).filter((x) => !linked[x.id]).map((x) => ({ org_id: o, kind: "customer", name: nameOf(x), phone: x.phone || null, email: x.email || null, address: addr[x.id] ? String(addr[x.id]).slice(0, 400) : null, country: (org.country || "AE").toUpperCase(), emirate: (st && st.emirate) || null, touren_customer_id: x.id, active: true, notes: x.kind === "company" && x.company && x.name ? `${tx("Ansprechpartner")}: ${x.name}`.slice(0, 1000) : null }));
          let changed = false;
          if (rows.length) { const r = await sb.from("acc_contacts").insert(rows); if (!r.error) changed = true; }
          for (const x of c.data || []) {
            const k = linked[x.id]; if (!k) continue;
            const up = {};
            if (!k.phone && x.phone) up.phone = x.phone;
            if (!k.email && x.email) up.email = x.email;
            if (!k.address && addr[x.id]) up.address = String(addr[x.id]).slice(0, 400);
            if (Object.keys(up).length) { const r = await sb.from("acc_contacts").update(up).eq("id", k.id); if (!r.error) changed = true; }
          }
          if (changed) { const r = await q("acc_contacts").order("name"); if (!r.error) ct = r.data; }
        }
      } catch (e) { /* Touren nicht erreichbar → Buchhaltung läuft trotzdem */ }
    }
    const linesByDoc = {}; (lines || []).forEach((l) => { (linesByDoc[l.doc_id] = linesByDoc[l.doc_id] || []).push(l); });
    setErr("");
    setD({ tourenCust, settings: st || null, contacts: ct || [], docs: docs || [], linesByDoc, payments: pays || [], expenses: ex || [], profiles: prof || [], payruns: runs || [], payslips: slips || [], staff: staff || [], loans: loans || [], deductions: deds || [], rates: prc || [], packages: pkgs || [], custPrices: cps || [], services: svcs || [] });
  }, [sb, o, org.products, org.country]);
  useEffect(() => { load(); }, [load]);
  return { d, err, load };
}
function makeCtx(org, d, load, lh) {
  const country = (org.country || "AE").toUpperCase();
  const s = { vat_registered: true, vat_rate: GULF_VAT[country] ?? 5, payment_days: 30, invoice_prefix: "INV-", credit_prefix: "CN-", quote_prefix: "QT-", next_invoice_no: 1, next_credit_no: 1, next_quote_no: 1, emirate: "DU", ...(d.settings || {}) };
  const contactById = (id) => d.contacts.find((c) => c.id === id) || null;
  const seller = () => ({ name: s.legal_name || org.orgName, nameAr: s.legal_name_ar, address: s.address || (lh && lh.address) || "", addressAr: s.address_ar, trn: s.trn, emirate: s.emirate, country, peppol: s.peppol_id, bank: s.bank_name, iban: s.iban, swift: s.swift, note: s.invoice_note, vatRegistered: s.vat_registered !== false });
  const buyerOf = (c) => (c ? { name: c.name, nameAr: c.name_ar, address: [c.address, c.emirate ? emirateName(c.emirate) : "", c.country && c.country !== "AE" ? c.country : ""].filter(Boolean).join(", "), trn: c.trn, emirate: c.emirate, country: c.country, peppol: c.peppol_id } : { name: "—", address: "" });
  const hasTouren = (org.products || []).includes("touren");
  // Touren-Aufträge, die schon in einem (nicht ungültigen) Beleg stehen: jobId -> Belegnummer
  const billedJobs = {};
  d.docs.filter((x) => x.status !== "void" && x.kind !== "quote").forEach((x) => (d.linesByDoc[x.id] || []).forEach((l) => { if (l.touren_job_id) billedJobs[l.touren_job_id] = { docId: x.id, number: x.number || tx("Entwurf") }; }));
  return { org, sb: org.supabase, d, load, s, country, lh, contactById, seller, buyerOf, rate: num(s.vat_registered === false ? 0 : s.vat_rate), hasTouren, billedJobs };
}

// ---------- Seite ----------
export default function GulfAccounting() {
  useLang();
  const org = useContext(OrgContext);
  const sb = org.supabase;
  const [tab, setTab] = useState("overview");
  const { d, err, load } = useAccData(org);
  const [lh, setLh] = useState(null);
  useEffect(() => { loadLetterhead(sb, org.orgId).then(setLh); }, [sb, org.orgId]);
  const gulf = GULF.includes((org.country || "").toUpperCase());
  const ctx = d ? makeCtx(org, d, load, lh) : null;
  const einv = !!(ctx && ctx.s.einvoice_enabled);
  const overdue = d ? d.docs.filter((x) => docState(x).key === "overdue").length : 0;
  const TABS = [["overview", LayoutDashboard, "Übersicht"], ["docs", FileText, "Rechnungen", overdue || null], ["expenses", Receipt, "Ausgaben"], ["payroll", Wallet, "Gehalt"], ["contacts", Users, "Kunden & Lieferanten"], ["prices", ClipboardList, "Preisliste"], ["vat", Percent, "MwSt & Steuer"], ["reports", BarChart3, "Berichte"], ...(einv ? [["einv", Send, "E-Rechnung"]] : []), ["settings", Settings, "Einstellungen"]];
  const item = ([key, Icon, label, badge]) => (
    <button key={key} type="button" className={`dg-item${badge && tab !== key ? " dg-item-alert" : ""}`} aria-current={tab === key ? "page" : undefined} onClick={() => setTab(key)} data-tab={key}>
      <Icon size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx(label)}</span>{badge ? <span className="dg-badge">{badge}</span> : null}
    </button>
  );
  const sidebar = (
    <nav aria-label={tx("Hauptmenü")} className="dg-nav">
      <div className="dg-brand">
        <span className="dg-mark" aria-hidden="true"><Receipt size={18} strokeWidth={2} /></span>
        <span className="dg-brand-text"><span className="dg-brand-name">Dienstigo</span><span className="dg-brand-org">{org.orgName} · {tx(ROLE_LABEL[org.role] || org.role)}</span></span>
      </div>
      <div className="dg-group">
        <div className="dg-group-label" style={{ fontSize: 19, fontWeight: 750, color: "#18233A", letterSpacing: -0.2, padding: "2px 12px 10px" }}>Gulf Accounting</div>
        {TABS.map(item)}
      </div>
      {(org.products || []).includes("touren") && (
        <div className="dg-group">
          <div className="dg-group-label">{tx("Weitere Bereiche")}</div>
          <a href="/touren" className="dg-item" data-touren-link><MapPin size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Touren")}</span></a>
        </div>
      )}
      <div className="dg-bottom">
        {org.switchArea && <button type="button" className="dg-item" onClick={org.switchArea}><span aria-hidden="true">⇄</span><span className="dg-item-label">{tx("Bereich wechseln")}</span></button>}
        <button type="button" className="dg-item" onClick={() => sb.auth.signOut()}><LogOut size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Abmelden")}</span></button>
      </div>
    </nav>
  );
  const HEAD = {
    overview: ["Übersicht", "Umsatz, Ausgaben, Gehalt und offene Rechnungen auf einen Blick."],
    docs: ["Rechnungen", "Steuerrechnungen, Gutschriften und Angebote – zweisprachig (Englisch/Arabisch)."],
    expenses: ["Ausgaben", "Eingangsrechnungen und Belege mit abziehbarer Vorsteuer."],
    payroll: ["Gehalt", "Fester Monatslohn mit Zulagen, Überstunden, Abzügen, Gehaltszettel und WPS-Datei."],
    contacts: ["Kunden & Lieferanten", "Mit TRN, Emirat und Peppol-ID für die E-Rechnung."],
    prices: ["Preisliste", "Ihre eigenen Preise: je Leistung und Stunde, Material, Pakete und Sonderpreise je Kunde."],
    vat: ["MwSt & Steuer", "MwSt-Erklärung (Form 201) je Quartal und Schätzung der Körperschaftsteuer."],
    reports: ["Berichte", "Gewinn und Verlust, Journal (doppelte Buchführung) und Excel-Export für den Steuerberater."],
    einv: ["E-Rechnung", "Peppol PINT AE: XML für den Accredited Service Provider (ASP) und Status je Beleg."],
    settings: ["Einstellungen", "Firma, MwSt, Nummern, Bank, WPS und E-Rechnung."],
  };
  const [h1, sub] = HEAD[tab];
  return (
    <div className="ga-root dg-root min-h-screen bg-[#F4F6FA] p-3 sm:p-5">
      <style>{MOBILE_CSS}</style>
      <div className="ga-only-phone mb-1 items-center gap-2 px-1 pt-1">
        <span className="dg-mark" aria-hidden="true"><Receipt size={16} strokeWidth={2} /></span>
        <span className="min-w-0 flex-1 truncate text-sm text-slate-600"><b className="text-slate-800">Gulf Accounting</b> · {org.orgName}</span>
        {(org.products || []).includes("touren") && <a href="/touren" className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700" data-touren-link-phone><MapPin size={14} aria-hidden="true" />{tx("Touren")}</a>}
        <button type="button" className="rounded-lg p-2 text-slate-600" onClick={() => sb.auth.signOut()} aria-label={tx("Abmelden")}><LogOut size={18} /></button>
      </div>
      <PlannerShell sidebar={sidebar}>
        <header className="dg-pagehead flex flex-wrap items-start justify-between gap-3"><div><h1>{tx(h1)}</h1><p>{tx(sub)}</p></div>
          {(org.products || []).includes("touren") && <a href="/touren" className="ga-only-desk inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50" data-touren-link-head>← <MapPin size={16} aria-hidden="true" />{tx("Touren")}</a>}
        </header>
        {!gulf && <div role="alert" className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{tx("Gulf Accounting ist nur für Firmen in den Golfstaaten gedacht. Das Land der Firma ist nicht als Golfstaat eingetragen.")}</div>}
        {err && <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{err}</div>}
        {!err && !ctx && <p className="text-sm text-slate-600">{tx("Lädt …")}</p>}
        {ctx && tab === "overview" && <Overview ctx={ctx} go={setTab} />}
        {ctx && tab === "docs" && <DocsView ctx={ctx} />}
        {ctx && tab === "expenses" && <ExpensesView ctx={ctx} />}
        {ctx && tab === "payroll" && <PayrollView ctx={ctx} />}
        {ctx && tab === "contacts" && <ContactsView ctx={ctx} />}
        {ctx && tab === "prices" && <PriceListView ctx={ctx} />}
        {ctx && tab === "vat" && <VatView ctx={ctx} />}
        {ctx && tab === "reports" && <ReportsView ctx={ctx} />}
        {ctx && tab === "einv" && <EInvoiceView ctx={ctx} />}
        {ctx && tab === "settings" && <SettingsView ctx={ctx} />}
      </PlannerShell>
      <nav className="ga-tabbar" aria-label={tx("Hauptmenü")}>
        {TABS.map(([key, Icon, label]) => <button key={key} type="button" aria-current={tab === key ? "page" : undefined} onClick={() => { setTab(key); window.scrollTo(0, 0); }}><Icon size={19} aria-hidden="true" /><span>{tx(label)}</span></button>)}
      </nav>
    </div>
  );
}

// ---------- Übersicht / Statistik ----------
function monthKey(iso) { return iso ? iso.slice(0, 7) : ""; }
function useNumbers(ctx) {
  const { d } = ctx;
  return useMemo(() => {
    const rev = {}, exp = {}, pay = {};
    d.docs.filter((x) => x.status !== "draft" && x.kind !== "quote").forEach((x) => { const k = monthKey(x.issue_date); const t = docTotals(d.linesByDoc[x.id] || [], rcOf(x)); rev[k] = (rev[k] || 0) + toAed(t.subtotal, x) * (x.kind === "credit" ? -1 : 1); });
    d.expenses.forEach((e) => { const k = monthKey(e.exp_date); exp[k] = (exp[k] || 0) + num(e.net) + (e.vat_recoverable ? 0 : num(e.vat)); });
    d.payruns.forEach((r) => { const k = `${r.year}-${String(r.month).padStart(2, "0")}`; pay[k] = (pay[k] || 0) + d.payslips.filter((s) => s.payrun_id === r.id).reduce((a, s) => a + num(s.gross) - num(s.unpaid_amount) + num(s.gratuity_accrual) + num(s.pension_employer), 0); });
    return { rev, exp, pay };
  }, [d]);
}
function Overview({ ctx, go }) {
  const { d } = ctx;
  const n = useNumbers(ctx);
  const today = isoToday(); const mk = monthKey(today);
  const open = d.docs.filter((x) => x.kind === "invoice" && (x.status === "issued"));
  const recv = open.reduce((a, x) => a + toAed(balanceOf(x), x), 0);
  const od = open.filter((x) => docState(x).key === "overdue");
  const q = quarterOf(today);
  const vr = vatReturn({ docs: d.docs, linesByDoc: d.linesByDoc, expenses: d.expenses, from: q.from, to: q.to, defaultEmirate: ctx.s.emirate });
  const months = [];
  for (let i = 5; i >= 0; i--) { const dt = new Date(); dt.setDate(1); dt.setMonth(dt.getMonth() - i); months.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`); }
  const max = Math.max(1, ...months.map((m) => Math.max(n.rev[m] || 0, (n.exp[m] || 0) + (n.pay[m] || 0))));
  const custTotals = {};
  d.docs.filter((x) => x.kind === "invoice" && x.status !== "draft" && x.status !== "void" && x.issue_date.slice(0, 4) === today.slice(0, 4)).forEach((x) => { custTotals[x.contact_id] = (custTotals[x.contact_id] || 0) + toAed(x.subtotal, x); });
  const top = Object.entries(custTotals).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const empty = !d.docs.length && !d.expenses.length && !d.payruns.length;
  return (
    <div className="space-y-4" data-overview>
      {empty && (
        <div className={`${card} border-teal-200 bg-teal-50/60`}>
          <div className="font-medium text-slate-800">{tx("Erste Schritte")}</div>
          <ol className="mt-1 list-decimal pl-5 text-sm text-slate-700 space-y-0.5">
            <li>{tx("Einstellungen: Firmenname (Englisch/Arabisch), TRN, Emirat und Bankdaten eintragen.")} <button type="button" className="text-teal-700 underline" onClick={() => go("settings")}>{tx("Öffnen")}</button></li>
            <li>{tx("Kunden & Lieferanten anlegen.")} <button type="button" className="text-teal-700 underline" onClick={() => go("contacts")}>{tx("Öffnen")}</button></li>
            <li>{tx("Erste Rechnung schreiben, Ausgaben erfassen, Gehaltsdaten eintragen.")}</li>
          </ol>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={tx("Umsatz diesen Monat (netto)")} value={money(n.rev[mk] || 0)} />
        <Stat label={tx("Ausgaben diesen Monat")} value={money(n.exp[mk] || 0)} />
        <Stat label={tx("Gehalt diesen Monat")} value={money(n.pay[mk] || 0)} sub={tx("inkl. Rückstellung Abfindung")} />
        <Stat label={tx("MwSt-Zahllast Q{0}/{1}", q.q, q.y)} value={money(vr.box14)} sub={tx("bis {0}", ymd(q.to))} />
        <Stat label={tx("Offene Forderungen")} value={money(recv)} sub={tx("{0} Rechnungen", open.length)} />
        <Stat label={tx("Davon überfällig")} value={money(od.reduce((a, x) => a + toAed(balanceOf(x), x), 0))} sub={tx("{0} Rechnungen", od.length)} tone={od.length ? "rose" : undefined} />
        <Stat label={tx("Gewinn diesen Monat (geschätzt)")} value={money((n.rev[mk] || 0) - (n.exp[mk] || 0) - (n.pay[mk] || 0))} />
        <Stat label={tx("Mitarbeitende mit Gehalt")} value={String(d.profiles.filter((p) => p.active).length)} />
      </div>
      <div className={card}>
        <div className="mb-2 text-sm font-medium text-slate-700">{tx("Umsatz und Kosten, letzte 6 Monate")}</div>
        <div className="flex h-40 items-end gap-3 sm:gap-6" data-chart>
          {months.map((m) => { const rv = n.rev[m] || 0, cs = (n.exp[m] || 0) + (n.pay[m] || 0); return (
            <div key={m} className="flex flex-1 flex-col items-center gap-1">
              <div className="flex h-32 w-full items-end justify-center gap-1">
                <div title={`${tx("Umsatz")}: ${money(rv)}`} className="w-3 rounded-t bg-teal-500 sm:w-5" style={{ height: `${(rv / max) * 100}%` }} />
                <div title={`${tx("Kosten")}: ${money(cs)}`} className="w-3 rounded-t bg-orange-400 sm:w-5" style={{ height: `${(cs / max) * 100}%` }} />
              </div>
              <div className="text-[11px] text-slate-600">{tx(MONTHS[Number(m.slice(5, 7)) - 1])}</div>
            </div>
          ); })}
        </div>
        <div className="mt-1 flex gap-4 text-[11px] text-slate-600"><span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-teal-500" />{tx("Umsatz (netto)")}</span><span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-orange-400" />{tx("Ausgaben und Gehalt")}</span></div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <div className="mb-2 text-sm font-medium text-slate-700">{tx("Offene Rechnungen")}</div>
          {!open.length && <p className="text-sm text-slate-600">{tx("Keine offenen Rechnungen.")}</p>}
          {open.slice().sort((a, b) => (a.due_date || "").localeCompare(b.due_date || "")).slice(0, 8).map((x) => (
            <div key={x.id} className="flex items-center justify-between gap-2 border-b border-slate-300 py-1.5 text-sm last:border-0">
              <span className="min-w-0 truncate">{x.number} · {(ctx.contactById(x.contact_id) || {}).name || "—"}</span>
              <span className="flex shrink-0 items-center gap-2"><span className="font-mono">{money(balanceOf(x), x.currency)}</span><StateChip doc={x} /></span>
            </div>
          ))}
        </div>
        <div className={card}>
          <div className="mb-2 text-sm font-medium text-slate-700">{tx("Top-Kunden {0} (netto)", today.slice(0, 4))}</div>
          {!top.length && <p className="text-sm text-slate-600">{tx("Noch keine Rechnungen in diesem Jahr.")}</p>}
          {top.map(([id, v]) => (
            <div key={id} className="py-1 text-sm">
              <div className="flex justify-between"><span className="truncate">{(ctx.contactById(id) || {}).name || "—"}</span><span className="font-mono">{money(v)}</span></div>
              <div className="h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-teal-500" style={{ width: `${(v / top[0][1]) * 100}%` }} /></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- Rechnungen ----------
function DocsView({ ctx }) {
  const { d } = ctx;
  const [kind, setKind] = useState("invoice");
  const [state, setState] = useState("");
  const [qs, setQs] = useState("");
  const [edit, setEdit] = useState(null);
  const list = d.docs.filter((x) => x.kind === kind && (!state || docState(x).key === state) && (!qs || `${x.number || ""} ${(ctx.contactById(x.contact_id) || {}).name || ""}`.toLowerCase().includes(qs.toLowerCase())));
  const newDoc = (k) => setEdit({ kind: k, status: "draft", issue_date: isoToday(), currency: "AED", fx_rate: 1, place_emirate: ctx.s.emirate || "DU", lines: [] });
  return (
    <div className="space-y-3" data-docs>
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
          {[["invoice", "Rechnungen"], ["credit", "Gutschriften"], ["quote", "Angebote"]].map(([k, l]) => <button key={k} type="button" onClick={() => setKind(k)} className={`rounded-md px-3 py-1 text-sm ${kind === k ? "bg-slate-800 text-white" : "text-slate-600"}`}>{tx(l)}</button>)}
        </div>
        <select className={inpBase} value={state} onChange={(e) => setState(e.target.value)} aria-label={tx("Status")}>
          <option value="">{tx("– alle –")}</option>
          {[["draft", "Entwurf"], ["open", "Offen"], ["overdue", "Überfällig"], ["paid", "Bezahlt"], ["issued", "Ausgestellt"], ["void", "Ungültig"]].map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}
        </select>
        <input className={`${inpBase} min-w-[160px] flex-1 sm:flex-none`} placeholder={tx("Suchen …")} value={qs} onChange={(e) => setQs(e.target.value)} />
        <span className="flex-1" />
        <button type="button" className={btnLight} onClick={() => newDoc("quote")}><Plus size={15} />{tx("Angebot")}</button>
        <button type="button" className={btnPrimary} onClick={() => newDoc("invoice")} data-new-invoice><Plus size={15} />{tx("Neue Rechnung")}</button>
      </div>
      <div className={`${card} overflow-x-auto scroll-x-hint p-0`}>
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-slate-100 text-left text-xs text-slate-700"><tr><th className="px-3 py-2">{tx("Nummer")}</th><th className="px-3 py-2">{tx("Datum")}</th><th className="px-3 py-2">{tx("Kunde")}</th><th className="px-3 py-2 text-right">{tx("Netto")}</th><th className="px-3 py-2 text-right">{tx("MwSt")}</th><th className="px-3 py-2 text-right">{tx("Gesamt")}</th><th className="px-3 py-2">{tx("Status")}</th></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-600">{tx("Noch keine Belege.")}</td></tr>}
            {list.map((x) => (
              <tr key={x.id} className="cursor-pointer border-t border-slate-300 hover:bg-slate-50" onClick={() => setEdit({ ...x, lines: (d.linesByDoc[x.id] || []).map((l) => ({ ...l })) })} data-doc-row>
                <td className="px-3 py-2 font-medium">{x.number || <span className="text-slate-500">{tx("Entwurf")}</span>}</td>
                <td className="px-3 py-2">{ymd(x.issue_date)}</td>
                <td className="px-3 py-2">{(ctx.contactById(x.contact_id) || {}).name || "—"}</td>
                <td className="px-3 py-2 text-right font-mono">{money(x.subtotal, x.currency)}</td>
                <td className="px-3 py-2 text-right font-mono">{money(x.vat_total, x.currency)}</td>
                <td className="px-3 py-2 text-right font-mono">{money(x.total, x.currency)}</td>
                <td className="px-3 py-2"><StateChip doc={x} />{x.einv_status && <span className={`${chip} ml-1 ${TONE[x.einv_status === "accepted" ? "emerald" : x.einv_status === "rejected" ? "rose" : "sky"]}`}>e · {tx(x.einv_status)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && <DocEditor key={edit.id || `new-${edit.kind}-${edit.ref_doc_id || ""}`} ctx={ctx} doc={edit} onClose={() => setEdit(null)} onOpen={setEdit} />}
    </div>
  );
}

function DocEditor({ ctx, doc, onClose, onOpen }) {
  const { sb, org, d } = ctx;
  const [f, setF] = useState(doc);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [newC, setNewC] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const draft = f.status === "draft";
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  // Personen × Stunden: sind beide gesetzt, ist die Menge = Stunden gesamt (Preis je Stunde); sonst Menge frei (pauschal)
  const setLine = (i, k, v) => setF((p) => ({ ...p, lines: p.lines.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, [k]: v };
    if ((k === "workers" || k === "hours") && num(n.workers) > 0 && num(n.hours) > 0) { n.qty = String(r2(num(n.workers) * num(n.hours))); if (!n.unit) n.unit = tx("Std."); }
    return n;
  }) }));
  const addLine = () => setF((p) => ({ ...p, lines: [...p.lines, { description: "", qty: 1, unit: "", unit_price: 0, discount_pct: 0, vat_cat: ctx.rate > 0 ? "S" : "O", vat_rate: ctx.rate }] }));
  useEffect(() => { if (draft && !f.lines.length) addLine(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const t = docTotals(f.lines, rcOf(f));
  const contact = ctx.contactById(f.contact_id);
  const customers = d.contacts.filter((c) => c.active && c.kind !== "supplier");
  const title = f.kind === "credit" ? tx("Gutschrift") : f.kind === "quote" ? tx("Angebot") : tx("Rechnung");
  const refDoc = f.ref_doc_id ? d.docs.find((x) => x.id === f.ref_doc_id) : null;
  // 06.12.2026: schon ausgestellte Gutschriften zur selben Rechnung – Summe darf die Rechnung nicht übersteigen
  const creditsOf = (invId, exceptId) => d.docs.filter((x) => x.kind === "credit" && x.ref_doc_id === invId && x.id !== exceptId && x.status !== "void" && x.status !== "draft");
  const otherCredits = f.kind === "credit" && refDoc ? creditsOf(refDoc.id, f.id) : [];
  const creditLeft = refDoc ? r2(num(refDoc.total) - otherCredits.reduce((a, x) => a + num(x.total), 0)) : null;
  const creditTooHigh = f.kind === "credit" && refDoc && t.total > creditLeft + 0.005;

  async function save() {
    const lines = f.lines.filter((l) => String(l.description || "").trim());
    if (!lines.length) { setMsg({ kind: "err", text: tx("Bitte mindestens eine Position mit Beschreibung eintragen.") }); return null; }
    const tt = docTotals(lines, rcOf(f));
    const row = { org_id: org.orgId, kind: f.kind, contact_id: f.contact_id || null, issue_date: f.issue_date, supply_date: f.supply_date || null, due_date: f.due_date || null, currency: f.currency || "AED", fx_rate: num(f.fx_rate) || 1, ref_doc_id: f.ref_doc_id || null, place_emirate: f.place_emirate || null, reverse_charge: !!f.reverse_charge, notes: f.notes || null, ...tt };
    let id = f.id;
    if (id) { const r = await sb.from("acc_docs").update(row).eq("id", id); if (r.error) throw r.error; }
    else { const r = await sb.from("acc_docs").insert(row).select("id").single(); if (r.error) throw r.error; id = r.data.id; }
    const del = await sb.from("acc_doc_lines").delete().eq("doc_id", id); if (del.error) throw del.error;
    const ins = await sb.from("acc_doc_lines").insert(lines.map((l, i) => ({ doc_id: id, org_id: org.orgId, pos: i, description: String(l.description).trim(), qty: num(l.qty) || 1, unit: l.unit || null, unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), vat_cat: l.vat_cat || "S", vat_rate: l.vat_cat === "S" ? num(l.vat_rate) : 0, touren_job_id: l.touren_job_id || null, workers: num(l.workers) > 0 && num(l.hours) > 0 ? num(l.workers) : null, hours: num(l.workers) > 0 && num(l.hours) > 0 ? num(l.hours) : null })));
    if (ins.error) throw ins.error;
    setF((p) => ({ ...p, id, lines }));
    return id;
  }
  const run = async (fn) => { setBusy(true); setMsg(null); try { await fn(); } catch (e) { setMsg({ kind: "err", text: errText(e) }); } setBusy(false); };
  const onSave = () => run(async () => { const id = await save(); if (id) { await ctx.load(); setMsg({ kind: "ok", text: tx("Entwurf gespeichert ✓") }); } });
  const onIssue = () => run(async () => {
    if (f.kind !== "quote" && !f.contact_id) { setMsg({ kind: "err", text: tx("Bitte zuerst einen Kunden wählen.") }); return; }
    if (creditTooHigh) { setMsg({ kind: "err", text: tx("Die Gutschriften wären zusammen höher als die Rechnung. Höchstens noch {0}.", money(Math.max(0, creditLeft), f.currency)) }); return; }
    if (!window.confirm(tx("Beleg jetzt ausstellen? Er bekommt eine feste Nummer und kann danach nicht mehr geändert werden (nur per Gutschrift)."))) return;
    const id = await save(); if (!id) return;
    const r = await sb.rpc("acc_issue", { p_doc: id }); if (r.error) throw r.error;
    await ctx.load();
    const fresh = await sb.from("acc_docs").select("*").eq("id", id).single();
    if (!fresh.error) setF((p) => ({ ...p, ...fresh.data }));
    setMsg({ kind: "ok", text: tx("Ausgestellt: {0} ✓", r.data) });
  });
  const onDelete = () => run(async () => { if (!f.id) { onClose(); return; } if (!window.confirm(tx("Entwurf löschen?"))) return; const r = await sb.from("acc_docs").delete().eq("id", f.id); if (r.error) throw r.error; await ctx.load(); onClose(); });
  const onVoid = () => run(async () => { if (!window.confirm(tx("Beleg stornieren? Er bleibt mit Nummer erhalten, zählt aber nicht mehr als offen. Für die MwSt bitte zusätzlich eine Gutschrift erstellen."))) return; const r = await sb.from("acc_docs").update({ status: "void" }).eq("id", f.id); if (r.error) throw r.error; await ctx.load(); set("status", "void"); });
  const onCredit = () => { const ex = creditsOf(f.id); if (ex.length && !window.confirm(tx("Für {0} gibt es schon eine Gutschrift: {1}. Trotzdem eine weitere erstellen?", f.number, ex.map((x) => `${x.number} (${money(x.total, x.currency)})`).join(", ")))) return; openCredit(); };
  const openCredit = () => onOpen({ kind: "credit", status: "draft", issue_date: isoToday(), currency: f.currency, fx_rate: f.fx_rate, contact_id: f.contact_id, place_emirate: f.place_emirate, ref_doc_id: f.id, reverse_charge: f.reverse_charge, notes: tx("Gutschrift zu {0}", f.number), lines: f.lines.map((l) => ({ description: l.description, workers: l.workers, hours: l.hours, qty: l.qty, unit: l.unit, unit_price: l.unit_price, discount_pct: l.discount_pct, vat_cat: l.vat_cat, vat_rate: l.vat_rate })) });
  const onToInvoice = () => onOpen({ kind: "invoice", status: "draft", issue_date: isoToday(), currency: f.currency, fx_rate: f.fx_rate, contact_id: f.contact_id, place_emirate: f.place_emirate, notes: f.notes, lines: f.lines.map((l) => ({ description: l.description, workers: l.workers, hours: l.hours, qty: l.qty, unit: l.unit, unit_price: l.unit_price, discount_pct: l.discount_pct, vat_cat: l.vat_cat, vat_rate: l.vat_rate })) });
  const onPrint = () => { if (!openHtml(invoiceHtml({ doc: f, lines: f.lines, seller: ctx.seller(), buyer: ctx.buyerOf(contact), lh: ctx.lh, refNumber: refDoc && refDoc.number }))) setMsg({ kind: "warn", text: tx("Bitte Pop-ups für diese Seite erlauben.") }); };
  const onXml = () => fileDownload(`${f.number}.xml`, buildUbl({ doc: { ...f, ref_number: refDoc && refDoc.number }, lines: f.lines, seller: ctx.seller(), buyer: ctx.buyerOf(contact) }), "application/xml");
  const payments = d.payments.filter((p) => p.doc_id === f.id);
  const ro = !draft;

  return (
    <Modal title={`${title}${f.number ? ` ${f.number}` : ` – ${tx("Entwurf")}`}`} onClose={onClose} wide>
      <div className="space-y-3" data-doc-editor>
        <div className="flex flex-wrap items-center gap-2"><StateChip doc={f} />{refDoc && <span className="text-xs text-slate-600">{tx("zu Rechnung {0}", refDoc.number)}</span>}</div>
        {f.kind === "credit" && draft && refDoc && (
          <p className={`rounded-lg px-3 py-2 text-xs ${creditTooHigh ? "bg-rose-50 text-rose-900" : otherCredits.length ? "bg-amber-50 text-amber-900" : "bg-sky-50 text-sky-900"}`} data-credit-info>
            {tx("Gutschrift = Rechnung {0} ganz oder teilweise zurücknehmen (z. B. Fehler, Rabatt, Absage). Positionen sind aus der Rechnung übernommen – bitte auf den Betrag anpassen, der zurückgeht.", refDoc.number)}
            {otherCredits.length > 0 && <> {tx("Schon ausgestellt: {0}.", otherCredits.map((x) => `${x.number} (${money(x.total, x.currency)})`).join(", "))}</>}
            {" "}{tx("Höchstens noch {0}.", money(Math.max(0, creditLeft), f.currency))}
          </p>
        )}
        {f.kind === "quote" && draft && <p className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">{tx("Angebot = Preisvorschlag an den Kunden, bevor der Auftrag fest ist. Es zählt nicht für MwSt und Umsatz. Nimmt der Kunde an: „In Rechnung umwandeln“.")}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={f.kind === "quote" ? tx("Kunde (optional)") : tx("Kunde")} className="sm:col-span-2">
            <div className="flex gap-2">
              <select className={inp} disabled={ro} value={f.contact_id || ""} onChange={(e) => { const c = ctx.contactById(e.target.value); setF((p) => ({ ...p, contact_id: e.target.value || null, place_emirate: (c && c.emirate) || p.place_emirate })); }} data-doc-contact>
                <option value="">{tx("– wählen –")}</option>
                {customers.map((c) => { const t = c.touren_customer_id && (ctx.d.tourenCust || {})[c.touren_customer_id]; return <option key={c.id} value={c.id}>{c.name}{t && t.no ? ` · #${t.no}` : ""}{c.trn ? ` · TRN ${c.trn}` : ""}</option>; })}
              </select>
              {draft && <button type="button" className={btnLight} onClick={() => setNewC(true)} title={tx("Neuer Kunde")}><Plus size={15} /></button>}
            </div>
            {contact && (() => { const t = (contact.touren_customer_id && (ctx.d.tourenCust || {})[contact.touren_customer_id]) || {}; const bits = [t.no ? `${tx("Kd.-Nr.")} ${t.no}` : "", contact.phone || t.phone || "", contact.email || t.email || "", contact.address || t.address || ""].filter(Boolean); return bits.length ? <p className="mt-1 text-xs text-slate-600" data-doc-contact-info>{bits.join(" · ")}</p> : null; })()}
          </Field>
          <Field label={tx("Ort der Leistung (Emirat)")}>
            <select className={inp} disabled={ro} value={f.place_emirate || ""} onChange={(e) => set("place_emirate", e.target.value)}>
              {EMIRATES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select>
          </Field>
          <Field label={tx("Datum")} hint={f.kind === "quote" ? tx("Tag des Angebots.") : tx("Tag, an dem die Rechnung ausgestellt wird – meist heute.")}><input type="date" className={inp} disabled={ro} value={f.issue_date || ""} onChange={(e) => set("issue_date", e.target.value)} /></Field>
          {f.kind !== "quote" && <Field label={tx("Leistungsdatum (wenn anders)")} hint={tx("Nur ausfüllen, wenn die Arbeit an einem anderen Tag war. Leer = gleicher Tag wie die Rechnung.")}><input type="date" className={inp} disabled={ro} value={f.supply_date || ""} onChange={(e) => set("supply_date", e.target.value)} title={tx("Tag, an dem die Arbeit gemacht oder die Ware geliefert wurde – nur nötig, wenn er nicht dem Rechnungsdatum entspricht.")} /></Field>}
          {f.kind === "quote" && <Field label={tx("Gültig bis")} hint={tx("Bis zu diesem Tag gilt der angebotene Preis.")}><input type="date" className={inp} disabled={ro} value={f.due_date || ""} onChange={(e) => set("due_date", e.target.value)} data-valid-until /></Field>}
          {f.kind === "invoice" && <Field label={tx("Fällig am")}
            hint={tx("Bis zu diesem Tag muss der Kunde zahlen, danach „überfällig“. Leer = Rechnungsdatum + {0} Tage.", (contact && contact.payment_days) ?? ctx.s.payment_days)}
            warn={f.due_date && f.issue_date && f.due_date <= f.issue_date ? tx("Fällig am Rechnungstag – die Rechnung ist schon ab morgen überfällig.") : null}><input type="date" className={inp} disabled={ro} value={f.due_date || ""} placeholder={addDays(f.issue_date || isoToday(), (contact && contact.payment_days) ?? ctx.s.payment_days)} onChange={(e) => set("due_date", e.target.value)} /></Field>}
          <Field label={tx("Währung")}>
            <select className={inp} disabled={ro} value={f.currency || "AED"} onChange={(e) => set("currency", e.target.value)}>{["AED", "USD", "EUR", "GBP", "SAR", "OMR", "BHD", "QAR", "KWD", "INR"].map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          {(f.currency || "AED") !== "AED" && <Field label={tx("Kurs: 1 {0} = … AED", f.currency)}><input className={inp} disabled={ro} inputMode="decimal" value={f.fx_rate ?? 1} onChange={(e) => set("fx_rate", e.target.value)} /></Field>}
          <label className="flex items-start gap-2 self-end pb-2 text-sm text-slate-700"><input type="checkbox" className="mt-1" disabled={ro} checked={!!f.reverse_charge} onChange={(e) => set("reverse_charge", e.target.checked)} /><span>{tx("Reverse Charge (Empfänger schuldet MwSt)")}<span className="block text-[11px] text-slate-500">{tx("Dann keine MwSt auf der Rechnung. Nur in Sonderfällen (z. B. Kunde im Ausland) – bei normalen Kunden in den VAE nicht ankreuzen.")}</span></span></label>
        </div>

        <div className="overflow-x-auto scroll-x-hint">
          <table className="w-full min-w-[920px] text-sm" data-lines>
            <thead className="text-left text-xs text-slate-700"><tr><th className="py-1 pr-2">{tx("Beschreibung")}</th><th className="w-20 py-1 pr-2" title={tx("Anzahl Arbeiter (leer = ohne)")}>{tx("Personen")}</th><th className="w-20 py-1 pr-2" title={tx("Stunden je Person")}>{tx("Std./Person")}</th><th className="w-20 py-1 pr-2">{tx("Menge")}</th><th className="w-20 py-1 pr-2">{tx("Einheit")}</th><th className="w-28 py-1 pr-2">{tx("Preis")}</th><th className="w-20 py-1 pr-2">{tx("Rabatt %")}</th><th className="w-36 py-1 pr-2">{tx("MwSt")}</th><th className="w-28 py-1 pr-2 text-right">{tx("Betrag")}</th><th className="w-8" /></tr></thead>
            <tbody>
              {f.lines.map((l, i) => { const c = lineCalc(l, rcOf(f)); return (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2"><textarea rows={1} className={`${inp} min-h-[34px]`} disabled={ro} value={l.description || ""} onChange={(e) => setLine(i, "description", e.target.value)} data-line-desc />{l.touren_job_id && <div className="text-[10px] text-teal-700">↳ {tx("Touren")}</div>}</td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.workers ?? ""} placeholder="–" onChange={(e) => setLine(i, "workers", e.target.value)} data-line-workers /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.hours ?? ""} placeholder="–" onChange={(e) => setLine(i, "hours", e.target.value)} data-line-hours /></td>
                  <td className="py-1 pr-2"><input className={`${inp} ${num(l.workers) > 0 && num(l.hours) > 0 ? "bg-slate-100" : ""}`} disabled={ro || (num(l.workers) > 0 && num(l.hours) > 0)} inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} title={num(l.workers) > 0 && num(l.hours) > 0 ? tx("= Personen × Std./Person") : undefined} data-line-qty /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} value={l.unit || ""} placeholder={tx("Std.")} onChange={(e) => setLine(i, "unit", e.target.value)} /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.unit_price} onChange={(e) => setLine(i, "unit_price", e.target.value)} data-line-price /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.discount_pct} onChange={(e) => setLine(i, "discount_pct", e.target.value)} /></td>
                  <td className="py-1 pr-2">
                    <select className={inp} disabled={ro} value={l.vat_cat} onChange={(e) => setLine(i, "vat_cat", e.target.value)}>
                      {VAT_CATS.map(([k, n]) => <option key={k} value={k}>{k === "S" ? `${tx(n)} ${num(l.vat_rate) || ctx.rate} %` : tx(n)}</option>)}
                    </select>
                  </td>
                  <td className="py-2 pr-2 text-right font-mono">{(c.net + c.vat).toFixed(2)}</td>
                  <td className="py-1">{draft && <button type="button" onClick={() => setF((p) => ({ ...p, lines: p.lines.filter((_, j) => j !== i) }))} className="rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600" aria-label={tx("Position löschen")}><Trash2 size={15} /></button>}</td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
        {draft && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnLight} onClick={addLine} data-add-line><Plus size={15} />{tx("Position")}</button>
            {ctx.hasTouren && f.kind === "invoice" && <button type="button" className={btnLight} onClick={() => setTourOpen(true)} data-from-touren><MapPin size={15} />{tx("Aus Touren übernehmen")}</button>}
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
          <Field label={tx("Hinweis auf dem Beleg")} className="flex-1"><textarea rows={2} className={inp} disabled={ro} value={f.notes || ""} onChange={(e) => set("notes", e.target.value)} /></Field>
          <div className="min-w-[260px] rounded-xl border border-slate-300 bg-slate-50 p-3 text-sm" data-totals>
            <div className="flex justify-between"><span>{tx("Netto")}</span><span className="font-mono">{money(t.subtotal, f.currency)}</span></div>
            <div className="flex justify-between"><span>{tx("MwSt")}</span><span className="font-mono">{money(t.vat_total, f.currency)}</span></div>
            <div className="mt-1 flex justify-between border-t border-slate-300 pt-1 font-semibold"><span>{tx("Gesamt")}</span><span className="font-mono">{money(t.total, f.currency)}</span></div>
            {(f.currency || "AED") !== "AED" && <div className="mt-1 text-[11px] text-slate-600">{tx("In AED: {0} (MwSt {1})", money(toAed(t.total, f)), money(toAed(t.vat_total, f)))}</div>}
            {f.kind === "invoice" && !draft && <div className="mt-1 flex justify-between text-slate-600"><span>{tx("Bezahlt")}</span><span className="font-mono">{money(f.paid, f.currency)}</span></div>}
          </div>
        </div>

        {f.kind === "invoice" && !draft && (
          <div className="rounded-xl border border-slate-300 p-3 text-sm">
            <div className="mb-1 flex items-center justify-between"><span className="font-medium text-slate-700">{tx("Zahlungen")}</span>{f.status !== "void" && balanceOf(f) > 0 && <button type="button" className={btnLight} onClick={() => setPayOpen(true)} data-add-payment><Plus size={15} />{tx("Zahlung erfassen")}</button>}</div>
            {!payments.length && <p className="text-slate-600">{tx("Noch keine Zahlung.")}</p>}
            {payments.map((p) => <div key={p.id} className="flex justify-between border-t border-slate-300 py-1"><span>{ymd(p.pay_date)} · {tx((PAY_METHODS.find((m) => m[0] === p.method) || [0, p.method])[1])}{p.note ? ` · ${p.note}` : ""}</span><span className="flex items-center gap-2 font-mono">{money(p.amount, f.currency)}<button type="button" className="text-slate-500 hover:text-rose-600" aria-label={tx("Zahlung löschen")} onClick={() => run(async () => { if (!window.confirm(tx("Zahlung löschen?"))) return; const r = await sb.from("acc_payments").delete().eq("id", p.id); if (r.error) throw r.error; await ctx.load(); const fr = await sb.from("acc_docs").select("*").eq("id", f.id).single(); if (!fr.error) setF((q) => ({ ...q, ...fr.data })); })}><Trash2 size={14} /></button></span></div>)}
          </div>
        )}

        <Msg msg={msg} />
        <div className="flex flex-wrap gap-2 border-t border-slate-300 pt-3">
          {draft && <button type="button" className={btnLight} disabled={busy} onClick={onSave} data-save-doc>{tx("Entwurf speichern")}</button>}
          {draft && <button type="button" className={btnPrimary} disabled={busy} onClick={onIssue} data-issue-doc><Check size={15} />{f.kind === "quote" ? tx("Angebot ausstellen") : tx("Ausstellen")}</button>}
          <button type="button" className={btnLight} onClick={onPrint} data-print-doc><Printer size={15} />{tx("Drucken / PDF")}</button>
          {!draft && f.kind === "invoice" && f.status !== "void" && <button type="button" className={btnLight} onClick={onCredit}>{tx("Gutschrift erstellen")}</button>}
          {!draft && f.kind === "quote" && <button type="button" className={btnLight} onClick={onToInvoice}>{tx("In Rechnung umwandeln")}</button>}
          {!draft && f.kind !== "quote" && ctx.s.einvoice_enabled && <button type="button" className={btnLight} onClick={onXml} data-xml><Download size={15} />{tx("E-Rechnung (XML)")}</button>}
          <span className="flex-1" />
          {draft && <button type="button" className={btnDanger} disabled={busy} onClick={onDelete}><Trash2 size={15} />{tx("Entwurf löschen")}</button>}
          {!draft && f.status !== "void" && f.kind !== "quote" && !payments.length && <button type="button" className={btnDanger} disabled={busy} onClick={onVoid}>{tx("Ungültig machen")}</button>}
        </div>
      </div>
      {newC && <ContactDialog ctx={ctx} contact={{ kind: "customer", country: "AE", emirate: ctx.s.emirate }} onClose={() => setNewC(false)} onSaved={(c) => { setNewC(false); setF((p) => ({ ...p, contact_id: c.id, place_emirate: c.emirate || p.place_emirate })); }} />}
      {tourOpen && <TourenJobsDialog ctx={ctx} doc={f} onClose={() => setTourOpen(false)} onAdd={(lines) => { setTourOpen(false); setF((p) => ({ ...p, lines: [...p.lines.filter((l) => String(l.description || "").trim() || num(l.unit_price)), ...lines] })); }} />}
      {payOpen && <PaymentDialog ctx={ctx} doc={f} onClose={() => setPayOpen(false)} onSaved={async () => { setPayOpen(false); const fr = await sb.from("acc_docs").select("*").eq("id", f.id).single(); if (!fr.error) setF((q) => ({ ...q, ...fr.data })); }} />}
    </Modal>
  );
}

function PaymentDialog({ ctx, doc, onClose, onSaved }) {
  const [f, setF] = useState({ pay_date: isoToday(), amount: balanceOf(doc), method: "bank", note: "" });
  const [msg, setMsg] = useState(null);
  const save = async () => {
    const a = r2(num(f.amount)); if (a <= 0) { setMsg({ kind: "err", text: tx("Bitte einen Betrag eintragen.") }); return; }
    const r = await ctx.sb.from("acc_payments").insert({ org_id: ctx.org.orgId, doc_id: doc.id, pay_date: f.pay_date, amount: a, method: f.method, note: f.note || null });
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); onSaved();
  };
  return (
    <Modal title={tx("Zahlung erfassen – {0}", doc.number)} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx("Datum")}><input type="date" className={inp} value={f.pay_date} onChange={(e) => setF({ ...f, pay_date: e.target.value })} /></Field>
        <Field label={tx("Betrag ({0})", doc.currency)}><input className={inp} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-pay-amount /></Field>
        <Field label={tx("Zahlungsart")}><select className={inp} value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{PAY_METHODS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></Field>
        <Field label={tx("Notiz")}><input className={inp} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-save-payment>{tx("Speichern")}</button></div>
    </Modal>
  );
}

// ---------- Aufträge aus Touren in die Rechnung ----------
function TourenJobsDialog({ ctx, doc, onClose, onAdd }) {
  const { sb, org } = ctx;
  const contact = ctx.contactById(doc.contact_id);
  const tc = contact && contact.touren_customer_id;
  const pm = (() => { const t = new Date(); t.setDate(1); t.setMonth(t.getMonth() - 1); return t; })();
  const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  const [from, setFrom] = useState(iso(pm));
  const [to, setTo] = useState(lastDayOf(pm.getFullYear(), pm.getMonth() + 1));
  const [onlyDone, setOnlyDone] = useState(true);
  // list = nach Preisliste (SQL 79), crew = Personen × Stunden, hour = Stunden des Auftrags, visit = 1 je Einsatz
  const hasList = ctx.d.rates.some((r) => num(r.rate) > 0) || ctx.d.custPrices.some((c) => c.contact_id === doc.contact_id);
  const [mode, setMode] = useState(hasList ? "list" : "crew");
  const [crew, setCrew] = useState({}); // jobId -> eingeteilte Personen
  const [price, setPrice] = useState("");
  const [group, setGroup] = useState("job"); // job = eine Position je Auftrag, service = je Leistungsart
  const [jobs, setJobs] = useState(null);
  const [svc, setSvc] = useState({});
  const [pick, setPick] = useState({});
  const [msg, setMsg] = useState(null);
  const inDoc = new Set((doc.lines || []).map((l) => l.touren_job_id).filter(Boolean)); // schon in dieser Rechnung
  const billedOf = (x) => (inDoc.has(x.id) ? { number: tx("diese Rechnung") } : ctx.billedJobs[x.id] && ctx.billedJobs[x.id].docId !== doc.id ? ctx.billedJobs[x.id] : null);
  const free = (x) => !billedOf(x);
  useEffect(() => {
    if (!tc) return;
    let alive = true;
    (async () => {
      const [j, s] = await Promise.all([
        sb.from("jobs").select("id, job_no, work_date, start_time, duration_min, service_type_id, extra_service_ids, material, status, address_text, staff_needed").eq("org_id", org.orgId).eq("customer_id", tc).gte("work_date", from).lte("work_date", to).order("work_date"),
        sb.from("service_types").select("id, name").eq("org_id", org.orgId),
      ]);
      if (!alive) return;
      if (j.error) { setMsg({ kind: "err", text: errText(j.error) }); setJobs([]); return; }
      setSvc(Object.fromEntries((s.data || []).map((x) => [x.id, x.name])));
      const list = (j.data || []).filter((x) => x.status !== "cancelled");
      if (list.length) { const js = await sb.from("job_staff").select("job_id, staff_id").eq("org_id", org.orgId).in("job_id", list.map((x) => x.id)); if (alive && !js.error) { const c = {}; (js.data || []).forEach((x) => { c[x.job_id] = (c[x.job_id] || 0) + 1; }); setCrew(c); } }
      setJobs(list);
      setPick(Object.fromEntries(list.map((x) => [x.id, free(x) && (x.status === "done" || !onlyDone)])));
    })();
    return () => { alive = false; };
  }, [tc, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (jobs) setPick(Object.fromEntries(jobs.map((x) => [x.id, free(x) && (x.status === "done" || !onlyDone)]))); }, [onlyDone]); // eslint-disable-line react-hooks/exhaustive-deps
  const hrs = (x) => r2((Number(x.duration_min) || 0) / 60);
  // Uhrzeit von–bis aus Beginn + Dauer (über Mitternacht: Uhrzeit des nächsten Tages)
  const span = (x) => { if (!x.start_time) return ""; const [h, m] = String(x.start_time).split(":").map(Number); const e = ((h * 60 + (m || 0) + (Number(x.duration_min) || 0)) % 1440 + 1440) % 1440; return `${String(x.start_time).slice(0, 5)}–${String(Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}`; };
  const ppl = (x) => crew[x.id] || Number(x.staff_needed) || 1;
  const chosen = (jobs || []).filter((x) => pick[x.id]);
  const jobLabel = (x) => `${ymd(x.work_date)}${x.start_time ? ` ${span(x)}` : ""} (#${x.job_no})`;
  const q = (x) => quoteJob(ctx, doc.contact_id, x, ppl(x), hrs(x) || 1, svc, jobLabel(x));
  const listQuotes = mode === "list" ? chosen.map(q) : [];
  const monthPkgs = () => { const m = {}; chosen.forEach((x) => { const r = q(x); if (r.monthPkg) m[`${r.monthPkg.id}|${String(x.work_date).slice(0, 7)}`] = r.monthPkg; }); return m; };
  const listTotal = r2(listQuotes.reduce((a, r) => a + r.total, 0) + Object.values(mode === "list" ? monthPkgs() : {}).reduce((a, p) => a + num(p.price), 0));
  const listMissing = listQuotes.filter((r) => r.missing).length;
  const add = () => {
    if (!chosen.length) { setMsg({ kind: "err", text: tx("Bitte mindestens einen Auftrag wählen.") }); return; }
    if (mode === "list") {
      const lines = chosen.flatMap((x) => q(x).lines);
      Object.entries(monthPkgs()).forEach(([k, p]) => { const [y, m] = k.split("|")[1].split("-").map(Number); lines.push({ description: `${p.name} – ${new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`, qty: 1, unit: tx("Monat"), unit_price: num(p.price), discount_pct: 0, vat_cat: ctx.rate > 0 ? "S" : "O", vat_rate: ctx.rate }); });
      onAdd(lines); return;
    }
    const p = num(price);
    const base = { unit: mode === "visit" ? tx("Einsatz") : tx("Std."), unit_price: p, discount_pct: 0, vat_cat: ctx.rate > 0 ? "S" : "O", vat_rate: ctx.rate };
    let lines;
    if (group === "job") lines = chosen.map((x) => ({ ...base, description: `${svc[x.service_type_id] || tx("Einsatz")} – ${ymd(x.work_date)}${x.start_time ? ` ${span(x)}` : ""} (#${x.job_no})`, qty: mode === "crew" ? r2(ppl(x) * (hrs(x) || 1)) : mode === "hour" ? hrs(x) || 1 : 1, ...(mode === "crew" ? { workers: ppl(x), hours: hrs(x) || 1 } : {}), touren_job_id: x.id }));
    else {
      const g = {}; chosen.forEach((x) => { const k = x.service_type_id || "-"; (g[k] = g[k] || []).push(x); });
      lines = Object.entries(g).map(([k, xs]) => ({ ...base, description: `${svc[k] || tx("Einsätze")} – ${ymd(from)}–${ymd(to)} (${tx("{0} Einsätze", xs.length)})`, qty: mode === "crew" ? r2(xs.reduce((a, x) => a + ppl(x) * hrs(x), 0)) || xs.length : mode === "hour" ? r2(xs.reduce((a, x) => a + hrs(x), 0)) || xs.length : xs.length, touren_job_id: xs.length === 1 ? xs[0].id : null }));
    }
    onAdd(lines);
  };
  return (
    <Modal title={tx("Aus Touren übernehmen")} onClose={onClose} wide>
      {!contact && <p className="text-sm text-amber-800">{tx("Bitte zuerst den Kunden wählen.")}</p>}
      {contact && !tc && <p className="text-sm text-amber-800">{tx("Dieser Kunde ist nicht mit Touren verbunden. Unter „Kunden & Lieferanten“ › „Aus Touren übernehmen“ holen Sie die Touren-Kunden.")}</p>}
      {tc && (
        <div className="space-y-3" data-touren-jobs>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={tx("Von")}><input type="date" className={inpBase} value={from} onChange={(e) => setFrom(e.target.value)} data-tj-from /></Field>
            <Field label={tx("Bis")}><input type="date" className={inpBase} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={onlyDone} onChange={(e) => setOnlyDone(e.target.checked)} />{tx("nur erledigte Aufträge")}</label>
          </div>
          {jobs === null && <p className="text-sm text-slate-600">{tx("Lädt …")}</p>}
          {jobs && !jobs.length && <p className="text-sm text-slate-600">{tx("Keine Aufträge in diesem Zeitraum.")}</p>}
          {jobs && jobs.length > 0 && (
            <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-300">
              <table className="w-full text-sm">
                <tbody>{jobs.map((x) => { const billed = billedOf(x); return (
                  <tr key={x.id} className={`border-t border-slate-300 first:border-0 ${billed ? "opacity-50" : ""}`}>
                    <td className="w-8 px-2 py-1.5"><input type="checkbox" disabled={!!billed} checked={!!pick[x.id]} onChange={(e) => setPick((p) => ({ ...p, [x.id]: e.target.checked }))} data-tj-pick /></td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{ymd(x.work_date)} {span(x)}</td>
                    <td className="py-1.5 pr-2">#{x.job_no} · {[x.service_type_id, ...(x.extra_service_ids || [])].map((k) => svc[k]).filter(Boolean).join(" + ") || tx("Einsatz")}</td>
                    <td className="py-1.5 pr-2 text-right font-mono whitespace-nowrap">{mode === "crew" || mode === "list" ? `${ppl(x)} × ` : ""}{hrs(x)} {tx("Std.")}{x.material === "ours" ? <span className="ml-1 font-sans text-[11px] text-slate-500" title={tx("Material: von uns")}>+M</span> : null}</td>
                    {mode === "list" && <td className="py-1.5 pr-2 text-right whitespace-nowrap" data-tj-quote>{(() => { const r = q(x); return r.pkg ? <span className="text-xs text-teal-800">{r.pkg.name}{r.pkg.per === "job" ? ` · ${money(r.total)}` : ""}</span> : r.missing ? <span className="text-xs text-amber-700">{tx("kein Preis")}</span> : money(r.total); })()}</td>}
                    <td className="py-1.5 pr-2">{billed ? <span className="text-xs text-slate-600">{tx("schon in {0}", billed.number)}</span> : x.status !== "done" ? <span className={`${chip} ${TONE.amber}`}>{tx("nicht erledigt")}</span> : null}</td>
                  </tr>
                ); })}</tbody>
              </table>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={tx("Abrechnen")}><select className={inp} value={mode} onChange={(e) => setMode(e.target.value)} data-tj-mode><option value="list">{tx("nach Preisliste")}</option><option value="crew">{tx("Personen × Stunden")}</option><option value="hour">{tx("nach Stunden (ohne Personen)")}</option><option value="visit">{tx("je Einsatz (pauschal)")}</option></select></Field>
            {mode === "list" ? <div className="text-sm sm:col-span-2"><span className={lbl}>{tx("Summe (ohne MwSt)")}</span><b className="text-base" data-tj-total>{money(listTotal)}</b>{listMissing > 0 && <span className="ml-2 text-xs text-amber-700">{tx("{0} ohne Preis – bitte in der Rechnung eintragen oder in der Preisliste ergänzen.", listMissing)}</span>}</div> : <>
            <Field label={mode === "visit" ? tx("Preis je Einsatz") : mode === "crew" ? tx("Preis je Person und Stunde") : tx("Preis je Stunde")}><input className={inp} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} data-tj-price /></Field>
            <Field label={tx("Positionen")}><select className={inp} value={group} onChange={(e) => setGroup(e.target.value)}><option value="job">{tx("eine je Auftrag")}</option><option value="service">{tx("zusammen je Leistungsart")}</option></select></Field></>}
          </div>
          {mode !== "list" && <div className="text-sm text-slate-600">{tx("{0} Aufträge gewählt · {1} Std.", chosen.length, r2(chosen.reduce((a, x) => a + (mode === "crew" ? ppl(x) : 1) * hrs(x), 0)))}{num(price) > 0 && mode !== "visit" ? ` · ${money(r2(chosen.reduce((a, x) => a + (mode === "crew" ? ppl(x) : 1) * hrs(x), 0) * num(price)))}` : ""}</div>}
          {mode !== "list" && group === "service" && <p className="text-[11px] text-amber-700">{tx("Bei „zusammen“ merkt sich Dienstigo die einzelnen Aufträge nicht – sie können später noch einmal gewählt werden. Für sichere Kontrolle „eine je Auftrag“ wählen.")}</p>}
        </div>
      )}
      <Msg msg={msg} />
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>{tc && <button type="button" className={btnPrimary} onClick={add} data-tj-add><Plus size={15} />{tx("In die Rechnung")}</button>}</div>
    </Modal>
  );
}

// ---------- Preisliste (01.12.2026, SQL 79) ----------
// Stundenpreis je Leistungsart und Person, Material „von uns“, Pakete (Pauschale je Auftrag/Monat), Sonderpreise je Kunde.
// Wird in „Aus Touren übernehmen“ vorgeschlagen; in der Rechnung bleibt jede Zahl änderbar.
function rateOf(ctx, contactId, sid) {
  const sp = ctx.d.custPrices.find((c) => c.contact_id === contactId && c.service_type_id === sid);
  if (sp) return num(sp.rate);
  const g = ctx.d.rates.find((r) => r.service_type_id === sid);
  return g && num(g.rate) > 0 ? num(g.rate) : null;
}
function packageFor(ctx, contactId, sids) {
  if (!sids.length) return null;
  const ids = ctx.d.custPrices.filter((c) => c.contact_id === contactId && c.package_id).map((c) => c.package_id);
  const same = (p) => { const ps = p.service_ids || []; return sids.every((x) => ps.includes(x)) && ps.every((x) => sids.includes(x)); }; // gleiche Leistungen wie im Paket
  return ctx.d.packages.find((p) => p.active && ids.includes(p.id) && same(p)) || null;
}
// Vorschlag für einen Auftrag: { lines, total, missing, pkg, monthPkg }
function quoteJob(ctx, contactId, x, workers, hours, names, label) {
  const base = { discount_pct: 0, vat_cat: ctx.rate > 0 ? "S" : "O", vat_rate: ctx.rate };
  const sids = [x.service_type_id, ...(x.extra_service_ids || [])].filter(Boolean);
  const svcName = sids.map((s) => names[s]).filter(Boolean).join(" + ") || tx("Einsatz");
  const fee = num(ctx.s.material_fee), byHour = (ctx.s.material_mode || "hour") === "hour";
  const lines = []; let missing = false;
  const pkg = packageFor(ctx, contactId, sids);
  const matLine = (h) => (x.material === "ours" && fee > 0 ? (byHour
    ? { ...base, description: `${tx("Material (von uns)")} – ${label}`, qty: r2(workers * h), workers, hours: h, unit: tx("Std."), unit_price: fee }
    : { ...base, description: `${tx("Material (von uns)")} – ${label}`, qty: 1, unit: tx("Auftrag"), unit_price: fee }) : null);
  if (pkg && pkg.per === "job") {
    lines.push({ ...base, description: `${pkg.name} – ${label}`, qty: 1, unit: tx("Pauschale"), unit_price: num(pkg.price), touren_job_id: x.id });
    if (!pkg.material_incl) { const m = matLine(hours); if (m) lines.push(m); }
  } else if (pkg && pkg.per === "month") {
    lines.push({ ...base, description: `${svcName} – ${label} · ${tx("im Paket {0}", pkg.name)}`, qty: r2(workers * hours), workers, hours, unit: tx("Std."), unit_price: 0, touren_job_id: x.id });
    if (!pkg.material_incl) { const m = matLine(hours); if (m) lines.push(m); }
  } else {
    const main = sids.find((s) => rateOf(ctx, contactId, s) != null);
    const r = main ? rateOf(ctx, contactId, main) : 0; if (!main) missing = true;
    const g = main && ctx.d.rates.find((q) => q.service_type_id === main);
    const h = Math.max(hours, g ? num(g.min_hours) : 0);
    lines.push({ ...base, description: `${svcName} – ${label}`, qty: r2(workers * h), workers, hours: h, unit: tx("Std."), unit_price: r, touren_job_id: x.id });
    const m = matLine(h); if (m) lines.push(m);
  }
  const total = r2(lines.reduce((a, l) => a + num(l.qty) * num(l.unit_price), 0));
  return { lines, total, missing, pkg, monthPkg: pkg && pkg.per === "month" ? pkg : null };
}

function PriceListView({ ctx }) {
  const { sb, org, d } = ctx;
  const services = d.services.filter((s) => s.active !== false);
  const init = () => Object.fromEntries(services.map((s) => { const r = d.rates.find((x) => x.service_type_id === s.id); return [s.id, { rate: r ? String(r.rate) : "", min: r && num(r.min_hours) ? String(r.min_hours) : "" }]; }));
  const [rates, setRates] = useState(init);
  const [fee, setFee] = useState(num(ctx.s.material_fee) ? String(ctx.s.material_fee) : "");
  const [mode, setMode] = useState(ctx.s.material_mode || "hour");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pkgDlg, setPkgDlg] = useState(null);
  const [custDlg, setCustDlg] = useState(false);
  const svcName = (id) => (d.services.find((s) => s.id === id) || {}).name || "–";
  async function save() {
    setMsg(null);
    for (const s of services) { const v = rates[s.id]; if ((v.rate && !(num(v.rate) >= 0)) || (v.min && !(num(v.min) >= 0 && num(v.min) <= 24))) { setMsg({ kind: "err", text: tx("Bitte die Zahlen prüfen ({0}).", s.name) }); return; } }
    setBusy(true);
    const up = services.filter((s) => String(rates[s.id].rate).trim() !== "").map((s) => ({ org_id: org.orgId, service_type_id: s.id, rate: num(rates[s.id].rate), min_hours: num(rates[s.id].min) || 0 }));
    const del = services.filter((s) => String(rates[s.id].rate).trim() === "" && d.rates.some((x) => x.service_type_id === s.id)).map((s) => s.id);
    const res = await Promise.all([
      up.length ? sb.from("acc_price_rates").upsert(up, { onConflict: "org_id,service_type_id" }) : { error: null },
      del.length ? sb.from("acc_price_rates").delete().eq("org_id", org.orgId).in("service_type_id", del) : { error: null },
      sb.from("acc_settings").upsert({ org_id: org.orgId, material_fee: num(fee) || 0, material_mode: mode }, { onConflict: "org_id" }),
    ]);
    setBusy(false);
    const bad = res.find((r) => r.error); if (bad) { setMsg({ kind: "err", text: errText(bad.error) }); return; }
    await ctx.load(); setMsg({ kind: "ok", text: tx("Gespeichert ✓") });
  }
  async function delCust(id) { const r = await sb.from("acc_customer_prices").delete().eq("id", id); if (r.error) setMsg({ kind: "err", text: errText(r.error) }); else ctx.load(); }
  const cur = ctx.s.currency || "AED";
  const custRows = d.custPrices.map((c) => ({ c, ct: ctx.contactById(c.contact_id), pkg: c.package_id ? d.packages.find((p) => p.id === c.package_id) : null })).filter((x) => x.ct).sort((a, b) => a.ct.name.localeCompare(b.ct.name));
  return (
    <div className="space-y-4" data-pricelist>
      {!services.length && <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{ctx.hasTouren ? tx("Im Dispatcher sind noch keine Leistungsarten angelegt (Touren › Einstellungen).") : tx("Die Leistungsarten kommen aus dem Dispatcher (Touren). Ohne Dispatcher bitte Pakete nutzen oder Preise in der Rechnung eintragen.")}</div>}
      {services.length > 0 && (
        <section className={card}>
          <h2 className="mb-1 text-sm font-semibold text-slate-800">{tx("1. Stundenpreis je Leistung (pro Person)")}</h2>
          <p className="mb-2 text-xs text-slate-600">{tx("Die Leistungen kommen automatisch aus dem Dispatcher. Leer = kein Vorschlag (Preis in der Rechnung eintragen).")}</p>
          <table className="ga-tbl w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-600"><th className="py-1 font-medium">{tx("Leistung")}</th><th className="py-1 text-right font-medium">{cur} / {tx("Std.")}</th><th className="py-1 text-right font-medium">{tx("Mindeststunden")}</th></tr></thead>
            <tbody>{services.map((s) => (
              <tr key={s.id} className="border-t border-slate-200">
                <td className="py-1.5">{s.name}</td>
                <td className="py-1.5 text-right"><input className={`${inpBase} w-24 text-right`} inputMode="decimal" value={rates[s.id] ? rates[s.id].rate : ""} placeholder="–" onChange={(e) => setRates((r) => ({ ...r, [s.id]: { ...r[s.id], rate: e.target.value } }))} aria-label={`${s.name} ${cur}`} data-rate={s.name} /></td>
                <td className="py-1.5 text-right"><input className={`${inpBase} w-20 text-right`} inputMode="decimal" value={rates[s.id] ? rates[s.id].min : ""} placeholder="–" onChange={(e) => setRates((r) => ({ ...r, [s.id]: { ...r[s.id], min: e.target.value } }))} aria-label={`${s.name} ${tx("Mindeststunden")}`} /></td>
              </tr>))}</tbody>
          </table>
        </section>
      )}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-800">{tx("2. Material")}</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{tx("Material von uns")}:</span>
          <span>+</span><input className={`${inpBase} w-24 text-right`} inputMode="decimal" value={fee} placeholder="0" onChange={(e) => setFee(e.target.value)} aria-label={tx("Aufschlag Material")} data-mat-fee /><span>{cur}</span>
          {[["hour", "je Personenstunde"], ["job", "je Auftrag"]].map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={`rounded-full border px-3 py-1 text-xs font-medium ${mode === k ? "border-[#243B6B] bg-[#243B6B] text-white" : "border-slate-400 bg-white text-slate-700"}`}>{tx(l)}</button>)}
        </div>
        <p className="mt-1.5 text-xs text-slate-600">{tx("Material vom Kunden: kein Aufschlag. Im Dispatcher wird bei jedem Auftrag gewählt, von wem das Material kommt.")}</p>
      </section>
      <div className="flex items-center justify-end gap-2"><Msg msg={msg} /><button type="button" className={btnPrimary} onClick={save} disabled={busy} data-price-save>{tx("Speichern")}</button></div>

      <section className={card}>
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-sm font-semibold text-slate-800">{tx("3. Pakete (Pauschalpreis)")}</h2><button type="button" className={btnLight} onClick={() => setPkgDlg({})} data-pkg-new><Plus size={15} />{tx("Paket")}</button></div>
        {!d.packages.length ? <p className="text-sm text-slate-600">{tx("Noch keine Pakete. Beispiel: „Auszug“ = Deep + Window für 900 AED.")}</p> : d.packages.map((p) => (
          <button key={p.id} type="button" onClick={() => setPkgDlg(p)} className={`flex w-full items-center justify-between gap-3 border-t border-slate-200 py-2 text-left first:border-0 ${p.active ? "" : "opacity-50"}`}>
            <span><span className="font-medium text-slate-800">{p.name}</span><span className="block text-xs text-slate-600">{(p.service_ids || []).map(svcName).join(" + ") || "–"}{p.material_incl ? ` · ${tx("Material inklusive")}` : ""}{!p.active ? ` · ${tx("inaktiv")}` : ""}</span></span>
            <span className="whitespace-nowrap font-semibold">{money(p.price)}{p.per === "month" ? ` / ${tx("Monat")}` : ""}</span>
          </button>))}
        <p className="mt-2 text-xs text-slate-600">{tx("Ein Paket gilt für die Kunden, denen es unter 4. zugeordnet ist.")}</p>
      </section>

      <section className={card}>
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-sm font-semibold text-slate-800">{tx("4. Sonderpreise je Kunde")}</h2><button type="button" className={btnLight} onClick={() => setCustDlg(true)} data-cust-new><Plus size={15} />{tx("Kunde")}</button></div>
        {!custRows.length ? <p className="text-sm text-slate-600">{tx("Keine Sonderpreise – alle Kunden zahlen die Preise oben.")}</p> : custRows.map(({ c, ct, pkg }) => (
          <div key={c.id} className="flex items-center justify-between gap-3 border-t border-slate-200 py-2 text-sm first:border-0">
            <span><span className="font-medium text-slate-800">{ct.name}</span> · {pkg ? <>{tx("Paket")}: {pkg.name}</> : svcName(c.service_type_id)}</span>
            <span className="flex items-center gap-2 whitespace-nowrap"><b>{pkg ? `${money(pkg.price)}${pkg.per === "month" ? ` / ${tx("Monat")}` : ""}` : `${money(c.rate)} / ${tx("Std.")}`}</b><button type="button" className="rounded p-1 text-slate-500 hover:text-rose-700" onClick={() => delCust(c.id)} aria-label={tx("Löschen")}><Trash2 size={15} /></button></span>
          </div>))}
      </section>
      <div className="rounded-xl bg-sky-50 px-4 py-3 text-xs text-sky-900">{tx("In der Rechnung: „Aus Touren übernehmen“ › „nach Preisliste“ rechnet Personen × Stunden × Preis + Material. Jede Zahl bleibt von Hand änderbar.")}</div>
      {pkgDlg && <PackageDialog ctx={ctx} pkg={pkgDlg} services={services} onClose={() => setPkgDlg(null)} />}
      {custDlg && <CustPriceDialog ctx={ctx} services={services} onClose={() => setCustDlg(false)} />}
    </div>
  );
}

function PackageDialog({ ctx, pkg, services, onClose }) {
  const { sb, org } = ctx;
  const [f, setF] = useState({ name: pkg.name || "", service_ids: pkg.service_ids || [], price: pkg.price != null ? String(pkg.price) : "", per: pkg.per || "job", material_incl: !!pkg.material_incl, active: pkg.active !== false });
  const [msg, setMsg] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    if (!f.name.trim()) { setMsg({ kind: "err", text: tx("Bitte einen Namen eingeben.") }); return; }
    if (!(num(f.price) >= 0) || String(f.price).trim() === "") { setMsg({ kind: "err", text: tx("Bitte den Preis eingeben.") }); return; }
    if (!f.service_ids.length) { setMsg({ kind: "err", text: tx("Bitte mindestens eine Leistung wählen.") }); return; }
    const row = { org_id: org.orgId, name: f.name.trim().slice(0, 120), service_ids: f.service_ids, price: num(f.price), per: f.per, material_incl: f.material_incl, active: f.active };
    const r = pkg.id ? await sb.from("acc_packages").update(row).eq("id", pkg.id) : await sb.from("acc_packages").insert(row);
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); onClose();
  }
  async function del() { const r = await sb.from("acc_packages").delete().eq("id", pkg.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); onClose(); }
  return (
    <Modal title={pkg.id ? tx("Paket bearbeiten") : tx("Neues Paket")} onClose={onClose}>
      <div className="space-y-3" data-pkg-dialog>
        <Field label={tx("Name")}><input className={inp} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={tx("z. B. Auszugsreinigung")} data-pkg-name /></Field>
        <div><span className={lbl}>{tx("Enthaltene Leistungen")}</span><div className="flex flex-wrap gap-1.5">{services.map((s) => { const on = f.service_ids.includes(s.id); return <button key={s.id} type="button" aria-pressed={on} onClick={() => set("service_ids", on ? f.service_ids.filter((x) => x !== s.id) : [...f.service_ids, s.id])} className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-400 bg-white text-slate-700"}`}>{on ? "✓ " : ""}{s.name}</button>; })}</div></div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`${tx("Preis")} (${ctx.s.currency || "AED"})`}><input className={inp} inputMode="decimal" value={f.price} onChange={(e) => set("price", e.target.value)} data-pkg-price /></Field>
          <Field label={tx("Abrechnung")}><select className={inp} value={f.per} onChange={(e) => set("per", e.target.value)}><option value="job">{tx("je Auftrag")}</option><option value="month">{tx("je Monat")}</option></select></Field>
        </div>
        {f.per === "month" && <p className="text-xs text-slate-600">{tx("Je Monat: Die Einsätze stehen mit 0 in der Rechnung, dazu eine Zeile mit dem Monatspreis.")}</p>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.material_incl} onChange={(e) => set("material_incl", e.target.checked)} />{tx("Material inklusive (kein Aufschlag)")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />{tx("aktiv")}</label>
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex justify-between gap-2">{pkg.id ? <button type="button" className={btnDanger} onClick={del}><Trash2 size={15} />{tx("Löschen")}</button> : <span />}<span className="flex gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-pkg-save>{tx("Speichern")}</button></span></div>
    </Modal>
  );
}

function CustPriceDialog({ ctx, services, onClose }) {
  const { sb, org, d } = ctx;
  const customers = d.contacts.filter((c) => c.active && c.kind !== "supplier");
  const [cid, setCid] = useState("");
  const [kind, setKind] = useState(services.length ? "rate" : "pkg");
  const [sid, setSid] = useState(services[0] ? services[0].id : "");
  const [rate, setRate] = useState("");
  const [pid, setPid] = useState(d.packages.find((p) => p.active) ? d.packages.find((p) => p.active).id : "");
  const [msg, setMsg] = useState(null);
  async function save() {
    if (!cid) { setMsg({ kind: "err", text: tx("Bitte den Kunden wählen.") }); return; }
    let row;
    if (kind === "rate") { if (!sid || String(rate).trim() === "" || !(num(rate) >= 0)) { setMsg({ kind: "err", text: tx("Bitte Leistung und Preis eingeben.") }); return; } row = { org_id: org.orgId, contact_id: cid, service_type_id: sid, rate: num(rate) }; }
    else { if (!pid) { setMsg({ kind: "err", text: tx("Bitte ein Paket wählen.") }); return; } row = { org_id: org.orgId, contact_id: cid, package_id: pid }; }
    const old = d.custPrices.find((c) => c.contact_id === cid && (kind === "rate" ? c.service_type_id === sid : c.package_id === pid));
    const r = old ? await sb.from("acc_customer_prices").update(row).eq("id", old.id) : await sb.from("acc_customer_prices").insert(row);
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); onClose();
  }
  return (
    <Modal title={tx("Sonderpreis für einen Kunden")} onClose={onClose}>
      <div className="space-y-3" data-cust-dialog>
        <Field label={tx("Kunde")}><select className={inp} value={cid} onChange={(e) => setCid(e.target.value)} data-cp-customer><option value="">{tx("– wählen –")}</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <div className="flex gap-2">{[["rate", "eigener Stundenpreis"], ["pkg", "Paket"]].map(([k, l]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`rounded-full border px-3 py-1 text-xs font-medium ${kind === k ? "border-[#243B6B] bg-[#243B6B] text-white" : "border-slate-400 bg-white text-slate-700"}`}>{tx(l)}</button>)}</div>
        {kind === "rate" ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label={tx("Leistung")}><select className={inp} value={sid} onChange={(e) => setSid(e.target.value)}>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label={`${ctx.s.currency || "AED"} / ${tx("Std.")}`}><input className={inp} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} data-cp-rate /></Field>
          </div>
        ) : (
          d.packages.some((p) => p.active) ? <Field label={tx("Paket")}><select className={inp} value={pid} onChange={(e) => setPid(e.target.value)}>{d.packages.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}</select></Field>
            : <p className="text-sm text-amber-800">{tx("Bitte zuerst unter 3. ein Paket anlegen.")}</p>
        )}
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-cp-save>{tx("Speichern")}</button></div>
    </Modal>
  );
}

// ---------- Kunden & Lieferanten ----------
function ContactsView({ ctx }) {
  const [edit, setEdit] = useState(null);
  const [kind, setKind] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  // Kunden aus Touren: nur neue (touren_customer_id merkt die Verbindung), Adresse = erste aktive Adresse
  const importTouren = async () => {
    setBusy(true); setMsg(null);
    try {
      const { sb, org, d } = ctx;
      const [c, a] = await Promise.all([sb.from("customers").select("id, customer_no, kind, name, company, phone, email, active").eq("org_id", org.orgId).eq("active", true), sb.from("customer_addresses").select("customer_id, address, active").eq("org_id", org.orgId).eq("active", true)]);
      if (c.error) throw c.error;
      const have = new Set(d.contacts.map((x) => x.touren_customer_id).filter(Boolean));
      const addr = {}; (a.data || []).forEach((x) => { if (!addr[x.customer_id] && x.address) addr[x.customer_id] = x.address; });
      const rows = (c.data || []).filter((x) => !have.has(x.id)).map((x) => ({ org_id: org.orgId, kind: "customer", name: String((x.kind === "company" && x.company) || x.name || x.company || `#${x.customer_no}`).slice(0, 160), phone: x.phone || null, email: x.email || null, address: addr[x.id] ? String(addr[x.id]).slice(0, 400) : null, country: "AE", emirate: ctx.s.emirate || null, touren_customer_id: x.id, active: true, notes: x.kind === "company" && x.company && x.name ? `${tx("Ansprechpartner")}: ${x.name}`.slice(0, 1000) : null }));
      if (rows.length) { const r = await sb.from("acc_contacts").insert(rows); if (r.error) throw r.error; }
      await ctx.load();
      setMsg({ kind: "ok", text: rows.length ? tx("{0} Kunden aus Touren übernommen. TRN und Emirat bitte bei Firmenkunden ergänzen.", rows.length) : tx("Alle Touren-Kunden sind schon da.") });
    } catch (e) { setMsg({ kind: "err", text: errText(e) }); }
    setBusy(false);
  };
  const list = ctx.d.contacts.filter((c) => !kind || c.kind === kind || c.kind === "both");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select className={inpBase} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{tx("– alle –")}</option><option value="customer">{tx("Kunden")}</option><option value="supplier">{tx("Lieferanten")}</option></select>
        <span className="flex-1" />
        {ctx.hasTouren && <button type="button" className={btnLight} disabled={busy} onClick={importTouren} data-import-touren><MapPin size={15} />{busy ? tx("Lädt …") : tx("Aus Touren übernehmen")}</button>}
        <button type="button" className={btnPrimary} onClick={() => setEdit({ kind: "customer", country: "AE", emirate: ctx.s.emirate })} data-new-contact><Plus size={15} />{tx("Neu")}</button>
      </div>
      <Msg msg={msg} />
      <div className={`${card} overflow-x-auto scroll-x-hint p-0`}>
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-slate-100 text-left text-xs text-slate-700"><tr><th className="px-3 py-2">{tx("Name")}</th><th className="px-3 py-2">{tx("Art")}</th><th className="px-3 py-2">TRN</th><th className="px-3 py-2">{tx("Emirat / Land")}</th><th className="px-3 py-2">{tx("E-Mail")}</th></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-600">{tx("Noch keine Einträge.")}</td></tr>}
            {list.map((c) => <tr key={c.id} className={`cursor-pointer border-t border-slate-300 hover:bg-slate-50 ${c.active ? "" : "opacity-50"}`} onClick={() => setEdit(c)}><td className="px-3 py-2 font-medium">{c.name}{c.name_ar ? <span className="ml-2 text-slate-600" dir="rtl">{c.name_ar}</span> : null}{c.touren_customer_id ? <span className={`${chip} ml-2 ${TONE.sky}`} title={tx("Mit Touren verbunden")}>{tx("Touren")}</span> : null}</td><td className="px-3 py-2">{tx(c.kind === "customer" ? "Kunde" : c.kind === "supplier" ? "Lieferant" : "Beides")}</td><td className="px-3 py-2 font-mono">{c.trn || "—"}</td><td className="px-3 py-2">{c.country === "AE" ? emirateName(c.emirate) || "AE" : c.country}</td><td className="px-3 py-2">{c.email || ""}</td></tr>)}
          </tbody>
        </table>
      </div>
      {edit && <ContactDialog ctx={ctx} contact={edit} onClose={() => setEdit(null)} onSaved={() => setEdit(null)} />}
    </div>
  );
}
function ContactDialog({ ctx, contact, onClose, onSaved }) {
  const [f, setF] = useState({ active: true, ...contact });
  const [msg, setMsg] = useState(null);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const save = async () => {
    if (!String(f.name || "").trim()) { setMsg({ kind: "err", text: tx("Bitte einen Namen eintragen.") }); return; }
    if (f.trn && !/^[0-9]{15}$/.test(f.trn)) { setMsg({ kind: "err", text: tx("Die TRN hat 15 Ziffern.") }); return; }
    const row = { org_id: ctx.org.orgId, kind: f.kind, name: f.name.trim(), name_ar: f.name_ar || null, trn: f.trn || null, email: f.email || null, phone: f.phone || null, address: f.address || null, emirate: f.country === "AE" ? f.emirate || null : null, country: (f.country || "AE").toUpperCase(), peppol_id: f.peppol_id || null, payment_days: f.payment_days === "" || f.payment_days == null ? null : num(f.payment_days), notes: f.notes || null, active: f.active !== false };
    const r = f.id ? await ctx.sb.from("acc_contacts").update(row).eq("id", f.id).select("*").single() : await ctx.sb.from("acc_contacts").insert(row).select("*").single();
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); onSaved(r.data);
  };
  return (
    <Modal title={f.id ? f.name : tx("Neuer Kontakt")} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2" data-contact-dialog>
        <Field label={tx("Name (Englisch)")}><input className={inp} value={f.name || ""} onChange={(e) => set("name", e.target.value)} data-contact-name /></Field>
        <Field label={tx("Name (Arabisch)")}><input className={inp} dir="rtl" value={f.name_ar || ""} onChange={(e) => set("name_ar", e.target.value)} /></Field>
        <Field label={tx("Art")}><select className={inp} value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="customer">{tx("Kunde")}</option><option value="supplier">{tx("Lieferant")}</option><option value="both">{tx("Beides")}</option></select></Field>
        <Field label={tx("TRN (15 Ziffern, wenn registriert)")}><input className={inp} inputMode="numeric" value={f.trn || ""} onChange={(e) => set("trn", e.target.value.replace(/\D/g, "").slice(0, 15))} /></Field>
        <Field label={tx("Land")}><input className={inp} maxLength={2} value={f.country || "AE"} onChange={(e) => set("country", e.target.value.toUpperCase())} /></Field>
        {(f.country || "AE") === "AE" && <Field label={tx("Emirat")}><select className={inp} value={f.emirate || ""} onChange={(e) => set("emirate", e.target.value)}><option value="">–</option>{EMIRATES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></Field>}
        <Field label={tx("Adresse")} className="sm:col-span-2"><textarea rows={2} className={inp} value={f.address || ""} onChange={(e) => set("address", e.target.value)} /></Field>
        <Field label={tx("E-Mail")}><input className={inp} value={f.email || ""} onChange={(e) => set("email", e.target.value)} /></Field>
        <Field label={tx("Telefon")}><input className={inp} value={f.phone || ""} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label={tx("Zahlungsziel (Tage, leer = Standard)")}><input className={inp} inputMode="numeric" value={f.payment_days ?? ""} onChange={(e) => set("payment_days", e.target.value.replace(/\D/g, ""))} /></Field>
        <Field label={tx("Peppol-ID (E-Rechnung)")}><input className={inp} value={f.peppol_id || ""} onChange={(e) => set("peppol_id", e.target.value)} /></Field>
        {f.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active !== false} onChange={(e) => set("active", e.target.checked)} />{tx("Aktiv")}</label>}
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-save-contact>{tx("Speichern")}</button></div>
    </Modal>
  );
}

// ---------- Ausgaben ----------
function shrinkReceipt(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error("type")); return; }
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1400 / (img.naturalWidth || 1400), 1400 / (img.naturalHeight || 1400));
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      let q = 0.75, out = c.toDataURL("image/jpeg", q);
      while (out.length > 650000 && q > 0.3) { q -= 0.15; out = c.toDataURL("image/jpeg", q); }
      URL.revokeObjectURL(url); if (out.length > 690000) reject(new Error("size")); else resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("type")); };
    img.src = url;
  });
}
function ExpensesView({ ctx }) {
  const { d } = ctx;
  const [edit, setEdit] = useState(null);
  const [month, setMonth] = useState(isoToday().slice(0, 7));
  const list = d.expenses.filter((e) => !month || e.exp_date.slice(0, 7) === month);
  const sum = (k) => list.reduce((a, e) => a + num(e[k]), 0);
  return (
    <div className="space-y-3" data-expenses>
      <div className="flex flex-wrap items-center gap-2">
        <MonthField value={month} onChange={setMonth} />
        <button type="button" className="text-sm text-teal-700 underline" onClick={() => setMonth("")}>{tx("alle")}</button>
        <span className="flex-1" />
        <button type="button" className={btnPrimary} onClick={() => setEdit({ exp_date: isoToday(), category: "other", vat_recoverable: true, method: "bank", net: "", vat: "", total: "" })} data-new-expense><Plus size={15} />{tx("Neue Ausgabe")}</button>
      </div>
      <div className="grid grid-cols-3 gap-3"><Stat label={tx("Netto")} value={money(sum("net"))} /><Stat label={tx("Vorsteuer")} value={money(list.filter((e) => e.vat_recoverable).reduce((a, e) => a + num(e.vat), 0))} /><Stat label={tx("Gesamt")} value={money(sum("total"))} /></div>
      <div className={`${card} overflow-x-auto scroll-x-hint p-0`}>
        <table className="w-full min-w-[620px] text-sm">
          <thead className="bg-slate-100 text-left text-xs text-slate-700"><tr><th className="px-3 py-2">{tx("Datum")}</th><th className="px-3 py-2">{tx("Kategorie")}</th><th className="px-3 py-2">{tx("Lieferant / Beschreibung")}</th><th className="px-3 py-2 text-right">{tx("Netto")}</th><th className="px-3 py-2 text-right">{tx("MwSt")}</th><th className="px-3 py-2 text-right">{tx("Gesamt")}</th><th className="px-3 py-2">{tx("Beleg")}</th></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-600">{tx("Keine Ausgaben in diesem Zeitraum.")}</td></tr>}
            {list.map((e) => <tr key={e.id} className="cursor-pointer border-t border-slate-300 hover:bg-slate-50" onClick={() => setEdit({ ...e })}><td className="px-3 py-2">{ymd(e.exp_date)}</td><td className="px-3 py-2">{tx((EXPENSE_CATS.find((c) => c[0] === e.category) || [0, e.category])[1])}</td><td className="px-3 py-2">{[(ctx.contactById(e.contact_id) || {}).name, e.description].filter(Boolean).join(" · ") || "—"}</td><td className="px-3 py-2 text-right font-mono">{num(e.net).toFixed(2)}</td><td className="px-3 py-2 text-right font-mono">{num(e.vat).toFixed(2)}{!e.vat_recoverable && num(e.vat) > 0 ? <span title={tx("nicht abziehbar")} className="text-amber-600"> *</span> : null}</td><td className="px-3 py-2 text-right font-mono">{num(e.total).toFixed(2)}</td><td className="px-3 py-2">{e.has_receipt ? "📎" : ""}</td></tr>)}
          </tbody>
        </table>
      </div>
      {edit && <ExpenseDialog ctx={ctx} exp={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
function ExpenseDialog({ ctx, exp, onClose }) {
  const [f, setF] = useState(exp);
  const [newS, setNewS] = useState(false);
  const [rec, setRec] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  useEffect(() => { if (exp.id && exp.has_receipt) ctx.sb.from("acc_receipts").select("data").eq("expense_id", exp.id).maybeSingle().then((r) => { if (!r.error && r.data) setRec(r.data.data); }); }, [exp.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromNet = (v) => { const n = num(v); const vat = f.reverse_charge ? 0 : r2(n * ctx.rate / 100); setF((p) => ({ ...p, net: v, vat: String(vat), total: String(r2(n + vat)) })); };
  const fromTotal = (v) => { const t = num(v); const n = f.reverse_charge ? t : r2(t / (1 + ctx.rate / 100)); setF((p) => ({ ...p, total: v, net: String(n), vat: String(r2(t - n)) })); };
  const suppliers = ctx.d.contacts.filter((c) => c.active && c.kind !== "customer");
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const row = { org_id: ctx.org.orgId, contact_id: f.contact_id || null, exp_date: f.exp_date, category: f.category, description: f.description || null, ref_no: f.ref_no || null, net: r2(num(f.net)), vat: r2(num(f.vat)), total: r2(num(f.total) || num(f.net) + num(f.vat)), vat_recoverable: !!f.vat_recoverable, reverse_charge: !!f.reverse_charge, method: f.method, has_receipt: !!rec };
      const r = f.id ? await ctx.sb.from("acc_expenses").update(row).eq("id", f.id).select("id").single() : await ctx.sb.from("acc_expenses").insert(row).select("id").single();
      if (r.error) throw r.error;
      const id = r.data.id;
      if (rec) { const w = await ctx.sb.from("acc_receipts").upsert({ expense_id: id, org_id: ctx.org.orgId, data: rec }, { onConflict: "expense_id" }); if (w.error) throw w.error; }
      else if (exp.has_receipt) await ctx.sb.from("acc_receipts").delete().eq("expense_id", id);
      await ctx.load(); onClose();
    } catch (e) { setMsg({ kind: "err", text: errText(e) }); }
    setBusy(false);
  };
  const del = async () => { if (!window.confirm(tx("Ausgabe löschen?"))) return; const r = await ctx.sb.from("acc_expenses").delete().eq("id", f.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); onClose(); };
  return (
    <Modal title={f.id ? tx("Ausgabe") : tx("Neue Ausgabe")} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2" data-expense-dialog>
        <Field label={tx("Datum")}><DateField value={f.exp_date} onChange={(v) => set("exp_date", v)} /></Field>
        <Field label={tx("Kategorie")}><select className={inp} value={f.category} onChange={(e) => set("category", e.target.value)} data-exp-cat>{EXPENSE_CATS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></Field>
        <Field label={tx("Lieferant")}>
          <div className="flex gap-2">
            <select className={inp} value={f.contact_id || ""} onChange={(e) => set("contact_id", e.target.value)} data-exp-supplier><option value="">{suppliers.length ? "–" : tx("– noch keine Lieferanten –")}</option>{suppliers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <button type="button" className={btnLight} onClick={() => setNewS(true)} title={tx("Neuer Lieferant")} aria-label={tx("Neuer Lieferant")} data-new-supplier><Plus size={15} /></button>
          </div>
        </Field>
        <Field label={tx("Belegnummer")}><input className={inp} value={f.ref_no || ""} onChange={(e) => set("ref_no", e.target.value)} /></Field>
        <Field label={tx("Beschreibung")} className="sm:col-span-2"><input className={inp} value={f.description || ""} onChange={(e) => set("description", e.target.value)} /></Field>
        <Field label={tx("Netto")}><input className={inp} inputMode="decimal" value={f.net} onChange={(e) => fromNet(e.target.value)} data-exp-net /></Field>
        <Field label={tx("MwSt")}><input className={inp} inputMode="decimal" value={f.vat} onChange={(e) => setF((p) => ({ ...p, vat: e.target.value, total: String(r2(num(p.net) + num(e.target.value))) }))} /></Field>
        <Field label={tx("Gesamt (brutto)")}><input className={inp} inputMode="decimal" value={f.total} onChange={(e) => fromTotal(e.target.value)} data-exp-total /></Field>
        <Field label={tx("Zahlungsart")}><select className={inp} value={f.method} onChange={(e) => set("method", e.target.value)}>{PAY_METHODS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.vat_recoverable} onChange={(e) => set("vat_recoverable", e.target.checked)} />{tx("Vorsteuer abziehbar")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.reverse_charge} onChange={(e) => set("reverse_charge", e.target.checked)} />{tx("Reverse Charge (Leistung aus dem Ausland)")}</label>
        <div className="sm:col-span-2">
          <span className={lbl}>{tx("Beleg (Foto)")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <label className={`${btnLight} cursor-pointer`}><input type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => { const file = e.target.files && e.target.files[0]; if (!file) return; try { setRec(await shrinkReceipt(file)); } catch (er) { setMsg({ kind: "err", text: tx("Bild konnte nicht gelesen werden.") }); } }} />📷 {rec ? tx("Anderes Foto") : tx("Foto hinzufügen")}</label>
            {rec && <button type="button" className="text-sm text-rose-700 underline" onClick={() => setRec(null)}>{tx("Entfernen")}</button>}
          </div>
          {rec && <a href={rec} target="_blank" rel="noreferrer"><img src={rec} alt={tx("Beleg")} className="mt-2 max-h-48 rounded-lg border border-slate-300" /></a>}
        </div>
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex flex-wrap justify-end gap-2">{f.id && <button type="button" className={`${btnDanger} mr-auto`} onClick={del}><Trash2 size={15} />{tx("Löschen")}</button>}<button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} disabled={busy} onClick={save} data-save-expense>{tx("Speichern")}</button></div>
      {newS && <ContactDialog ctx={ctx} contact={{ kind: "supplier", country: "AE", emirate: ctx.s.emirate }} onClose={() => setNewS(false)} onSaved={(c) => { setNewS(false); set("contact_id", c.id); }} />}
    </Modal>
  );
}

// ---------- Gehalt ----------
function PayrollView({ ctx }) {
  const { d, sb, org } = ctx;
  const [ym, setYm] = useState(() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`; });
  const [msg, setMsg] = useState(null);
  const [prof, setProf] = useState(null);
  const [dedSlip, setDedSlip] = useState(null);
  const [loanEdit, setLoanEdit] = useState(null);
  const spesenOn = (org.products || []).includes("spesen"); // 21.12.2026 (Skript 99): freigegebene Spesen mit dem Gehalt erstatten
  const [spOpen, setSpOpen] = useState(null); // { n, sum } freigegebene, noch nicht erstattete Spesen bis Monatsende
  const [payDlg, setPayDlg] = useState(null); // Auszahlung eintragen / ansehen (20.12.2026: mit „Speichern“, Zurücknehmen nur mit Nachfrage)
  const year = Number(ym.slice(0, 4)), month = Number(ym.slice(5, 7));
  const run = d.payruns.find((r) => r.year === year && r.month === month);
  const slips = run ? d.payslips.filter((s) => s.payrun_id === run.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const profOf = Object.fromEntries(d.profiles.map((p) => [p.staff_id, p]));
  const monthEnd = lastDayOf(year, month);
  const activeStaff = d.staff.filter((s) => s.active !== false);
  const withPay = activeStaff.filter((s) => profOf[s.id] && profOf[s.id].active && num(profOf[s.id].basic) > 0);
  const final = run && run.status === "final";
  const liability = d.profiles.filter((p) => p.active).reduce((a, p) => a + gratuity(p.basic, p.join_date, monthEnd), 0);

  const create = async () => {
    setMsg(null);
    if (!withPay.length) { setMsg({ kind: "err", text: tx("Bitte zuerst bei den Mitarbeitenden ein Grundgehalt eintragen.") }); return; }
    const r = await sb.from("acc_payruns").insert({ org_id: org.orgId, year, month, pay_date: monthEnd }).select("*").single();
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    const rows = withPay.map((s) => { const p = profOf[s.id]; const base = { basic: num(p.basic), housing: num(p.housing), transport: num(p.transport), other_allow: num(p.other_allow), overtime_eligible: p.overtime_eligible }; const c = calcSlip(base);
      return { payrun_id: r.data.id, org_id: org.orgId, staff_id: s.id, name: s.name, pay_method: p.pay_method || "wps", basic: base.basic, housing: base.housing, transport: base.transport, other_allow: base.other_allow, ot_amount: 0, unpaid_amount: 0, gross: c.gross, net: c.net, gratuity_accrual: gratuityAccrual(p.basic, p.join_date, monthEnd) }; });
    const w = await sb.from("acc_payslips").insert(rows).select("id, staff_id"); if (w.error) { setMsg({ kind: "err", text: errText(w.error) }); return; }
    // Abzüge: Rente (Emiratis) und fällige Raten von Vorschuss/Darlehen
    const dedRows = [];
    for (const sl of w.data || []) {
      const p = profOf[sl.staff_id] || {}; let pos = 0;
      const pe = pension(p);
      if (pe.employee > 0) dedRows.push({ payslip_id: sl.id, org_id: org.orgId, kind: "pension", label: tx("Rente GPSSA {0} %", pe.empPct), amount: pe.employee, pos: pos++ });
      d.loans.filter((l) => l.staff_id === sl.staff_id && l.active && (l.start_year < year || (l.start_year === year && l.start_month <= month))).forEach((l) => {
        const rest = loanState(l, d.deductions).rest; const amt = r2(Math.min(num(l.installment), rest));
        if (amt > 0) dedRows.push({ payslip_id: sl.id, org_id: org.orgId, kind: "loan", label: l.label || null, amount: amt, loan_id: l.id, pos: pos++ });
      });
    }
    if (dedRows.length) { const x = await sb.from("acc_payslip_deductions").insert(dedRows); if (x.error) { setMsg({ kind: "err", text: errText(x.error) }); return; } }
    for (const sl of w.data || []) {
      const p = profOf[sl.staff_id] || {}; const pe = pension(p);
      const sum = r2(dedRows.filter((x) => x.payslip_id === sl.id).reduce((a, x) => a + x.amount, 0));
      const row = rows.find((x) => x.staff_id === sl.staff_id);
      const c = calcSlip({ ...row, other_deduction: sum, overtime_eligible: p.overtime_eligible });
      await sb.from("acc_payslips").update({ other_deduction: sum, pension_employee: pe.employee, pension_employer: pe.employer, net: c.net }).eq("id", sl.id);
    }
    await syncSpesen(r.data.id, true);
    await ctx.load();
  };
  const saveSlip = async (s, patch) => {
    const p = profOf[s.staff_id] || {};
    const m = { ...s, ...patch, overtime_eligible: p.overtime_eligible };
    const c = calcSlip(m);
    const row = { ot_hours: num(m.ot_hours), ot_night_hours: num(m.ot_night_hours), unpaid_days: num(m.unpaid_days), bonus: num(m.bonus), other_deduction: num(m.other_deduction), deduction_note: m.deduction_note || null, ot_amount: c.ot_amount, unpaid_amount: c.unpaid_amount, gross: c.gross, net: c.net };
    const r = await sb.from("acc_payslips").update(row).eq("id", s.id);
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load();
  };
  // Freigegebene, noch nicht erstattete Spesen (bis Monatsende) den Gehaltszetteln dieses Laufs zuordnen
  const syncSpesen = async (runId, quiet) => {
    if (!spesenOn) return true;
    const sl = await sb.from("acc_payslips").select("*").eq("payrun_id", runId);
    if (sl.error) { setMsg({ kind: "err", text: errText(sl.error) }); return false; }
    const list = sl.data || []; if (!list.length) return true;
    const ids = list.map((x) => x.id);
    const un = await sb.from("expenses").update({ reimbursed_slip: null }).in("reimbursed_slip", ids);
    if (un.error) { setMsg({ kind: "err", text: errText(un.error) }); return false; }
    const ex = await sb.from("expenses").select("id, staff_id, amount").eq("org_id", org.orgId).eq("status", "approved").is("reimbursed_slip", null).lte("day", monthEnd).in("staff_id", list.map((x) => x.staff_id));
    if (ex.error) { setMsg({ kind: "err", text: errText(ex.error) }); return false; }
    for (const slip of list) {
      const mine = (ex.data || []).filter((e) => e.staff_id === slip.staff_id);
      if (mine.length) { const u = await sb.from("expenses").update({ reimbursed_slip: slip.id }).in("id", mine.map((e) => e.id)); if (u.error) { setMsg({ kind: "err", text: errText(u.error) }); return false; } }
      const reimb = r2(mine.reduce((a, e) => a + num(e.amount), 0));
      if (reimb !== r2(num(slip.reimb))) {
        const c = calcSlip({ ...slip, reimb, overtime_eligible: (profOf[slip.staff_id] || {}).overtime_eligible });
        const u2 = await sb.from("acc_payslips").update({ reimb, net: c.net }).eq("id", slip.id);
        if (u2.error) { setMsg({ kind: "err", text: errText(u2.error) }); return false; }
      }
    }
    if (!quiet) setMsg({ kind: "ok", text: tx("Spesen übernommen ✓") });
    return true;
  };
  // offene (freigegebene, nicht erstattete) Spesen für den Hinweis im Entwurf
  useEffect(() => {
    if (!spesenOn || !run || run.status === "final") { setSpOpen(null); return; }
    let on = true;
    sb.from("expenses").select("amount, staff_id").eq("org_id", org.orgId).eq("status", "approved").is("reimbursed_slip", null).lte("day", monthEnd)
      .then((r) => { if (on) setSpOpen(r.error ? null : { n: (r.data || []).length, sum: r2((r.data || []).reduce((a, e) => a + num(e.amount), 0)), noSlip: (r.data || []).filter((e) => !slips.some((s) => s.staff_id === e.staff_id)).length }); });
    return () => { on = false; };
  }, [spesenOn, run && run.id, run && run.status, d.payslips, monthEnd]); // eslint-disable-line react-hooks/exhaustive-deps
  const finalize = async () => { if (!window.confirm(tx("Gehaltslauf abschließen? Danach sind die Gehaltszettel gesperrt."))) return; const r = await sb.from("acc_payruns").update({ status: "final" }).eq("id", run.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); };
  const remove = async () => { if (!window.confirm(tx("Entwurf des Gehaltslaufs löschen?"))) return; const r = await sb.from("acc_payruns").delete().eq("id", run.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); };
  const print = (list) => { if (!openHtml(payslipsHtml({ slips: list.map((s) => ({ ...s, deductions: d.deductions.filter((x) => x.payslip_id === s.id).map((x) => ({ ...x, label: x.kind === "pension" ? "" : x.label })) })), seller: ctx.seller(), lh: ctx.lh, year, month, profiles: profOf }))) setMsg({ kind: "warn", text: tx("Bitte Pop-ups für diese Seite erlauben.") }); };
  const sifRows = slips.filter((s) => (s.pay_method || "wps") === "wps").map((s) => ({ ...s, ...(profOf[s.staff_id] || {}), name: s.name, net: s.net, ot_amount: s.ot_amount, bonus: s.bonus, unpaid_days: s.unpaid_days }));
  const handSlips = slips.filter((s) => s.pay_method === "cash" || s.pay_method === "cheque");
  const paidCount = slips.filter((s) => s.paid_on).length;
  // Auszahlung: auch nach dem Abschließen erlaubt (SQL 77)
  const setPay = async (s, patch) => { const r = await sb.from("acc_payslips").update(patch).eq("id", s.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); };
  const receipts = (list) => { if (!openHtml(cashReceiptsHtml({ slips: list, seller: ctx.seller(), lh: ctx.lh, year, month }))) setMsg({ kind: "warn", text: tx("Bitte Pop-ups für diese Seite erlauben.") }); };
  const sifIssues = run && sifRows.length ? sifProblems(sifRows, ctx.s.wps_employer_id, ctx.s.wps_routing) : [];
  const sif = () => { const f = buildSif({ employerId: ctx.s.wps_employer_id, routing: ctx.s.wps_routing, year, month, rows: sifRows }); fileDownload(f.name, f.text, "text/plain"); };
  const tot = (k) => slips.reduce((a, s) => a + num(s[k]), 0);

  return (
    <div className="space-y-4" data-payroll>
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="font-medium text-slate-800">{tx("Gehaltsdaten der Mitarbeitenden")}</div><span className="text-xs text-slate-600">{tx("Abfindung (Rückstellung gesamt): {0}", money(liability))}</span></div>
        {!activeStaff.length && <p className="text-sm text-slate-600">{tx("Noch keine Mitarbeitenden. Personen legen Sie im Dienstplan oder unter „Zugänge“ an.")}</p>}
        <div className="overflow-x-auto scroll-x-hint">
          <table className="ga-tbl w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-slate-700"><tr><th className="py-1">{tx("Name")}</th><th className="py-1 text-right">{tx("Grundgehalt")}</th><th className="py-1 text-right">{tx("Zulagen")}</th><th className="py-1 text-right">{tx("Gesamt/Monat")}</th><th className="py-1">{tx("Eintritt")}</th><th className="py-1">WPS</th><th /></tr></thead>
            <tbody>
              {activeStaff.map((s) => { const p = profOf[s.id]; const all = p ? num(p.housing) + num(p.transport) + num(p.other_allow) : 0;
                // 21.12.2026: oben steht die übliche Zahlart aus den Gehaltsdaten (Änderung sofort sichtbar);
                // weicht der aktuelle Gehaltslauf ab, steht darunter klein „dieser Monat: …“. „fehlt“ sagt genau, was für WPS fehlt.
                const sl = slips.find((x) => x.staff_id === s.id); const method = (p && p.pay_method) || "wps";
                const mName = (k) => tx((SALARY_METHODS.find((m) => m[0] === k) || [0, ""])[1]);
                const monthDiff = sl && (sl.pay_method || "wps") !== method;
                const wpsMiss = p ? [!/^[0-9]{14}$/.test(p.mol_id || "") && tx("MOL-Nr."), !p.iban && "IBAN", !/^[0-9]{9}$/.test(p.routing || "") && tx("Routing-Nr.")].filter(Boolean) : [];
                const wpsOk = p && !wpsMiss.length; return (
                <tr key={s.id} className={`border-t border-slate-300 ${p && !p.active ? "opacity-50" : ""}`}>
                  <td className="py-1.5">{s.name}{p && p.job_title ? <span className="text-slate-600"> · {p.job_title}</span> : null}</td>
                  <td className="py-1.5 text-right font-mono">{p ? num(p.basic).toFixed(2) : "—"}</td>
                  <td className="py-1.5 text-right font-mono">{p ? all.toFixed(2) : "—"}</td>
                  <td className="py-1.5 text-right font-mono">{p ? (num(p.basic) + all).toFixed(2) : "—"}</td>
                  <td className="py-1.5">{p && p.join_date ? ymd(p.join_date) : "—"}</td>
                  <td className="py-1.5" data-wps-col={s.name}>{p ? <>{method !== "wps" ? <span className="text-slate-600">{mName(method)}</span> : wpsOk ? <span className="text-emerald-700">✓</span> : <span className="text-amber-700" title={tx("Für WPS fehlt: {0}", wpsMiss.join(", "))}>{tx("fehlt: {0}", wpsMiss.join(", "))}</span>}
                    {monthDiff && <span className="block text-[11px] text-slate-500" data-wps-month={s.name}>{tx("dieser Monat: {0}", mName(sl.pay_method || "wps"))}{sl.paid_on ? ` ✓ ${ymd(sl.paid_on)}` : ""}</span>}</> : ""}</td>
                  <td className="py-1.5 text-right"><button type="button" className={btnLight} onClick={() => setProf({ staff_id: s.id, name: s.name, ...(p || { active: true, overtime_eligible: true }) })} data-edit-pay={s.name}>{p ? tx("Ändern") : tx("Gehalt eintragen")}</button></td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
      </div>

      <div className={card}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="font-medium text-slate-800">{tx("Gehaltslauf")}</div>
          <MonthField value={ym} onChange={(v) => v && setYm(v)} data-pay-month />
          {run && <span className={`${chip} ${TONE[final ? "emerald" : "amber"]}`}>{final ? tx("Abgeschlossen") : tx("Entwurf")}</span>}
          <span className="flex-1" />
          {!run && <button type="button" className={btnPrimary} onClick={create} data-create-run><Plus size={15} />{tx("Gehaltslauf anlegen")}</button>}
          {run && <button type="button" className={btnLight} onClick={() => print(slips)} data-print-slips><Printer size={15} />{tx("Alle Gehaltszettel")}</button>}
          {run && sifRows.length > 0 && <button type="button" className={btnLight} onClick={sif} data-sif><Download size={15} />{tx("WPS-Datei (SIF)")}</button>}
          {run && handSlips.length > 0 && <button type="button" className={btnLight} onClick={() => receipts(handSlips)} data-receipts><Printer size={15} />{tx("Quittungen bar/Scheck ({0})", handSlips.length)}</button>}
          {run && !final && <button type="button" className={btnPrimary} onClick={finalize} data-finalize><Check size={15} />{tx("Abschließen")}</button>}
          {run && !final && <button type="button" className={btnDanger} onClick={remove}><Trash2 size={15} /></button>}
        </div>
        {!run && <p className="text-sm text-slate-600">{tx("Für {0} gibt es noch keinen Gehaltslauf. „Anlegen“ übernimmt Grundgehalt und Zulagen von {1} Personen.", `${tx(MONTHS[month - 1])} ${year}`, withPay.length)}</p>}
        {run && (
          <div className="overflow-x-auto scroll-x-hint">
            <table className="ga-tbl w-full min-w-[1040px] text-sm" data-slips>
              <thead className="text-left text-xs text-slate-700"><tr><th className="py-1">{tx("Name")}</th><th className="py-1 text-right">{tx("Fest")}</th><th className="py-1">{tx("Überstd.")}</th><th className="py-1">{tx("Nacht-Überstd.")}</th><th className="py-1">{tx("Tage unbezahlt")}</th><th className="py-1">{tx("Bonus")}</th><th className="py-1">{tx("Abzug")}</th><th className="py-1 text-right">{tx("Brutto")}</th>{spesenOn && <th className="py-1 text-right">{tx("Spesen")}</th>}<th className="py-1 text-right">{tx("Netto")}</th><th className="py-1 text-right">{tx("Abfindung/Monat")}</th><th className="py-1">{tx("Auszahlung")}</th><th /></tr></thead>
              <tbody>
                {slips.map((s) => { const cell = (k, w = "w-16") => final
                  // 21.12.2026: abgeschlossener Monat – nur der Wert, kein (gesperrtes) Eingabefeld
                  ? <span className={`inline-block ${w} px-1.5 text-right font-mono text-slate-700`} data-slip-ro={`${s.name}|${k}`}>{num(s[k]) ? String(num(s[k])) : "–"}</span>
                  : <input key={`${s.id}-${k}-${s[k]}`} className={`${inpBase} ${w} px-1.5 text-right`} disabled={final} inputMode="decimal" defaultValue={num(s[k]) || ""} placeholder="0" onBlur={(e) => { if (num(e.target.value) !== num(s[k])) saveSlip(s, { [k]: e.target.value }); }} data-slip={`${s.name}|${k}`} />; return (
                  <tr key={s.id} className="border-t border-slate-300">
                    <td className="py-1.5 whitespace-nowrap">{s.name}</td>
                    <td className="py-1.5 text-right font-mono">{(num(s.basic) + num(s.housing) + num(s.transport) + num(s.other_allow)).toFixed(2)}</td>
                    <td className="py-1.5">{cell("ot_hours")}</td><td className="py-1.5">{cell("ot_night_hours")}</td><td className="py-1.5">{cell("unpaid_days")}</td><td className="py-1.5">{cell("bonus", "w-20")}</td><td className="py-1.5"><button type="button" className={final ? "w-24 rounded px-1.5 py-1 text-right font-mono text-slate-700 hover:bg-slate-100" : `${inpBase} w-24 text-right font-mono hover:bg-slate-50`} onClick={() => setDedSlip(s)} data-ded={s.name} title={tx("Abzüge ansehen / ändern")}>{num(s.other_deduction) ? num(s.other_deduction).toFixed(2) : "0"} ›</button></td>
                    <td className="py-1.5 text-right font-mono">{num(s.gross).toFixed(2)}</td>
                    {spesenOn && <td className="py-1.5 text-right font-mono text-slate-700" data-slip-reimb={s.name} title={tx("Freigegebene Spesen, mit diesem Gehalt erstattet")}>{num(s.reimb) ? `+${num(s.reimb).toFixed(2)}` : "–"}</td>}
                    <td className="py-1.5 text-right font-mono font-semibold" data-slip-net={s.name}>{num(s.net).toFixed(2)}</td>
                    <td className="py-1.5 text-right font-mono text-slate-600">{num(s.gratuity_accrual).toFixed(2)}</td>
                    <td className="py-1.5" data-pay={s.name}>
                      <div className="flex items-center gap-1">
                        <select className={`${inpBase} px-1.5 py-1 text-xs`} value={s.pay_method || "wps"} disabled={!!s.paid_on} title={s.paid_on ? tx("Schon bezahlt – zum Ändern erst die Zahlung zurücknehmen.") : undefined} onChange={(e) => setPay(s, { pay_method: e.target.value })} aria-label={tx("Zahlart")} data-pay-method={s.name}>{SALARY_METHODS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select>
                        {s.paid_on
                          ? <button type="button" className={`${chip} ${TONE.emerald}`} title={tx("Auszahlung ansehen")} onClick={() => setPayDlg(s)} data-paid={s.name}>✓ {ymd(s.paid_on)}</button>
                          : <button type="button" className={`${chip} ${TONE.amber}`} onClick={() => setPayDlg(s)} data-mark-paid={s.name}>{tx("bezahlt?")}</button>}
                      </div>
                      {s.paid_ref && <div className="text-[10px] text-slate-600">{tx("Nr.")} {s.paid_ref}</div>}
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap"><button type="button" className="rounded p-1.5 text-slate-600 hover:bg-slate-100" onClick={() => print([s])} aria-label={tx("Gehaltszettel")} title={tx("Gehaltszettel")}><Printer size={15} /></button>{(s.pay_method === "cash" || s.pay_method === "cheque") && <button type="button" className="rounded p-1.5 text-slate-600 hover:bg-slate-100" onClick={() => receipts([s])} title={tx("Quittung zum Unterschreiben")} aria-label={tx("Quittung zum Unterschreiben")} data-receipt={s.name}>✍</button>}</td>
                  </tr>
                ); })}
                <tr className="border-t-2 border-slate-500 font-semibold"><td className="py-1.5">{tx("Summe")}</td><td /><td colSpan={5} /><td className="py-1.5 text-right font-mono">{tot("gross").toFixed(2)}</td>{spesenOn && <td className="py-1.5 text-right font-mono">{tot("reimb") ? `+${tot("reimb").toFixed(2)}` : "–"}</td>}<td className="py-1.5 text-right font-mono">{tot("net").toFixed(2)}</td><td className="py-1.5 text-right font-mono">{tot("gratuity_accrual").toFixed(2)}</td><td className="py-1.5 text-xs font-normal text-slate-600">{tx("{0} von {1} bezahlt", paidCount, slips.length)}</td><td /></tr>
              </tbody>
            </table>
            {spesenOn && !final && spOpen && spOpen.n > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900" data-spesen-open>
                <span>{tx("{0} freigegebene Spesen ({1}) sind noch nicht in diesem Gehaltslauf.", spOpen.n, spOpen.sum.toFixed(2))}{spOpen.noSlip ? " " + tx("{0} davon gehören Personen ohne Gehaltszettel.", spOpen.noSlip) : ""}</span>
                <button type="button" className={btnLight} onClick={async () => { if (await syncSpesen(run.id)) await ctx.load(); }} data-spesen-sync>{tx("Spesen übernehmen")}</button>
              </div>
            )}
            {spesenOn && <p className="mt-2 text-[11px] text-slate-600">{tx("Spesen: In der Spesen-App freigegebene Ausgaben bis Monatsende werden mit dem Gehalt erstattet (zählen zum Netto, nicht zum Gehalt).")}</p>}
            <p className="mt-2 text-[11px] text-slate-600">{tx("Überstunden: Stundenlohn = Grundgehalt ÷ 30 ÷ 8; +25 %, nachts (22–4 Uhr) +50 %. Unbezahlte Tage: (Grundgehalt + Zulagen) ÷ 30 je Tag. Abfindung: 21 Tage Grundgehalt je Jahr (ab 5 Jahren 30 Tage).")}</p>
            {sifIssues.length > 0 && <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800"><b>{tx("Für die WPS-Datei fehlt noch:")}</b><ul className="list-disc pl-4">{sifIssues.map((x) => <li key={x}>{tx(x)}</li>)}</ul></div>}
          </div>
        )}
        <Msg msg={msg} />
      </div>
      <div className={card} data-loans>
        <div className="mb-2 flex flex-wrap items-center gap-2"><div className="font-medium text-slate-800">{tx("Vorschüsse & Darlehen")}</div><span className="flex-1" /><button type="button" className={btnLight} onClick={() => setLoanEdit({ kind: "advance", given_on: isoToday(), start: ym, active: true })} data-new-loan><Plus size={15} />{tx("Neu")}</button></div>
        {!d.loans.length && <p className="text-sm text-slate-600">{tx("Noch keine. Die Monatsrate wird bei jedem neuen Gehaltslauf automatisch abgezogen, bis alles zurückgezahlt ist.")}</p>}
        {d.loans.length > 0 && (
          <div className="overflow-x-auto scroll-x-hint"><table className="ga-tbl w-full min-w-[620px] text-sm">
            <thead className="text-left text-xs text-slate-700"><tr><th className="py-1">{tx("Name")}</th><th className="py-1">{tx("Art")}</th><th className="py-1">{tx("Ausgezahlt")}</th><th className="py-1 text-right">{tx("Betrag")}</th><th className="py-1 text-right">{tx("Rate/Monat")}</th><th className="py-1 text-right">{tx("Zurückgezahlt")}</th><th className="py-1 text-right">{tx("Rest")}</th><th /></tr></thead>
            <tbody>{d.loans.map((l) => { const st = loanState(l, d.deductions); const nm = (d.staff.find((x) => x.id === l.staff_id) || {}).name || "—"; return (
              <tr key={l.id} className={`border-t border-slate-300 ${!l.active || st.rest <= 0 ? "opacity-60" : ""}`}>
                <td className="py-1.5">{nm}</td><td className="py-1.5">{tx(l.kind === "loan" ? "Darlehen" : "Vorschuss")}{l.label ? ` · ${l.label}` : ""}</td><td className="py-1.5">{ymd(l.given_on)}</td>
                <td className="py-1.5 text-right font-mono">{num(l.amount).toFixed(2)}</td><td className="py-1.5 text-right font-mono">{num(l.installment).toFixed(2)}</td><td className="py-1.5 text-right font-mono">{st.paid.toFixed(2)}</td>
                <td className="py-1.5 text-right font-mono font-semibold" data-loan-rest={nm}>{st.rest <= 0 ? <span className="text-emerald-700">{tx("erledigt")}</span> : st.rest.toFixed(2)}</td>
                <td className="py-1.5 text-right"><button type="button" className={btnLight} onClick={() => setLoanEdit({ ...l, start: `${l.start_year}-${String(l.start_month).padStart(2, "0")}` })}>{tx("Ändern")}</button></td>
              </tr>
            ); })}</tbody>
          </table></div>
        )}
      </div>
      {prof && <ProfileDialog ctx={ctx} p={prof} onClose={() => setProf(null)} />}
      {dedSlip && <DeductionsDialog ctx={ctx} slip={dedSlip} final={final} onClose={() => setDedSlip(null)} />}
      {payDlg && <PayDialog slip={slips.find((x) => x.id === payDlg.id) || payDlg} final={final} isOwner={ctx.org.role === "owner"} onSave={async (patch) => { await setPay(payDlg, patch); setPayDlg(null); }} onClose={() => setPayDlg(null)} />}
      {loanEdit && <LoanDialog ctx={ctx} loan={loanEdit} onClose={() => setLoanEdit(null)} />}
    </div>
  );
}

// Abzüge eines Gehaltszettels: Zeilen mit Art; Rente wird aus dem Profil berechnet
// Auszahlung eines Gehaltszettels: Datum + Nummer, erst mit „Speichern“; Zurücknehmen nur mit Nachfrage,
// nach dem Abschließen des Gehaltslaufs nur durch den Inhaber (20.12.2026)
function PayDialog({ slip, final, isOwner, onSave, onClose }) {
  const [on, setOn] = useState(slip.paid_on || isoToday());
  const [ref, setRef] = useState(slip.paid_ref || "");
  const [busy, setBusy] = useState(false);
  const method = slip.pay_method || "wps";
  const mName = tx((SALARY_METHODS.find((m) => m[0] === method) || [0, method])[1]);
  const refLabel = method === "cheque" ? tx("Scheck-Nummer") : method === "cash" ? tx("Quittungs-Nr. (optional)") : tx("Referenz (optional)");
  const paid = !!slip.paid_on;
  const save = async () => { setBusy(true); await onSave({ paid_on: on || isoToday(), paid_ref: ref.trim() || null }); setBusy(false); };
  const undo = async () => {
    if (!window.confirm(tx("Auszahlung an {0} vom {1} wirklich zurücknehmen? Der Gehaltszettel gilt dann wieder als nicht bezahlt.", slip.name, ymd(slip.paid_on)))) return;
    setBusy(true); await onSave({ paid_on: null, paid_ref: null }); setBusy(false);
  };
  const canUndo = !final || isOwner;
  return (
    <Modal title={paid ? tx("Auszahlung: {0}", slip.name) : tx("Als bezahlt eintragen: {0}", slip.name)} onClose={onClose}>
      <div className="space-y-3" data-pay-dialog>
        <div className="text-sm text-slate-700">{tx("Netto")}: <b className="font-mono">{num(slip.net).toFixed(2)}</b> · {tx("Zahlart")}: {mName}</div>
        {paid ? (
          <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">✓ {tx("Bezahlt am {0}", ymd(slip.paid_on))}{slip.paid_ref ? ` · ${tx("Nr.")} ${slip.paid_ref}` : ""}</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={tx("Bezahlt am")}><input type="date" className={inp} value={on} onChange={(e) => setOn(e.target.value)} data-pay-date /></Field>
            <Field label={refLabel}><input className={inp} value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} data-pay-ref /></Field>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {paid && (canUndo
            ? <button type="button" className={btnDanger} onClick={undo} disabled={busy} data-pay-undo>{tx("Zahlung zurücknehmen")}</button>
            : <span className="mr-auto text-xs text-slate-500">{tx("Gehaltslauf abgeschlossen – zurücknehmen kann nur der Inhaber.")}</span>)}
          <button type="button" className={btnLight} onClick={onClose}>{paid ? tx("Schließen") : tx("Abbrechen")}</button>
          {!paid && <button type="button" className={btnPrimary} onClick={save} disabled={busy} data-pay-save>{tx("Speichern")}</button>}
        </div>
      </div>
    </Modal>
  );
}

function DeductionsDialog({ ctx, slip, final, onClose }) {
  const { d, sb, org } = ctx;
  const prof = d.profiles.find((p) => p.staff_id === slip.staff_id) || {};
  const [rows, setRows] = useState(() => d.deductions.filter((x) => x.payslip_id === slip.id).map((x) => ({ ...x })));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const pe = pension(prof);
  const setRow = (i, k, v) => setRows((p) => p.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const loansOf = d.loans.filter((l) => l.staff_id === slip.staff_id);
  const sum = r2(rows.reduce((a, r) => a + num(r.amount), 0));
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const del = await sb.from("acc_payslip_deductions").delete().eq("payslip_id", slip.id); if (del.error) throw del.error;
      const keep = rows.filter((r) => num(r.amount) > 0);
      if (keep.length) { const ins = await sb.from("acc_payslip_deductions").insert(keep.map((r, i) => ({ payslip_id: slip.id, org_id: org.orgId, kind: r.kind, label: r.label || null, amount: r2(num(r.amount)), loan_id: r.kind === "loan" ? r.loan_id || null : null, pos: i }))); if (ins.error) throw ins.error; }
      const tot = r2(keep.reduce((a, r) => a + num(r.amount), 0));
      const penE = r2(keep.filter((r) => r.kind === "pension").reduce((a, r) => a + num(r.amount), 0));
      const c = calcSlip({ ...slip, other_deduction: tot, overtime_eligible: prof.overtime_eligible });
      const up = await sb.from("acc_payslips").update({ other_deduction: tot, pension_employee: penE, pension_employer: penE > 0 ? pe.employer : 0, net: c.net }).eq("id", slip.id); if (up.error) throw up.error;
      await ctx.load(); onClose();
    } catch (e) { setMsg({ kind: "err", text: errText(e) }); }
    setBusy(false);
  };
  return (
    <Modal title={tx("Abzüge – {0}", slip.name)} onClose={onClose}>
      <div className="space-y-2" data-ded-dialog>
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <Field label={tx("Art")}><select className={inpBase} disabled={final} value={r.kind} onChange={(e) => setRow(i, "kind", e.target.value)}>{DED_KINDS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></Field>
            {r.kind === "loan" && loansOf.length > 0 && <Field label={tx("Darlehen")}><select className={inpBase} disabled={final} value={r.loan_id || ""} onChange={(e) => setRow(i, "loan_id", e.target.value)}><option value="">–</option>{loansOf.map((l) => <option key={l.id} value={l.id}>{l.label || tx(l.kind === "loan" ? "Darlehen" : "Vorschuss")} · {tx("Rest {0}", loanState(l, d.deductions.filter((x) => x.payslip_id !== slip.id)).rest.toFixed(2))}</option>)}</select></Field>}
            <Field label={tx("Text auf dem Gehaltszettel")} className="min-w-[140px] flex-1"><input className={inp} disabled={final} value={r.label || ""} onChange={(e) => setRow(i, "label", e.target.value)} /></Field>
            <Field label={tx("Betrag")}><input className={`${inpBase} w-28 text-right`} disabled={final} inputMode="decimal" value={r.amount} onChange={(e) => setRow(i, "amount", e.target.value)} data-ded-amount /></Field>
            {!final && <button type="button" className="mb-1 rounded p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600" onClick={() => setRows((p) => p.filter((_, j) => j !== i))} aria-label={tx("Löschen")}><Trash2 size={15} /></button>}
          </div>
        ))}
        {!rows.length && <p className="text-sm text-slate-600">{tx("Keine Abzüge.")}</p>}
        {!final && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnLight} onClick={() => setRows((p) => [...p, { kind: "other", label: "", amount: "" }])} data-add-ded><Plus size={15} />{tx("Abzug")}</button>
            {pe.employee > 0 && !rows.some((r) => r.kind === "pension") && <button type="button" className={btnLight} onClick={() => setRows((p) => [...p, { kind: "pension", label: tx("Rente GPSSA {0} %", pe.empPct), amount: pe.employee }])}><Plus size={15} />{tx("Rente {0}", pe.employee.toFixed(2))}</button>}
          </div>
        )}
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm"><div className="flex justify-between font-semibold"><span>{tx("Summe Abzüge")}</span><span className="font-mono">{sum.toFixed(2)}</span></div>
          {pe.employer > 0 && <div className="mt-1 text-[11px] text-slate-600">{tx("Rente: Beitragsgehalt {0}; Arbeitnehmer {1} % = {2}, Arbeitgeber {3} % = {4} (Kosten der Firma, nicht abgezogen).", pe.base.toFixed(2), pe.empPct, pe.employee.toFixed(2), pe.erPct, pe.employer.toFixed(2))}</div>}
        </div>
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{final ? tx("Schließen") : tx("Abbrechen")}</button>{!final && <button type="button" className={btnPrimary} disabled={busy} onClick={save} data-save-ded>{tx("Speichern")}</button>}</div>
    </Modal>
  );
}

function LoanDialog({ ctx, loan, onClose }) {
  const { d, sb, org } = ctx;
  const [f, setF] = useState(loan);
  const [msg, setMsg] = useState(null);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const used = f.id && d.deductions.some((x) => x.loan_id === f.id);
  const n = num(f.installment) > 0 ? Math.ceil(num(f.amount) / num(f.installment)) : 0;
  const save = async () => {
    if (!f.staff_id) { setMsg({ kind: "err", text: tx("Bitte eine Person wählen.") }); return; }
    if (num(f.amount) <= 0 || num(f.installment) <= 0) { setMsg({ kind: "err", text: tx("Bitte Betrag und Monatsrate eintragen.") }); return; }
    const row = { org_id: org.orgId, staff_id: f.staff_id, kind: f.kind, label: f.label || null, amount: r2(num(f.amount)), installment: r2(Math.min(num(f.installment), num(f.amount))), given_on: f.given_on, start_year: Number(f.start.slice(0, 4)), start_month: Number(f.start.slice(5, 7)), active: f.active !== false };
    const r = f.id ? await sb.from("acc_loans").update(row).eq("id", f.id) : await sb.from("acc_loans").insert(row);
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); onClose();
  };
  const del = async () => { if (!window.confirm(tx("Löschen?"))) return; const r = await sb.from("acc_loans").delete().eq("id", f.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); onClose(); };
  return (
    <Modal title={f.id ? tx("Vorschuss / Darlehen") : tx("Neuer Vorschuss / neues Darlehen")} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2" data-loan-dialog>
        <Field label={tx("Person")}><select className={inp} value={f.staff_id || ""} onChange={(e) => set("staff_id", e.target.value)} data-loan-staff><option value="">{tx("– wählen –")}</option>{d.staff.filter((s) => s.active !== false).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label={tx("Art")}><select className={inp} value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="advance">{tx("Vorschuss")}</option><option value="loan">{tx("Darlehen")}</option></select></Field>
        <Field label={tx("Betrag (AED)")}><input className={inp} inputMode="decimal" value={f.amount ?? ""} onChange={(e) => set("amount", e.target.value)} data-loan-amount /></Field>
        <Field label={tx("Monatsrate (AED)")}><input className={inp} inputMode="decimal" value={f.installment ?? ""} onChange={(e) => set("installment", e.target.value)} data-loan-rate /></Field>
        <Field label={tx("Ausgezahlt am")}><DateField value={f.given_on || ""} onChange={(v) => set("given_on", v)} /></Field>
        <Field label={tx("Erste Rate im Monat")}><MonthField value={f.start || ""} onChange={(v) => set("start", v)} data-loan-start /></Field>
        <Field label={tx("Notiz")} className="sm:col-span-2"><input className={inp} value={f.label || ""} onChange={(e) => set("label", e.target.value)} /></Field>
        {n > 0 && <div className="sm:col-span-2 text-sm text-slate-600">{tx("{0} Monatsraten", n)}</div>}
        {f.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active !== false} onChange={(e) => set("active", e.target.checked)} />{tx("Raten weiter abziehen")}</label>}
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex flex-wrap justify-end gap-2">{f.id && !used && <button type="button" className={`${btnDanger} mr-auto`} onClick={del}><Trash2 size={15} />{tx("Löschen")}</button>}<button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-save-loan>{tx("Speichern")}</button></div>
    </Modal>
  );
}
function ProfileDialog({ ctx, p, onClose }) {
  const [f, setF] = useState(p);
  const [msg, setMsg] = useState(null);
  const set = (k, v) => setF((q) => ({ ...q, [k]: v }));
  const save = async () => {
    if (f.mol_id && !/^[0-9]{14}$/.test(f.mol_id)) { setMsg({ kind: "err", text: tx("Die MOHRE Personal ID hat 14 Ziffern.") }); return; }
    if (f.routing && !/^[0-9]{9}$/.test(f.routing)) { setMsg({ kind: "err", text: tx("Der Routing Code hat 9 Ziffern.") }); return; }
    const iban = String(f.iban || "").replace(/\s/g, "").toUpperCase();
    if (iban && !/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(iban)) { setMsg({ kind: "err", text: tx("Bitte die IBAN prüfen.") }); return; }
    const row = { staff_id: f.staff_id, org_id: ctx.org.orgId, basic: r2(num(f.basic)), housing: r2(num(f.housing)), transport: r2(num(f.transport)), other_allow: r2(num(f.other_allow)), join_date: f.join_date || null, job_title: f.job_title || null, mol_id: f.mol_id || null, emirates_id: f.emirates_id || null, iban: iban || null, routing: f.routing || null, overtime_eligible: f.overtime_eligible !== false, active: f.active !== false, pay_method: f.pay_method || "wps", is_national: !!f.is_national, pension_scheme: f.pension_scheme || "new", pension_salary: f.pension_salary === "" || f.pension_salary == null ? null : r2(num(f.pension_salary)) };
    const r = await ctx.sb.from("acc_pay_profiles").upsert(row, { onConflict: "staff_id" });
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); onClose();
  };
  const total = num(f.basic) + num(f.housing) + num(f.transport) + num(f.other_allow);
  return (
    <Modal title={tx("Gehalt – {0}", f.name)} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-2" data-profile-dialog>
        <Field label={tx("Grundgehalt / Monat (AED)")}><input className={inp} inputMode="decimal" value={f.basic ?? ""} onChange={(e) => set("basic", e.target.value)} data-basic /></Field>
        <Field label={tx("Wohnzulage")}><input className={inp} inputMode="decimal" value={f.housing ?? ""} onChange={(e) => set("housing", e.target.value)} data-housing /></Field>
        <Field label={tx("Fahrtzulage")}><input className={inp} inputMode="decimal" value={f.transport ?? ""} onChange={(e) => set("transport", e.target.value)} /></Field>
        <Field label={tx("Weitere Zulagen")}><input className={inp} inputMode="decimal" value={f.other_allow ?? ""} onChange={(e) => set("other_allow", e.target.value)} /></Field>
        <div className="sm:col-span-2 text-sm text-slate-600">{tx("Gesamt je Monat: {0} · Abfindung bisher: {1}", money(total), money(gratuity(f.basic, f.join_date, isoToday())))}</div>
        <Field label={tx("Eintrittsdatum")}><DateField value={f.join_date || ""} onChange={(v) => set("join_date", v)} data-join /></Field>
        <Field label={tx("Stelle")}><input className={inp} value={f.job_title || ""} onChange={(e) => set("job_title", e.target.value)} /></Field>
        <Field label={tx("MOHRE Personal ID (14 Ziffern)")}><input className={inp} inputMode="numeric" value={f.mol_id || ""} onChange={(e) => set("mol_id", e.target.value.replace(/\D/g, "").slice(0, 14))} /></Field>
        <Field label={tx("Emirates ID")}><input className={inp} value={f.emirates_id || ""} onChange={(e) => set("emirates_id", e.target.value)} /></Field>
        <Field label={tx("IBAN")}><input className={inp} value={f.iban || ""} onChange={(e) => set("iban", e.target.value.toUpperCase())} /></Field>
        <Field label={tx("Gehalt wird gezahlt per")}><select className={inp} value={f.pay_method || "wps"} onChange={(e) => set("pay_method", e.target.value)} data-prof-pay>{SALARY_METHODS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></Field>
        <Field label={tx("Routing Code der Bank (9 Ziffern)")}><input className={inp} inputMode="numeric" value={f.routing || ""} onChange={(e) => set("routing", e.target.value.replace(/\D/g, "").slice(0, 9))} /></Field>
        <div className="sm:col-span-2 rounded-lg border border-slate-300 p-2.5">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.is_national} onChange={(e) => set("is_national", e.target.checked)} data-national />{tx("Emirati (Rente GPSSA)")}</label>
          {f.is_national && (() => { const pe = pension(f); return (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Field label={tx("Rentengesetz")}><select className={inp} value={f.pension_scheme || "new"} onChange={(e) => set("pension_scheme", e.target.value)}><option value="new">{tx("Neu (Gesetz 2023): 11 % / 15 %")}</option><option value="old">{tx("Alt (Gesetz 1999): 5 % / 12,5 %")}</option></select></Field>
              <Field label={tx("Beitragsgehalt (im Januar gemeldet)")}><input className={inp} inputMode="decimal" value={f.pension_salary ?? ""} placeholder={(num(f.basic) + num(f.housing)).toFixed(2)} onChange={(e) => set("pension_salary", e.target.value)} /></Field>
              <div className="sm:col-span-2 text-[11px] text-slate-600">{tx("Je Monat: Arbeitnehmer {0} % = {1} (wird abgezogen), Arbeitgeber {2} % = {3}.", pe.empPct, pe.employee.toFixed(2), pe.erPct, pe.employer.toFixed(2))}</div>
            </div>
          ); })()}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.overtime_eligible !== false} onChange={(e) => set("overtime_eligible", e.target.checked)} />{tx("Überstunden werden bezahlt")}</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active !== false} onChange={(e) => set("active", e.target.checked)} />{tx("Im Gehaltslauf")}</label>
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-save-profile>{tx("Speichern")}</button></div>
    </Modal>
  );
}

// ---------- MwSt & Steuer ----------
function VatView({ ctx }) {
  const { d } = ctx;
  const t0 = quarterOf(isoToday());
  const [yq, setYq] = useState(`${t0.y}-${t0.q}`);
  const [y, q] = yq.split("-").map(Number);
  const from = `${y}-${String((q - 1) * 3 + 1).padStart(2, "0")}-01`, to = lastDayOf(y, q * 3);
  const vr = vatReturn({ docs: d.docs, linesByDoc: d.linesByDoc, expenses: d.expenses, from, to, defaultEmirate: ctx.s.emirate });
  const opts = []; for (let i = 0; i < 8; i++) { let qq = t0.q - i, yy = t0.y; while (qq < 1) { qq += 4; yy -= 1; } opts.push([`${yy}-${qq}`, `Q${qq} ${yy}`]); }
  // Körperschaftsteuer: Jahr, 0 % bis 375.000 AED, 9 % darüber (Schätzung)
  const yr = String(y);
  const rev = d.docs.filter((x) => x.status !== "draft" && x.kind !== "quote" && x.issue_date.startsWith(yr)).reduce((a, x) => a + toAed(docTotals(d.linesByDoc[x.id] || []).subtotal, x) * (x.kind === "credit" ? -1 : 1), 0);
  const ex = d.expenses.filter((e) => e.exp_date.startsWith(yr)).reduce((a, e) => a + num(e.net) + (e.vat_recoverable ? 0 : num(e.vat)), 0);
  const pay = d.payruns.filter((r) => r.year === y).reduce((a, r) => a + d.payslips.filter((s) => s.payrun_id === r.id).reduce((b, s) => b + num(s.gross) - num(s.unpaid_amount) + num(s.gratuity_accrual) + num(s.pension_employer), 0), 0);
  const profit = rev - ex - pay;
  const ct = Math.max(0, profit - 375000) * 0.09;
  const Row = ({ no, label, a, v }) => <tr className="border-t border-slate-300"><td className="py-1.5 pr-2 text-slate-600">{no}</td><td className="py-1.5 pr-2">{label}</td><td className="py-1.5 pr-2 text-right font-mono">{a === undefined ? "" : num(a).toFixed(2)}</td><td className="py-1.5 text-right font-mono">{v === undefined ? "" : num(v).toFixed(2)}</td></tr>;
  const csv = () => csvDownload(`VAT-return-Q${q}-${y}.csv`, ["Box", "Description", "Amount (AED)", "VAT (AED)"], [
    ...EMIRATES.map(([c, n], i) => [`1${"abcdefg"[i]}`, `Standard rated supplies in ${n}`, vr.box1[c].amount, vr.box1[c].vat]),
    ["3", "Supplies subject to reverse charge", vr.box3.amount, vr.box3.vat], ["4", "Zero rated supplies", vr.box4, ""], ["5", "Exempt supplies", vr.box5, ""],
    ["8", "Totals", vr.box8.amount, vr.box8.vat], ["9", "Standard rated expenses", vr.box9.amount, vr.box9.vat], ["10", "Supplies subject to reverse charge", vr.box10.amount, vr.box10.vat],
    ["11", "Totals", vr.box11.amount, vr.box11.vat], ["12", "Total value of due tax", "", vr.box12], ["13", "Total value of recoverable tax", "", vr.box13], ["14", "Payable tax for the period", "", vr.box14]]);
  return (
    <div className="space-y-4" data-vat>
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2"><div className="font-medium text-slate-800">{tx("MwSt-Erklärung (VAT 201)")}</div><select className={inpBase} value={yq} onChange={(e) => setYq(e.target.value)}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><span className="text-xs text-slate-600">{ymd(from)} – {ymd(to)}</span><span className="flex-1" /><button type="button" className={btnLight} onClick={csv}><Download size={15} />CSV</button></div>
        <div className="overflow-x-auto scroll-x-hint"><table className="w-full min-w-[520px] text-sm">
          <thead className="text-left text-xs text-slate-700"><tr><th className="py-1">Box</th><th className="py-1">{tx("Beschreibung")}</th><th className="py-1 text-right">{tx("Betrag (AED)")}</th><th className="py-1 text-right">{tx("MwSt (AED)")}</th></tr></thead>
          <tbody>
            <tr><td colSpan={4} className="pt-2 text-xs font-semibold text-slate-600">{tx("Umsätze")}</td></tr>
            {EMIRATES.map(([c, n], i) => <Row key={c} no={`1${"abcdefg"[i]}`} label={tx("Standardsatz – {0}", n)} a={vr.box1[c].amount} v={vr.box1[c].vat} />)}
            <Row no="3" label={tx("Reverse Charge (Leistungen aus dem Ausland)")} a={vr.box3.amount} v={vr.box3.vat} />
            <Row no="4" label={tx("Nullsatz-Umsätze")} a={vr.box4} />
            <Row no="5" label={tx("Steuerfreie Umsätze")} a={vr.box5} />
            <Row no="8" label={<b>{tx("Summe")}</b>} a={vr.box8.amount} v={vr.box8.vat} />
            <tr><td colSpan={4} className="pt-3 text-xs font-semibold text-slate-600">{tx("Ausgaben")}</td></tr>
            <Row no="9" label={tx("Ausgaben zum Standardsatz (abziehbar)")} a={vr.box9.amount} v={vr.box9.vat} />
            <Row no="10" label={tx("Reverse Charge (abziehbar)")} a={vr.box10.amount} v={vr.box10.vat} />
            <Row no="11" label={<b>{tx("Summe")}</b>} a={vr.box11.amount} v={vr.box11.vat} />
            <tr><td colSpan={4} className="pt-3 text-xs font-semibold text-slate-600">{tx("Ergebnis")}</td></tr>
            <Row no="12" label={tx("Geschuldete MwSt")} v={vr.box12} />
            <Row no="13" label={tx("Abziehbare Vorsteuer")} v={vr.box13} />
            <tr className="border-t-2 border-slate-500 font-semibold"><td className="py-1.5">14</td><td>{vr.box14 >= 0 ? tx("Zahllast") : tx("Erstattung")}</td><td /><td className="py-1.5 text-right font-mono" data-vat-payable>{vr.box14.toFixed(2)}</td></tr>
          </tbody>
        </table></div>
        <p className="mt-2 text-[11px] text-slate-600">{tx("Grundlage: Datum der Rechnung/Gutschrift und der Ausgabe, Beträge in AED. Die Werte tragen Sie im FTA-Portal (EmaraTax) ein – bitte vorher vom Steuerberater prüfen lassen.")}</p>
      </div>
      <div className={card}>
        <div className="mb-2 font-medium text-slate-800">{tx("Körperschaftsteuer {0} (Schätzung)", y)}</div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={tx("Umsatz (netto)")} value={money(rev)} /><Stat label={tx("Ausgaben")} value={money(ex)} /><Stat label={tx("Gehalt inkl. Abfindung")} value={money(pay)} />
          <Stat label={tx("Gewinn (geschätzt)")} value={money(profit)} tone={profit < 0 ? "rose" : undefined} />
        </div>
        <div className="mt-3 text-sm text-slate-700">{tx("Steuer: 0 % bis AED 375.000, 9 % darüber → etwa {0}", money(ct))}</div>
        <p className="mt-1 text-[11px] text-slate-600">{tx("Nur eine grobe Schätzung ohne Abschreibungen, nicht abziehbare Kosten, Freezone-Regeln oder Small Business Relief. Keine Steuerberatung.")}</p>
      </div>
    </div>
  );
}

// ---------- Berichte ----------
function ReportsView({ ctx }) {
  const { d } = ctx;
  const n = useNumbers(ctx);
  const [y, setY] = useState(new Date().getFullYear());
  const months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`);
  const sum = (o) => months.reduce((a, m) => a + (o[m] || 0), 0);
  const exportJournal = () => csvDownload(`journal-${y}.csv`, ["Date", "Reference", "Memo", "Account", "Debit (AED)", "Credit (AED)"], journal({ docs: d.docs, linesByDoc: d.linesByDoc, payments: d.payments, expenses: d.expenses, payruns: d.payruns, payslips: d.payslips, deductions: d.deductions, loans: d.loans }).filter((r) => r.date.startsWith(String(y))).map((r) => [r.date, r.ref, r.memo, r.account, r.debit.toFixed(2), r.credit.toFixed(2)]));
  const exportDocs = () => csvDownload(`invoices-${y}.csv`, ["Type", "Number", "Date", "Due", "Customer", "Customer TRN", "Currency", "Net", "VAT", "Total", "Paid", "Status", "Emirate"], d.docs.filter((x) => x.status !== "draft" && x.issue_date.startsWith(String(y))).map((x) => { const c = ctx.contactById(x.contact_id) || {}; return [x.kind, x.number, x.issue_date, x.due_date || "", c.name || "", c.trn || "", x.currency, x.subtotal, x.vat_total, x.total, x.paid, x.status, x.place_emirate || ""]; }));
  const exportExp = () => csvDownload(`expenses-${y}.csv`, ["Date", "Category", "Supplier", "Supplier TRN", "Reference", "Description", "Net", "VAT", "Total", "VAT recoverable", "Reverse charge", "Receipt"], d.expenses.filter((e) => e.exp_date.startsWith(String(y))).map((e) => { const c = ctx.contactById(e.contact_id) || {}; return [e.exp_date, e.category, c.name || "", c.trn || "", e.ref_no || "", e.description || "", e.net, e.vat, e.total, e.vat_recoverable ? "yes" : "no", e.reverse_charge ? "yes" : "no", e.has_receipt ? "yes" : "no"]; }));
  const exportPay = () => csvDownload(`payroll-${y}.csv`, ["Month", "Name", "Basic", "Housing", "Transport", "Other", "OT h", "OT night h", "OT amount", "Unpaid days", "Unpaid amount", "Bonus", "Deductions", "of which pension (employee)", "Gross", "Expense reimbursement", "Net", "Employer pension", "Gratuity accrual", "Status"], d.payruns.filter((r) => r.year === y).flatMap((r) => d.payslips.filter((s) => s.payrun_id === r.id).map((s) => [`${r.year}-${String(r.month).padStart(2, "0")}`, s.name, s.basic, s.housing, s.transport, s.other_allow, s.ot_hours, s.ot_night_hours, s.ot_amount, s.unpaid_days, s.unpaid_amount, s.bonus, s.other_deduction, s.pension_employee, s.gross, s.reimb || 0, s.net, s.pension_employer, s.gratuity_accrual, r.status])));
  const ar = d.docs.filter((x) => x.kind === "invoice" && x.status === "issued");
  const bucket = (x) => { const s = docState(x); if (s.key !== "overdue") return 0; return s.days <= 30 ? 1 : s.days <= 60 ? 2 : s.days <= 90 ? 3 : 4; };
  const aging = [0, 1, 2, 3, 4].map((b) => ar.filter((x) => bucket(x) === b).reduce((a, x) => a + toAed(balanceOf(x), x), 0));
  return (
    <div className="space-y-4" data-reports>
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2"><div className="font-medium text-slate-800">{tx("Gewinn und Verlust")}</div><select className={inpBase} value={y} onChange={(e) => setY(Number(e.target.value))}>{[0, 1, 2, 3].map((i) => <option key={i} value={new Date().getFullYear() - i}>{new Date().getFullYear() - i}</option>)}</select></div>
        <div className="overflow-x-auto scroll-x-hint"><table className="w-full min-w-[760px] text-sm">
          <thead className="text-xs text-slate-700"><tr><th className="py-1 text-left" />{months.map((m) => <th key={m} className="py-1 text-right">{tx(MONTHS[Number(m.slice(5)) - 1])}</th>)}<th className="py-1 text-right">{tx("Jahr")}</th></tr></thead>
          <tbody className="font-mono">
            <tr className="border-t border-slate-300"><td className="py-1 font-sans">{tx("Umsatz")}</td>{months.map((m) => <td key={m} className="py-1 text-right">{Math.round(n.rev[m] || 0).toLocaleString("en-US")}</td>)}<td className="py-1 text-right">{Math.round(sum(n.rev)).toLocaleString("en-US")}</td></tr>
            <tr className="border-t border-slate-300"><td className="py-1 font-sans">{tx("Ausgaben")}</td>{months.map((m) => <td key={m} className="py-1 text-right">{Math.round(n.exp[m] || 0).toLocaleString("en-US")}</td>)}<td className="py-1 text-right">{Math.round(sum(n.exp)).toLocaleString("en-US")}</td></tr>
            <tr className="border-t border-slate-300"><td className="py-1 font-sans">{tx("Gehalt")}</td>{months.map((m) => <td key={m} className="py-1 text-right">{Math.round(n.pay[m] || 0).toLocaleString("en-US")}</td>)}<td className="py-1 text-right">{Math.round(sum(n.pay)).toLocaleString("en-US")}</td></tr>
            <tr className="border-t-2 border-slate-500 font-semibold"><td className="py-1 font-sans">{tx("Ergebnis")}</td>{months.map((m) => { const v = (n.rev[m] || 0) - (n.exp[m] || 0) - (n.pay[m] || 0); return <td key={m} className={`py-1 text-right ${v < 0 ? "text-rose-700" : ""}`}>{Math.round(v).toLocaleString("en-US")}</td>; })}<td className="py-1 text-right">{Math.round(sum(n.rev) - sum(n.exp) - sum(n.pay)).toLocaleString("en-US")}</td></tr>
          </tbody>
        </table></div>
        <p className="mt-1 text-[11px] text-slate-600">{tx("AED, netto ohne MwSt; Gehalt inkl. Rückstellung Abfindung.")}</p>
      </div>
      <div className={card}>
        <div className="mb-2 font-medium text-slate-800">{tx("Offene Forderungen nach Alter")}</div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{[tx("nicht fällig"), tx("1–30 Tage"), tx("31–60 Tage"), tx("61–90 Tage"), tx("über 90 Tage")].map((l, i) => <Stat key={l} label={l} value={money(aging[i])} tone={i >= 3 && aging[i] > 0 ? "rose" : undefined} />)}</div>
      </div>
      <div className={card}>
        <div className="mb-2 font-medium text-slate-800">{tx("Export für den Steuerberater ({0})", y)}</div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnLight} onClick={exportDocs}><Download size={15} />{tx("Rechnungen")}</button>
          <button type="button" className={btnLight} onClick={exportExp}><Download size={15} />{tx("Ausgaben")}</button>
          <button type="button" className={btnLight} onClick={exportPay}><Download size={15} />{tx("Gehalt")}</button>
          <button type="button" className={btnLight} onClick={exportJournal} data-journal><Download size={15} />{tx("Journal (Soll/Haben)")}</button>
        </div>
        <p className="mt-2 text-[11px] text-slate-600">{tx("CSV-Dateien öffnen sich in Excel. Das Journal ist die doppelte Buchführung, automatisch aus Rechnungen, Zahlungen, Ausgaben und Gehaltsläufen erzeugt.")}</p>
      </div>
    </div>
  );
}

// ---------- E-Rechnung ----------
function EInvoiceView({ ctx }) {
  const { d, sb } = ctx;
  const [msg, setMsg] = useState(null);
  const list = d.docs.filter((x) => x.kind !== "quote" && x.status !== "draft");
  const setStatus = async (x, st) => {
    const note = st === "rejected" ? window.prompt(tx("Grund der Ablehnung (vom ASP):"), x.einv_note || "") : null;
    const r = await sb.from("acc_docs").update({ einv_status: st, einv_note: note }).eq("id", x.id);
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load();
  };
  const xml = (x) => { const ref = x.ref_doc_id ? d.docs.find((y) => y.id === x.ref_doc_id) : null; fileDownload(`${x.number}.xml`, buildUbl({ doc: { ...x, ref_number: ref && ref.number }, lines: d.linesByDoc[x.id] || [], seller: ctx.seller(), buyer: ctx.buyerOf(ctx.contactById(x.contact_id)) }), "application/xml"); };
  const missing = [!ctx.s.trn && tx("TRN der Firma"), !ctx.s.einvoice_asp && tx("Name des ASP"), !ctx.s.peppol_id && tx("Peppol-ID der Firma")].filter(Boolean);
  return (
    <div className="space-y-3" data-einv>
      <div className={`${card} text-sm text-slate-700`}>
        <p>{tx("In den VAE werden B2B-Rechnungen über das Peppol-Netz an die Steuerbehörde gemeldet – immer über einen zugelassenen Dienstleister (Accredited Service Provider, ASP). Dienstigo erstellt die Rechnung im Format PINT AE; Ihr ASP versendet sie.")}</p>
        {missing.length > 0 && <p className="mt-2 text-amber-800">{tx("Noch einzutragen (Einstellungen): {0}", missing.join(", "))}</p>}
        <p className="mt-2 text-xs text-slate-600">{tx("Ablauf: XML herunterladen → beim ASP hochladen (oder später automatisch per Schnittstelle) → Status hier setzen.")}</p>
      </div>
      <div className={`${card} overflow-x-auto scroll-x-hint p-0`}>
        <table className="w-full min-w-[620px] text-sm">
          <thead className="bg-slate-100 text-left text-xs text-slate-700"><tr><th className="px-3 py-2">{tx("Nummer")}</th><th className="px-3 py-2">{tx("Datum")}</th><th className="px-3 py-2">{tx("Kunde")}</th><th className="px-3 py-2 text-right">{tx("Gesamt")}</th><th className="px-3 py-2">{tx("E-Rechnung")}</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-600">{tx("Noch keine ausgestellten Belege.")}</td></tr>}
            {list.map((x) => (
              <tr key={x.id} className="border-t border-slate-300">
                <td className="px-3 py-2 font-medium">{x.number}</td><td className="px-3 py-2">{ymd(x.issue_date)}</td><td className="px-3 py-2">{(ctx.contactById(x.contact_id) || {}).name || "—"}</td><td className="px-3 py-2 text-right font-mono">{money(x.total, x.currency)}</td>
                <td className="px-3 py-2"><select className={inpBase} value={x.einv_status || ""} onChange={(e) => setStatus(x, e.target.value || null)} data-einv-status={x.number}><option value="">{tx("– nicht nötig –")}</option><option value="ready">{tx("bereit")}</option><option value="sent">{tx("an ASP gesendet")}</option><option value="accepted">{tx("angenommen")}</option><option value="rejected">{tx("abgelehnt")}</option></select>{x.einv_note && <div className="text-[11px] text-rose-700">{x.einv_note}</div>}</td>
                <td className="px-3 py-2 text-right"><button type="button" className={btnLight} onClick={() => xml(x)}><Download size={15} />XML</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Msg msg={msg} />
    </div>
  );
}

// ---------- Einstellungen ----------
function SettingsView({ ctx }) {
  const [f, setF] = useState({ ...ctx.s });
  const [msg, setMsg] = useState(null);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const save = async () => {
    setMsg(null);
    if (f.trn && !/^[0-9]{15}$/.test(f.trn)) { setMsg({ kind: "err", text: tx("Die TRN hat 15 Ziffern.") }); return; }
    const iban = String(f.iban || "").replace(/\s/g, "").toUpperCase();
    if (iban && !/^[A-Z]{2}[0-9A-Z]{13,32}$/.test(iban)) { setMsg({ kind: "err", text: tx("Bitte die IBAN prüfen.") }); return; }
    if (f.wps_employer_id && !/^[0-9]{13}$/.test(f.wps_employer_id)) { setMsg({ kind: "err", text: tx("Die Employer ID (MOHRE) hat 13 Ziffern.") }); return; }
    if (f.wps_routing && !/^[0-9]{9}$/.test(f.wps_routing)) { setMsg({ kind: "err", text: tx("Der Routing Code hat 9 Ziffern.") }); return; }
    const row = { org_id: ctx.org.orgId, legal_name: f.legal_name || null, legal_name_ar: f.legal_name_ar || null, trn: f.trn || null, address: f.address || null, address_ar: f.address_ar || null, emirate: f.emirate || null, vat_registered: !!f.vat_registered, vat_rate: num(f.vat_rate), invoice_prefix: f.invoice_prefix || "INV-", next_invoice_no: Math.max(1, Math.round(num(f.next_invoice_no))), credit_prefix: f.credit_prefix || "CN-", next_credit_no: Math.max(1, Math.round(num(f.next_credit_no))), quote_prefix: f.quote_prefix || "QT-", next_quote_no: Math.max(1, Math.round(num(f.next_quote_no))), payment_days: Math.round(num(f.payment_days)), bank_name: f.bank_name || null, iban: iban || null, swift: f.swift || null, invoice_note: f.invoice_note || null, einvoice_enabled: !!f.einvoice_enabled, einvoice_asp: f.einvoice_asp || null, peppol_id: f.peppol_id || null, wps_employer_id: f.wps_employer_id || null, wps_routing: f.wps_routing || null, updated_at: new Date().toISOString() };
    const r = await ctx.sb.from("acc_settings").upsert(row, { onConflict: "org_id" });
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; }
    await ctx.load(); setMsg({ kind: "ok", text: tx("Gespeichert ✓") });
  };
  const sec = "text-sm font-semibold text-slate-700 mt-2";
  return (
    <div className={`${card} space-y-3`} data-acc-settings>
      <div className={sec}>{tx("Firma")}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx("Firmenname (Englisch)")}><input className={inp} value={f.legal_name || ""} placeholder={ctx.org.orgName} onChange={(e) => set("legal_name", e.target.value)} data-legal-name /></Field>
        <Field label={tx("Firmenname (Arabisch)")}><input className={inp} dir="rtl" value={f.legal_name_ar || ""} onChange={(e) => set("legal_name_ar", e.target.value)} /></Field>
        <Field label={tx("Adresse (Englisch)")}><textarea rows={2} className={inp} value={f.address || ""} onChange={(e) => set("address", e.target.value)} /></Field>
        <Field label={tx("Adresse (Arabisch)")}><textarea rows={2} className={inp} dir="rtl" value={f.address_ar || ""} onChange={(e) => set("address_ar", e.target.value)} /></Field>
        <Field label={tx("Emirat")}><select className={inp} value={f.emirate || ""} onChange={(e) => set("emirate", e.target.value)}>{EMIRATES.map(([c, n, a]) => <option key={c} value={c}>{n} – {a}</option>)}</select></Field>
        <Field label={tx("TRN (Tax Registration Number, 15 Ziffern)")}><input className={inp} inputMode="numeric" value={f.trn || ""} onChange={(e) => set("trn", e.target.value.replace(/\D/g, "").slice(0, 15))} data-trn /></Field>
      </div>
      <div className={sec}>{tx("MwSt")}</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.vat_registered} onChange={(e) => set("vat_registered", e.target.checked)} />{tx("Für MwSt registriert")}</label>
        <Field label={tx("Steuersatz %")}><input className={inp} inputMode="decimal" value={f.vat_rate} onChange={(e) => set("vat_rate", e.target.value)} /></Field>
        <Field label={tx("Zahlungsziel (Tage)")}><input className={inp} inputMode="numeric" value={f.payment_days} onChange={(e) => set("payment_days", e.target.value)} /></Field>
      </div>
      <p className="text-[11px] text-slate-600">{tx("Registrierung ist Pflicht ab AED 375.000 steuerpflichtigem Umsatz im Jahr. Ohne Registrierung heißt der Beleg „Invoice“ statt „Tax Invoice“.")}</p>
      <div className={sec}>{tx("Nummern")}</div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[["invoice", "Rechnung"], ["credit", "Gutschrift"], ["quote", "Angebot"]].map(([k, l]) => (
          <div key={k} className="flex gap-2">
            <Field label={tx("{0}: Präfix", tx(l))} className="flex-1"><input className={inp} value={f[`${k}_prefix`] || ""} onChange={(e) => set(`${k}_prefix`, e.target.value)} /></Field>
            <Field label={tx("nächste Nr.")} className="w-24"><input className={inp} inputMode="numeric" value={f[`next_${k}_no`]} onChange={(e) => set(`next_${k}_no`, e.target.value)} /></Field>
          </div>
        ))}
      </div>
      <div className={sec}>{tx("Bank (auf der Rechnung)")}</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={tx("Bank")}><input className={inp} value={f.bank_name || ""} onChange={(e) => set("bank_name", e.target.value)} /></Field>
        <Field label="IBAN"><input className={inp} value={f.iban || ""} onChange={(e) => set("iban", e.target.value.toUpperCase())} /></Field>
        <Field label="SWIFT / BIC"><input className={inp} value={f.swift || ""} onChange={(e) => set("swift", e.target.value.toUpperCase())} /></Field>
        <Field label={tx("Text unten auf jeder Rechnung")} className="sm:col-span-3"><input className={inp} value={f.invoice_note || ""} onChange={(e) => set("invoice_note", e.target.value)} /></Field>
      </div>
      <div className={sec}>{tx("Gehalt (WPS)")}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx("Employer ID (MOHRE, 13 Ziffern)")}><input className={inp} inputMode="numeric" value={f.wps_employer_id || ""} onChange={(e) => set("wps_employer_id", e.target.value.replace(/\D/g, "").slice(0, 13))} /></Field>
        <Field label={tx("Routing Code der Firmenbank / des Agenten (9 Ziffern)")}><input className={inp} inputMode="numeric" value={f.wps_routing || ""} onChange={(e) => set("wps_routing", e.target.value.replace(/\D/g, "").slice(0, 9))} /></Field>
      </div>
      <div className={sec}>{tx("E-Rechnung (wählbar)")}</div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.einvoice_enabled} onChange={(e) => set("einvoice_enabled", e.target.checked)} data-einv-toggle />{tx("E-Rechnung über Peppol (PINT AE) verwenden")}</label>
      {f.einvoice_enabled && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx("Accredited Service Provider (ASP)")}><input className={inp} value={f.einvoice_asp || ""} placeholder={tx("Name des Anbieters")} onChange={(e) => set("einvoice_asp", e.target.value)} /></Field>
          <Field label={tx("Peppol-ID der Firma")}><input className={inp} value={f.peppol_id || ""} onChange={(e) => set("peppol_id", e.target.value)} /></Field>
        </div>
      )}
      <p className="text-[11px] text-slate-600">{tx("Pflicht in den VAE stufenweise ab 2027 (Firmen unter AED 50 Mio. Umsatz: 1. Juli 2027). Bis dahin freiwillig. Logo und Telefon kommen aus „Firmendaten“ im Dienstplan.")}</p>
      <Msg msg={msg} />
      <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={save} data-save-acc-settings><Check size={15} />{tx("Speichern")}</button></div>
    </div>
  );
}
