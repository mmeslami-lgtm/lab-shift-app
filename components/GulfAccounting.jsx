// Gulf Accounting (30.11.2026) – Buchhaltung für Firmen in den Golfstaaten (erste Version: VAE).
// Übersicht (Statistik), Rechnungen/Gutschriften/Angebote, Ausgaben mit Beleg, Gehalt mit Gehaltszettel und WPS-Datei,
// Kunden & Lieferanten, MwSt (Form 201) und Körperschaftsteuer-Schätzung, Berichte (GuV, Journal, CSV), E-Rechnung (wählbar),
// Einstellungen. Zugriff: Inhaber und Büro (SQL 74). Rechnen/Drucken: lib/gulfAcc.js.
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import PlannerShell from "./PlannerShell";
import { tx } from "../lib/i18n";
import { useLang } from "../lib/useLang";
import { loadLetterhead } from "../lib/letterhead";
import {
  GULF, GULF_VAT, EMIRATES, emirateName, VAT_CATS, EXPENSE_CATS, PAY_METHODS, r2, num, money, isoToday, addDays, ymd,
  lineCalc, docTotals, docState, balanceOf, toAed, calcSlip, gratuity, gratuityAccrual, lastDayOf, buildSif, sifProblems,
  buildUbl, vatReturn, quarterOf, journal, csvDownload, fileDownload, invoiceHtml, payslipsHtml, openHtml,
} from "../lib/gulfAcc";
import { LayoutDashboard, FileText, Receipt, Wallet, Users, Percent, BarChart3, Send, Settings, LogOut, Plus, X, Printer, Download, Trash2, Check, MapPin } from "lucide-react";

const ROLE_LABEL = { owner: "Inhaber", supervisor: "Leitung", office: "Büro", planner: "Schichtplaner", employee: "Mitarbeitende" };
const inpBase = "border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white";
const inp = `w-full ${inpBase}`;
const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-teal-600 hover:bg-teal-700 text-white`;
const btnLight = `${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`;
const btnDanger = `${btn} border border-rose-200 bg-white hover:bg-rose-50 text-rose-700`;
const lbl = "block text-xs font-medium text-slate-600 mb-1";
const card = "rounded-xl border border-slate-200 bg-white p-4";
const chip = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap";
const TONE = { slate: "border-slate-300 bg-slate-100 text-slate-700", sky: "border-sky-200 bg-sky-50 text-sky-800", emerald: "border-emerald-200 bg-emerald-50 text-emerald-800", amber: "border-amber-200 bg-amber-50 text-amber-800", rose: "border-rose-200 bg-rose-50 text-rose-800" };
const MOBILE_CSS = `
.ga-only-phone { display: none; }
@media (max-width: 639px) {
  .ga-only-phone { display: flex; }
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
@media (max-width: 639px) { .ga-tabbar { display: flex; } }`;
const errText = (e) => { const m = (e && (e.message || e.error_description)) || String(e || ""); return /acc_|gulf_accounting/.test(m) && /does not exist|schema cache/.test(m) ? tx("Bitte zuerst Skript 74 in Supabase ausführen.") : m; };

function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-0 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-5xl" : "max-w-xl"} min-h-full bg-white shadow-xl sm:min-h-0 sm:rounded-2xl`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-100 bg-white px-5 py-3 sm:rounded-t-2xl">
          <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tx("Schließen")} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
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
const Field = ({ label, children, className }) => <label className={className}><span className={lbl}>{label}</span>{children}</label>;
const Stat = ({ label, value, sub, tone }) => (
  <div className="rounded-xl bg-slate-50 p-3">
    <div className="text-xs text-slate-500">{label}</div>
    <div className={`text-lg font-semibold ${tone === "rose" ? "text-rose-700" : "text-slate-800"}`}>{value}</div>
    {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
  </div>
);
const StateChip = ({ doc }) => { const s = docState(doc); return <span className={`${chip} ${TONE[s.tone]}`}>{tx(s.label)}{s.key === "overdue" ? ` · ${tx("{0} Tage", s.days)}` : s.key === "open" && s.days <= 7 ? ` · ${tx("in {0} Tagen", s.days)}` : ""}</span>; };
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
    ]);
    const bad = res.find((r) => r.error);
    if (bad) { setErr(errText(bad.error)); return; }
    const [st, ct, docs, lines, pays, ex, prof, runs, slips, staff] = res.map((r) => r.data);
    const linesByDoc = {}; (lines || []).forEach((l) => { (linesByDoc[l.doc_id] = linesByDoc[l.doc_id] || []).push(l); });
    setErr("");
    setD({ settings: st || null, contacts: ct || [], docs: docs || [], linesByDoc, payments: pays || [], expenses: ex || [], profiles: prof || [], payruns: runs || [], payslips: slips || [], staff: staff || [] });
  }, [sb, o]);
  useEffect(() => { load(); }, [load]);
  return { d, err, load };
}
function makeCtx(org, d, load, lh) {
  const country = (org.country || "AE").toUpperCase();
  const s = { vat_registered: true, vat_rate: GULF_VAT[country] ?? 5, payment_days: 30, invoice_prefix: "INV-", credit_prefix: "CN-", quote_prefix: "QT-", next_invoice_no: 1, next_credit_no: 1, next_quote_no: 1, emirate: "DU", ...(d.settings || {}) };
  const contactById = (id) => d.contacts.find((c) => c.id === id) || null;
  const seller = () => ({ name: s.legal_name || org.orgName, nameAr: s.legal_name_ar, address: s.address || (lh && lh.address) || "", addressAr: s.address_ar, trn: s.trn, emirate: s.emirate, country, peppol: s.peppol_id, bank: s.bank_name, iban: s.iban, swift: s.swift, note: s.invoice_note, vatRegistered: s.vat_registered !== false });
  const buyerOf = (c) => (c ? { name: c.name, nameAr: c.name_ar, address: [c.address, c.emirate ? emirateName(c.emirate) : "", c.country && c.country !== "AE" ? c.country : ""].filter(Boolean).join(", "), trn: c.trn, emirate: c.emirate, country: c.country, peppol: c.peppol_id } : { name: "—", address: "" });
  return { org, sb: org.supabase, d, load, s, country, lh, contactById, seller, buyerOf, rate: num(s.vat_registered === false ? 0 : s.vat_rate) };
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
  const TABS = [["overview", LayoutDashboard, "Übersicht"], ["docs", FileText, "Rechnungen", overdue || null], ["expenses", Receipt, "Ausgaben"], ["payroll", Wallet, "Gehalt"], ["contacts", Users, "Kunden & Lieferanten"], ["vat", Percent, "MwSt & Steuer"], ["reports", BarChart3, "Berichte"], ...(einv ? [["einv", Send, "E-Rechnung"]] : []), ["settings", Settings, "Einstellungen"]];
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
          <a href="/touren" className="dg-item" data-touren-link><MapPin size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">Touren</span></a>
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
        {(org.products || []).includes("touren") && <a href="/touren" className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700" data-touren-link-phone><MapPin size={14} aria-hidden="true" />Touren</a>}
        <button type="button" className="rounded-lg p-2 text-slate-500" onClick={() => sb.auth.signOut()} aria-label={tx("Abmelden")}><LogOut size={18} /></button>
      </div>
      <PlannerShell sidebar={sidebar}>
        <header className="dg-pagehead"><div><h1>{tx(h1)}</h1><p>{tx(sub)}</p></div></header>
        {!gulf && <div role="alert" className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{tx("Gulf Accounting ist nur für Firmen in den Golfstaaten gedacht. Das Land der Firma ist nicht als Golfstaat eingetragen.")}</div>}
        {err && <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{err}</div>}
        {!err && !ctx && <p className="text-sm text-slate-500">{tx("Lädt …")}</p>}
        {ctx && tab === "overview" && <Overview ctx={ctx} go={setTab} />}
        {ctx && tab === "docs" && <DocsView ctx={ctx} />}
        {ctx && tab === "expenses" && <ExpensesView ctx={ctx} />}
        {ctx && tab === "payroll" && <PayrollView ctx={ctx} />}
        {ctx && tab === "contacts" && <ContactsView ctx={ctx} />}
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
    d.docs.filter((x) => x.status !== "draft" && x.kind !== "quote").forEach((x) => { const k = monthKey(x.issue_date); const t = docTotals(d.linesByDoc[x.id] || []); rev[k] = (rev[k] || 0) + toAed(t.subtotal, x) * (x.kind === "credit" ? -1 : 1); });
    d.expenses.forEach((e) => { const k = monthKey(e.exp_date); exp[k] = (exp[k] || 0) + num(e.net) + (e.vat_recoverable ? 0 : num(e.vat)); });
    d.payruns.forEach((r) => { const k = `${r.year}-${String(r.month).padStart(2, "0")}`; pay[k] = (pay[k] || 0) + d.payslips.filter((s) => s.payrun_id === r.id).reduce((a, s) => a + num(s.gross) - num(s.unpaid_amount) + num(s.gratuity_accrual), 0); });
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
              <div className="text-[11px] text-slate-500">{tx(MONTHS[Number(m.slice(5, 7)) - 1])}</div>
            </div>
          ); })}
        </div>
        <div className="mt-1 flex gap-4 text-[11px] text-slate-500"><span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-teal-500" />{tx("Umsatz (netto)")}</span><span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-orange-400" />{tx("Ausgaben und Gehalt")}</span></div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={card}>
          <div className="mb-2 text-sm font-medium text-slate-700">{tx("Offene Rechnungen")}</div>
          {!open.length && <p className="text-sm text-slate-500">{tx("Keine offenen Rechnungen.")}</p>}
          {open.slice().sort((a, b) => (a.due_date || "").localeCompare(b.due_date || "")).slice(0, 8).map((x) => (
            <div key={x.id} className="flex items-center justify-between gap-2 border-b border-slate-100 py-1.5 text-sm last:border-0">
              <span className="min-w-0 truncate">{x.number} · {(ctx.contactById(x.contact_id) || {}).name || "—"}</span>
              <span className="flex shrink-0 items-center gap-2"><span className="font-mono">{money(balanceOf(x), x.currency)}</span><StateChip doc={x} /></span>
            </div>
          ))}
        </div>
        <div className={card}>
          <div className="mb-2 text-sm font-medium text-slate-700">{tx("Top-Kunden {0} (netto)", today.slice(0, 4))}</div>
          {!top.length && <p className="text-sm text-slate-500">{tx("Noch keine Rechnungen in diesem Jahr.")}</p>}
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
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">{tx("Nummer")}</th><th className="px-3 py-2">{tx("Datum")}</th><th className="px-3 py-2">{tx("Kunde")}</th><th className="px-3 py-2 text-right">{tx("Netto")}</th><th className="px-3 py-2 text-right">{tx("MwSt")}</th><th className="px-3 py-2 text-right">{tx("Gesamt")}</th><th className="px-3 py-2">{tx("Status")}</th></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">{tx("Noch keine Belege.")}</td></tr>}
            {list.map((x) => (
              <tr key={x.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setEdit({ ...x, lines: (d.linesByDoc[x.id] || []).map((l) => ({ ...l })) })} data-doc-row>
                <td className="px-3 py-2 font-medium">{x.number || <span className="text-slate-400">{tx("Entwurf")}</span>}</td>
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
      {edit && <DocEditor ctx={ctx} doc={edit} onClose={() => setEdit(null)} onOpen={setEdit} />}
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
  const draft = f.status === "draft";
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const setLine = (i, k, v) => setF((p) => ({ ...p, lines: p.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const addLine = () => setF((p) => ({ ...p, lines: [...p.lines, { description: "", qty: 1, unit: "", unit_price: 0, discount_pct: 0, vat_cat: ctx.rate > 0 ? "S" : "O", vat_rate: ctx.rate }] }));
  useEffect(() => { if (draft && !f.lines.length) addLine(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const t = docTotals(f.lines);
  const contact = ctx.contactById(f.contact_id);
  const customers = d.contacts.filter((c) => c.active && c.kind !== "supplier");
  const title = f.kind === "credit" ? tx("Gutschrift") : f.kind === "quote" ? tx("Angebot") : tx("Rechnung");
  const refDoc = f.ref_doc_id ? d.docs.find((x) => x.id === f.ref_doc_id) : null;

  async function save() {
    const lines = f.lines.filter((l) => String(l.description || "").trim());
    if (!lines.length) { setMsg({ kind: "err", text: tx("Bitte mindestens eine Position mit Beschreibung eintragen.") }); return null; }
    const tt = docTotals(lines);
    const row = { org_id: org.orgId, kind: f.kind, contact_id: f.contact_id || null, issue_date: f.issue_date, supply_date: f.supply_date || null, due_date: f.due_date || null, currency: f.currency || "AED", fx_rate: num(f.fx_rate) || 1, ref_doc_id: f.ref_doc_id || null, place_emirate: f.place_emirate || null, reverse_charge: !!f.reverse_charge, notes: f.notes || null, ...tt };
    let id = f.id;
    if (id) { const r = await sb.from("acc_docs").update(row).eq("id", id); if (r.error) throw r.error; }
    else { const r = await sb.from("acc_docs").insert(row).select("id").single(); if (r.error) throw r.error; id = r.data.id; }
    const del = await sb.from("acc_doc_lines").delete().eq("doc_id", id); if (del.error) throw del.error;
    const ins = await sb.from("acc_doc_lines").insert(lines.map((l, i) => ({ doc_id: id, org_id: org.orgId, pos: i, description: String(l.description).trim(), qty: num(l.qty) || 1, unit: l.unit || null, unit_price: num(l.unit_price), discount_pct: num(l.discount_pct), vat_cat: l.vat_cat || "S", vat_rate: l.vat_cat === "S" ? num(l.vat_rate) : 0 })));
    if (ins.error) throw ins.error;
    setF((p) => ({ ...p, id, lines }));
    return id;
  }
  const run = async (fn) => { setBusy(true); setMsg(null); try { await fn(); } catch (e) { setMsg({ kind: "err", text: errText(e) }); } setBusy(false); };
  const onSave = () => run(async () => { const id = await save(); if (id) { await ctx.load(); setMsg({ kind: "ok", text: tx("Entwurf gespeichert ✓") }); } });
  const onIssue = () => run(async () => {
    if (f.kind !== "quote" && !f.contact_id) { setMsg({ kind: "err", text: tx("Bitte zuerst einen Kunden wählen.") }); return; }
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
  const onCredit = () => onOpen({ kind: "credit", status: "draft", issue_date: isoToday(), currency: f.currency, fx_rate: f.fx_rate, contact_id: f.contact_id, place_emirate: f.place_emirate, ref_doc_id: f.id, reverse_charge: f.reverse_charge, notes: tx("Gutschrift zu {0}", f.number), lines: f.lines.map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, unit_price: l.unit_price, discount_pct: l.discount_pct, vat_cat: l.vat_cat, vat_rate: l.vat_rate })) });
  const onToInvoice = () => onOpen({ kind: "invoice", status: "draft", issue_date: isoToday(), currency: f.currency, fx_rate: f.fx_rate, contact_id: f.contact_id, place_emirate: f.place_emirate, notes: f.notes, lines: f.lines.map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, unit_price: l.unit_price, discount_pct: l.discount_pct, vat_cat: l.vat_cat, vat_rate: l.vat_rate })) });
  const onPrint = () => { if (!openHtml(invoiceHtml({ doc: f, lines: f.lines, seller: ctx.seller(), buyer: ctx.buyerOf(contact), lh: ctx.lh, refNumber: refDoc && refDoc.number }))) setMsg({ kind: "warn", text: tx("Bitte Pop-ups für diese Seite erlauben.") }); };
  const onXml = () => fileDownload(`${f.number}.xml`, buildUbl({ doc: { ...f, ref_number: refDoc && refDoc.number }, lines: f.lines, seller: ctx.seller(), buyer: ctx.buyerOf(contact) }), "application/xml");
  const payments = d.payments.filter((p) => p.doc_id === f.id);
  const ro = !draft;

  return (
    <Modal title={`${title}${f.number ? ` ${f.number}` : ` – ${tx("Entwurf")}`}`} onClose={onClose} wide>
      <div className="space-y-3" data-doc-editor>
        <div className="flex flex-wrap items-center gap-2"><StateChip doc={f} />{refDoc && <span className="text-xs text-slate-500">{tx("zu Rechnung {0}", refDoc.number)}</span>}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={f.kind === "quote" ? tx("Kunde (optional)") : tx("Kunde")} className="sm:col-span-2">
            <div className="flex gap-2">
              <select className={inp} disabled={ro} value={f.contact_id || ""} onChange={(e) => { const c = ctx.contactById(e.target.value); setF((p) => ({ ...p, contact_id: e.target.value || null, place_emirate: (c && c.emirate) || p.place_emirate })); }} data-doc-contact>
                <option value="">{tx("– wählen –")}</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.trn ? ` · TRN ${c.trn}` : ""}</option>)}
              </select>
              {draft && <button type="button" className={btnLight} onClick={() => setNewC(true)} title={tx("Neuer Kunde")}><Plus size={15} /></button>}
            </div>
          </Field>
          <Field label={tx("Ort der Leistung (Emirat)")}>
            <select className={inp} disabled={ro} value={f.place_emirate || ""} onChange={(e) => set("place_emirate", e.target.value)}>
              {EMIRATES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select>
          </Field>
          <Field label={tx("Datum")}><input type="date" className={inp} disabled={ro} value={f.issue_date || ""} onChange={(e) => set("issue_date", e.target.value)} /></Field>
          <Field label={tx("Leistungsdatum (wenn anders)")}><input type="date" className={inp} disabled={ro} value={f.supply_date || ""} onChange={(e) => set("supply_date", e.target.value)} /></Field>
          {f.kind === "invoice" && <Field label={tx("Fällig am")}><input type="date" className={inp} disabled={ro} value={f.due_date || ""} placeholder={addDays(f.issue_date || isoToday(), (contact && contact.payment_days) ?? ctx.s.payment_days)} onChange={(e) => set("due_date", e.target.value)} /></Field>}
          <Field label={tx("Währung")}>
            <select className={inp} disabled={ro} value={f.currency || "AED"} onChange={(e) => set("currency", e.target.value)}>{["AED", "USD", "EUR", "GBP", "SAR", "OMR", "BHD", "QAR", "KWD", "INR"].map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          {(f.currency || "AED") !== "AED" && <Field label={tx("Kurs: 1 {0} = … AED", f.currency)}><input className={inp} disabled={ro} inputMode="decimal" value={f.fx_rate ?? 1} onChange={(e) => set("fx_rate", e.target.value)} /></Field>}
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700"><input type="checkbox" disabled={ro} checked={!!f.reverse_charge} onChange={(e) => set("reverse_charge", e.target.checked)} />{tx("Reverse Charge (Empfänger schuldet MwSt)")}</label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm" data-lines>
            <thead className="text-left text-xs text-slate-500"><tr><th className="py-1 pr-2">{tx("Beschreibung")}</th><th className="w-20 py-1 pr-2">{tx("Menge")}</th><th className="w-20 py-1 pr-2">{tx("Einheit")}</th><th className="w-28 py-1 pr-2">{tx("Preis")}</th><th className="w-20 py-1 pr-2">{tx("Rabatt %")}</th><th className="w-36 py-1 pr-2">{tx("MwSt")}</th><th className="w-28 py-1 pr-2 text-right">{tx("Betrag")}</th><th className="w-8" /></tr></thead>
            <tbody>
              {f.lines.map((l, i) => { const c = lineCalc(l); return (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2"><textarea rows={1} className={`${inp} min-h-[34px]`} disabled={ro} value={l.description || ""} onChange={(e) => setLine(i, "description", e.target.value)} data-line-desc /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} data-line-qty /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} value={l.unit || ""} placeholder={tx("Std.")} onChange={(e) => setLine(i, "unit", e.target.value)} /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.unit_price} onChange={(e) => setLine(i, "unit_price", e.target.value)} data-line-price /></td>
                  <td className="py-1 pr-2"><input className={inp} disabled={ro} inputMode="decimal" value={l.discount_pct} onChange={(e) => setLine(i, "discount_pct", e.target.value)} /></td>
                  <td className="py-1 pr-2">
                    <select className={inp} disabled={ro} value={l.vat_cat} onChange={(e) => setLine(i, "vat_cat", e.target.value)}>
                      {VAT_CATS.map(([k, n]) => <option key={k} value={k}>{k === "S" ? `${tx(n)} ${num(l.vat_rate) || ctx.rate} %` : tx(n)}</option>)}
                    </select>
                  </td>
                  <td className="py-2 pr-2 text-right font-mono">{(c.net + c.vat).toFixed(2)}</td>
                  <td className="py-1">{draft && <button type="button" onClick={() => setF((p) => ({ ...p, lines: p.lines.filter((_, j) => j !== i) }))} className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label={tx("Position löschen")}><Trash2 size={15} /></button>}</td>
                </tr>
              ); })}
            </tbody>
          </table>
        </div>
        {draft && <button type="button" className={btnLight} onClick={addLine} data-add-line><Plus size={15} />{tx("Position")}</button>}

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
          <Field label={tx("Hinweis auf dem Beleg")} className="flex-1"><textarea rows={2} className={inp} disabled={ro} value={f.notes || ""} onChange={(e) => set("notes", e.target.value)} /></Field>
          <div className="min-w-[260px] rounded-xl bg-slate-50 p-3 text-sm" data-totals>
            <div className="flex justify-between"><span>{tx("Netto")}</span><span className="font-mono">{money(t.subtotal, f.currency)}</span></div>
            <div className="flex justify-between"><span>{tx("MwSt")}</span><span className="font-mono">{money(t.vat_total, f.currency)}</span></div>
            <div className="mt-1 flex justify-between border-t border-slate-200 pt-1 font-semibold"><span>{tx("Gesamt")}</span><span className="font-mono">{money(t.total, f.currency)}</span></div>
            {(f.currency || "AED") !== "AED" && <div className="mt-1 text-[11px] text-slate-500">{tx("In AED: {0} (MwSt {1})", money(toAed(t.total, f)), money(toAed(t.vat_total, f)))}</div>}
            {f.kind === "invoice" && !draft && <div className="mt-1 flex justify-between text-slate-600"><span>{tx("Bezahlt")}</span><span className="font-mono">{money(f.paid, f.currency)}</span></div>}
          </div>
        </div>

        {f.kind === "invoice" && !draft && (
          <div className="rounded-xl border border-slate-200 p-3 text-sm">
            <div className="mb-1 flex items-center justify-between"><span className="font-medium text-slate-700">{tx("Zahlungen")}</span>{f.status !== "void" && balanceOf(f) > 0 && <button type="button" className={btnLight} onClick={() => setPayOpen(true)} data-add-payment><Plus size={15} />{tx("Zahlung erfassen")}</button>}</div>
            {!payments.length && <p className="text-slate-500">{tx("Noch keine Zahlung.")}</p>}
            {payments.map((p) => <div key={p.id} className="flex justify-between border-t border-slate-100 py-1"><span>{ymd(p.pay_date)} · {tx((PAY_METHODS.find((m) => m[0] === p.method) || [0, p.method])[1])}{p.note ? ` · ${p.note}` : ""}</span><span className="flex items-center gap-2 font-mono">{money(p.amount, f.currency)}<button type="button" className="text-slate-400 hover:text-rose-600" aria-label={tx("Zahlung löschen")} onClick={() => run(async () => { if (!window.confirm(tx("Zahlung löschen?"))) return; const r = await sb.from("acc_payments").delete().eq("id", p.id); if (r.error) throw r.error; await ctx.load(); const fr = await sb.from("acc_docs").select("*").eq("id", f.id).single(); if (!fr.error) setF((q) => ({ ...q, ...fr.data })); })}><Trash2 size={14} /></button></span></div>)}
          </div>
        )}

        <Msg msg={msg} />
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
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

// ---------- Kunden & Lieferanten ----------
function ContactsView({ ctx }) {
  const [edit, setEdit] = useState(null);
  const [kind, setKind] = useState("");
  const list = ctx.d.contacts.filter((c) => !kind || c.kind === kind || c.kind === "both");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select className={inpBase} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">{tx("– alle –")}</option><option value="customer">{tx("Kunden")}</option><option value="supplier">{tx("Lieferanten")}</option></select>
        <span className="flex-1" />
        <button type="button" className={btnPrimary} onClick={() => setEdit({ kind: "customer", country: "AE", emirate: ctx.s.emirate })} data-new-contact><Plus size={15} />{tx("Neu")}</button>
      </div>
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">{tx("Name")}</th><th className="px-3 py-2">{tx("Art")}</th><th className="px-3 py-2">TRN</th><th className="px-3 py-2">{tx("Emirat / Land")}</th><th className="px-3 py-2">{tx("E-Mail")}</th></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">{tx("Noch keine Einträge.")}</td></tr>}
            {list.map((c) => <tr key={c.id} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 ${c.active ? "" : "opacity-50"}`} onClick={() => setEdit(c)}><td className="px-3 py-2 font-medium">{c.name}{c.name_ar ? <span className="ml-2 text-slate-500" dir="rtl">{c.name_ar}</span> : null}</td><td className="px-3 py-2">{tx(c.kind === "customer" ? "Kunde" : c.kind === "supplier" ? "Lieferant" : "Beides")}</td><td className="px-3 py-2 font-mono">{c.trn || "—"}</td><td className="px-3 py-2">{c.country === "AE" ? emirateName(c.emirate) || "AE" : c.country}</td><td className="px-3 py-2">{c.email || ""}</td></tr>)}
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
        <input type="month" className={inpBase} value={month} onChange={(e) => setMonth(e.target.value)} aria-label={tx("Monat")} />
        <button type="button" className="text-sm text-teal-700 underline" onClick={() => setMonth("")}>{tx("alle")}</button>
        <span className="flex-1" />
        <button type="button" className={btnPrimary} onClick={() => setEdit({ exp_date: isoToday(), category: "other", vat_recoverable: true, method: "bank", net: "", vat: "", total: "" })} data-new-expense><Plus size={15} />{tx("Neue Ausgabe")}</button>
      </div>
      <div className="grid grid-cols-3 gap-3"><Stat label={tx("Netto")} value={money(sum("net"))} /><Stat label={tx("Vorsteuer")} value={money(list.filter((e) => e.vat_recoverable).reduce((a, e) => a + num(e.vat), 0))} /><Stat label={tx("Gesamt")} value={money(sum("total"))} /></div>
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[620px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">{tx("Datum")}</th><th className="px-3 py-2">{tx("Kategorie")}</th><th className="px-3 py-2">{tx("Lieferant / Beschreibung")}</th><th className="px-3 py-2 text-right">{tx("Netto")}</th><th className="px-3 py-2 text-right">{tx("MwSt")}</th><th className="px-3 py-2 text-right">{tx("Gesamt")}</th><th className="px-3 py-2">{tx("Beleg")}</th></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">{tx("Keine Ausgaben in diesem Zeitraum.")}</td></tr>}
            {list.map((e) => <tr key={e.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setEdit({ ...e })}><td className="px-3 py-2">{ymd(e.exp_date)}</td><td className="px-3 py-2">{tx((EXPENSE_CATS.find((c) => c[0] === e.category) || [0, e.category])[1])}</td><td className="px-3 py-2">{[(ctx.contactById(e.contact_id) || {}).name, e.description].filter(Boolean).join(" · ") || "—"}</td><td className="px-3 py-2 text-right font-mono">{num(e.net).toFixed(2)}</td><td className="px-3 py-2 text-right font-mono">{num(e.vat).toFixed(2)}{!e.vat_recoverable && num(e.vat) > 0 ? <span title={tx("nicht abziehbar")} className="text-amber-600"> *</span> : null}</td><td className="px-3 py-2 text-right font-mono">{num(e.total).toFixed(2)}</td><td className="px-3 py-2">{e.has_receipt ? "📎" : ""}</td></tr>)}
          </tbody>
        </table>
      </div>
      {edit && <ExpenseDialog ctx={ctx} exp={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
function ExpenseDialog({ ctx, exp, onClose }) {
  const [f, setF] = useState(exp);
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
        <Field label={tx("Datum")}><input type="date" className={inp} value={f.exp_date} onChange={(e) => set("exp_date", e.target.value)} /></Field>
        <Field label={tx("Kategorie")}><select className={inp} value={f.category} onChange={(e) => set("category", e.target.value)} data-exp-cat>{EXPENSE_CATS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></Field>
        <Field label={tx("Lieferant")}><select className={inp} value={f.contact_id || ""} onChange={(e) => set("contact_id", e.target.value)}><option value="">–</option>{suppliers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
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
          {rec && <a href={rec} target="_blank" rel="noreferrer"><img src={rec} alt={tx("Beleg")} className="mt-2 max-h-48 rounded-lg border border-slate-200" /></a>}
        </div>
      </div>
      <Msg msg={msg} />
      <div className="mt-3 flex flex-wrap justify-end gap-2">{f.id && <button type="button" className={`${btnDanger} mr-auto`} onClick={del}><Trash2 size={15} />{tx("Löschen")}</button>}<button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} disabled={busy} onClick={save} data-save-expense>{tx("Speichern")}</button></div>
    </Modal>
  );
}

// ---------- Gehalt ----------
function PayrollView({ ctx }) {
  const { d, sb, org } = ctx;
  const [ym, setYm] = useState(() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`; });
  const [msg, setMsg] = useState(null);
  const [prof, setProf] = useState(null);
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
      return { payrun_id: r.data.id, org_id: org.orgId, staff_id: s.id, name: s.name, basic: base.basic, housing: base.housing, transport: base.transport, other_allow: base.other_allow, ot_amount: 0, unpaid_amount: 0, gross: c.gross, net: c.net, gratuity_accrual: gratuityAccrual(p.basic, p.join_date, monthEnd) }; });
    const w = await sb.from("acc_payslips").insert(rows); if (w.error) { setMsg({ kind: "err", text: errText(w.error) }); return; }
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
  const finalize = async () => { if (!window.confirm(tx("Gehaltslauf abschließen? Danach sind die Gehaltszettel gesperrt."))) return; const r = await sb.from("acc_payruns").update({ status: "final" }).eq("id", run.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); };
  const remove = async () => { if (!window.confirm(tx("Entwurf des Gehaltslaufs löschen?"))) return; const r = await sb.from("acc_payruns").delete().eq("id", run.id); if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); return; } await ctx.load(); };
  const print = (list) => { if (!openHtml(payslipsHtml({ slips: list, seller: ctx.seller(), lh: ctx.lh, year, month, profiles: profOf }))) setMsg({ kind: "warn", text: tx("Bitte Pop-ups für diese Seite erlauben.") }); };
  const sifRows = slips.map((s) => ({ ...s, ...(profOf[s.staff_id] || {}), name: s.name, net: s.net, ot_amount: s.ot_amount, bonus: s.bonus, unpaid_days: s.unpaid_days }));
  const sifIssues = run ? sifProblems(sifRows, ctx.s.wps_employer_id, ctx.s.wps_routing) : [];
  const sif = () => { const f = buildSif({ employerId: ctx.s.wps_employer_id, routing: ctx.s.wps_routing, year, month, rows: sifRows }); fileDownload(f.name, f.text, "text/plain"); };
  const tot = (k) => slips.reduce((a, s) => a + num(s[k]), 0);

  return (
    <div className="space-y-4" data-payroll>
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="font-medium text-slate-800">{tx("Gehaltsdaten der Mitarbeitenden")}</div><span className="text-xs text-slate-500">{tx("Abfindung (Rückstellung gesamt): {0}", money(liability))}</span></div>
        {!activeStaff.length && <p className="text-sm text-slate-500">{tx("Noch keine Mitarbeitenden. Personen legen Sie im Dienstplan oder unter „Zugänge“ an.")}</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-slate-500 [&_th]:pr-3"><tr><th className="py-1">{tx("Name")}</th><th className="py-1 text-right">{tx("Grundgehalt")}</th><th className="py-1 text-right">{tx("Zulagen")}</th><th className="py-1 text-right">{tx("Gesamt/Monat")}</th><th className="py-1">{tx("Eintritt")}</th><th className="py-1">WPS</th><th /></tr></thead>
            <tbody>
              {activeStaff.map((s) => { const p = profOf[s.id]; const all = p ? num(p.housing) + num(p.transport) + num(p.other_allow) : 0; const wpsOk = p && /^[0-9]{14}$/.test(p.mol_id || "") && p.iban && /^[0-9]{9}$/.test(p.routing || ""); return (
                <tr key={s.id} className={`border-t border-slate-100 [&_td]:pr-3 ${p && !p.active ? "opacity-50" : ""}`}>
                  <td className="py-1.5">{s.name}{p && p.job_title ? <span className="text-slate-500"> · {p.job_title}</span> : null}</td>
                  <td className="py-1.5 text-right font-mono">{p ? num(p.basic).toFixed(2) : "—"}</td>
                  <td className="py-1.5 text-right font-mono">{p ? all.toFixed(2) : "—"}</td>
                  <td className="py-1.5 text-right font-mono">{p ? (num(p.basic) + all).toFixed(2) : "—"}</td>
                  <td className="py-1.5">{p && p.join_date ? ymd(p.join_date) : "—"}</td>
                  <td className="py-1.5">{p ? (wpsOk ? <span className="text-emerald-700">✓</span> : <span className="text-amber-700">{tx("fehlt")}</span>) : ""}</td>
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
          <input type="month" className={inpBase} value={ym} onChange={(e) => setYm(e.target.value)} aria-label={tx("Monat")} data-pay-month />
          {run && <span className={`${chip} ${TONE[final ? "emerald" : "amber"]}`}>{final ? tx("Abgeschlossen") : tx("Entwurf")}</span>}
          <span className="flex-1" />
          {!run && <button type="button" className={btnPrimary} onClick={create} data-create-run><Plus size={15} />{tx("Gehaltslauf anlegen")}</button>}
          {run && <button type="button" className={btnLight} onClick={() => print(slips)} data-print-slips><Printer size={15} />{tx("Alle Gehaltszettel")}</button>}
          {run && <button type="button" className={btnLight} onClick={sif} data-sif><Download size={15} />{tx("WPS-Datei (SIF)")}</button>}
          {run && !final && <button type="button" className={btnPrimary} onClick={finalize} data-finalize><Check size={15} />{tx("Abschließen")}</button>}
          {run && !final && <button type="button" className={btnDanger} onClick={remove}><Trash2 size={15} /></button>}
        </div>
        {!run && <p className="text-sm text-slate-500">{tx("Für {0} gibt es noch keinen Gehaltslauf. „Anlegen“ übernimmt Grundgehalt und Zulagen von {1} Personen.", `${tx(MONTHS[month - 1])} ${year}`, withPay.length)}</p>}
        {run && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm" data-slips>
              <thead className="text-left text-xs text-slate-500 [&_th]:pr-2"><tr><th className="py-1">{tx("Name")}</th><th className="py-1 text-right">{tx("Fest")}</th><th className="py-1">{tx("Überstd.")}</th><th className="py-1">{tx("Nacht-Überstd.")}</th><th className="py-1">{tx("Tage unbezahlt")}</th><th className="py-1">{tx("Bonus")}</th><th className="py-1">{tx("Abzug")}</th><th className="py-1 text-right">{tx("Brutto")}</th><th className="py-1 text-right">{tx("Netto")}</th><th className="py-1 text-right">{tx("Abfindung/Monat")}</th><th /></tr></thead>
              <tbody>
                {slips.map((s) => { const cell = (k, w = "w-16") => <input key={`${s.id}-${k}-${s[k]}`} className={`${inpBase} ${w} px-1.5 text-right`} disabled={final} inputMode="decimal" defaultValue={num(s[k]) || ""} placeholder="0" onBlur={(e) => { if (num(e.target.value) !== num(s[k])) saveSlip(s, { [k]: e.target.value }); }} data-slip={`${s.name}|${k}`} />; return (
                  <tr key={s.id} className="border-t border-slate-100 [&_td]:pr-2">
                    <td className="py-1.5">{s.name}</td>
                    <td className="py-1.5 text-right font-mono">{(num(s.basic) + num(s.housing) + num(s.transport) + num(s.other_allow)).toFixed(2)}</td>
                    <td className="py-1.5">{cell("ot_hours")}</td><td className="py-1.5">{cell("ot_night_hours")}</td><td className="py-1.5">{cell("unpaid_days")}</td><td className="py-1.5">{cell("bonus", "w-20")}</td><td className="py-1.5">{cell("other_deduction", "w-20")}</td>
                    <td className="py-1.5 text-right font-mono">{num(s.gross).toFixed(2)}</td>
                    <td className="py-1.5 text-right font-mono font-semibold" data-slip-net={s.name}>{num(s.net).toFixed(2)}</td>
                    <td className="py-1.5 text-right font-mono text-slate-500">{num(s.gratuity_accrual).toFixed(2)}</td>
                    <td className="py-1.5 text-right"><button type="button" className="rounded p-1.5 text-slate-500 hover:bg-slate-100" onClick={() => print([s])} aria-label={tx("Gehaltszettel")}><Printer size={15} /></button></td>
                  </tr>
                ); })}
                <tr className="border-t-2 border-slate-300 font-semibold"><td className="py-1.5">{tx("Summe")}</td><td /><td colSpan={5} /><td className="py-1.5 text-right font-mono">{tot("gross").toFixed(2)}</td><td className="py-1.5 text-right font-mono">{tot("net").toFixed(2)}</td><td className="py-1.5 text-right font-mono">{tot("gratuity_accrual").toFixed(2)}</td><td /></tr>
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-slate-500">{tx("Überstunden: Stundenlohn = Grundgehalt ÷ 30 ÷ 8; +25 %, nachts (22–4 Uhr) +50 %. Unbezahlte Tage: (Grundgehalt + Zulagen) ÷ 30 je Tag. Abfindung: 21 Tage Grundgehalt je Jahr (ab 5 Jahren 30 Tage).")}</p>
            {sifIssues.length > 0 && <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800"><b>{tx("Für die WPS-Datei fehlt noch:")}</b><ul className="list-disc pl-4">{sifIssues.map((x) => <li key={x}>{tx(x)}</li>)}</ul></div>}
          </div>
        )}
        <Msg msg={msg} />
      </div>
      {prof && <ProfileDialog ctx={ctx} p={prof} onClose={() => setProf(null)} />}
    </div>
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
    const row = { staff_id: f.staff_id, org_id: ctx.org.orgId, basic: r2(num(f.basic)), housing: r2(num(f.housing)), transport: r2(num(f.transport)), other_allow: r2(num(f.other_allow)), join_date: f.join_date || null, job_title: f.job_title || null, mol_id: f.mol_id || null, emirates_id: f.emirates_id || null, iban: iban || null, routing: f.routing || null, overtime_eligible: f.overtime_eligible !== false, active: f.active !== false };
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
        <Field label={tx("Eintrittsdatum")}><input type="date" className={inp} value={f.join_date || ""} onChange={(e) => set("join_date", e.target.value)} data-join /></Field>
        <Field label={tx("Stelle")}><input className={inp} value={f.job_title || ""} onChange={(e) => set("job_title", e.target.value)} /></Field>
        <Field label={tx("MOHRE Personal ID (14 Ziffern)")}><input className={inp} inputMode="numeric" value={f.mol_id || ""} onChange={(e) => set("mol_id", e.target.value.replace(/\D/g, "").slice(0, 14))} /></Field>
        <Field label={tx("Emirates ID")}><input className={inp} value={f.emirates_id || ""} onChange={(e) => set("emirates_id", e.target.value)} /></Field>
        <Field label={tx("IBAN")}><input className={inp} value={f.iban || ""} onChange={(e) => set("iban", e.target.value.toUpperCase())} /></Field>
        <Field label={tx("Routing Code der Bank (9 Ziffern)")}><input className={inp} inputMode="numeric" value={f.routing || ""} onChange={(e) => set("routing", e.target.value.replace(/\D/g, "").slice(0, 9))} /></Field>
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
  const pay = d.payruns.filter((r) => r.year === y).reduce((a, r) => a + d.payslips.filter((s) => s.payrun_id === r.id).reduce((b, s) => b + num(s.gross) - num(s.unpaid_amount) + num(s.gratuity_accrual), 0), 0);
  const profit = rev - ex - pay;
  const ct = Math.max(0, profit - 375000) * 0.09;
  const Row = ({ no, label, a, v }) => <tr className="border-t border-slate-100"><td className="py-1.5 pr-2 text-slate-500">{no}</td><td className="py-1.5 pr-2">{label}</td><td className="py-1.5 pr-2 text-right font-mono">{a === undefined ? "" : num(a).toFixed(2)}</td><td className="py-1.5 text-right font-mono">{v === undefined ? "" : num(v).toFixed(2)}</td></tr>;
  const csv = () => csvDownload(`VAT-return-Q${q}-${y}.csv`, ["Box", "Description", "Amount (AED)", "VAT (AED)"], [
    ...EMIRATES.map(([c, n], i) => [`1${"abcdefg"[i]}`, `Standard rated supplies in ${n}`, vr.box1[c].amount, vr.box1[c].vat]),
    ["3", "Supplies subject to reverse charge", vr.box3.amount, vr.box3.vat], ["4", "Zero rated supplies", vr.box4, ""], ["5", "Exempt supplies", vr.box5, ""],
    ["8", "Totals", vr.box8.amount, vr.box8.vat], ["9", "Standard rated expenses", vr.box9.amount, vr.box9.vat], ["10", "Supplies subject to reverse charge", vr.box10.amount, vr.box10.vat],
    ["11", "Totals", vr.box11.amount, vr.box11.vat], ["12", "Total value of due tax", "", vr.box12], ["13", "Total value of recoverable tax", "", vr.box13], ["14", "Payable tax for the period", "", vr.box14]]);
  return (
    <div className="space-y-4" data-vat>
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2"><div className="font-medium text-slate-800">{tx("MwSt-Erklärung (VAT 201)")}</div><select className={inpBase} value={yq} onChange={(e) => setYq(e.target.value)}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><span className="text-xs text-slate-500">{ymd(from)} – {ymd(to)}</span><span className="flex-1" /><button type="button" className={btnLight} onClick={csv}><Download size={15} />CSV</button></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
          <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Box</th><th className="py-1">{tx("Beschreibung")}</th><th className="py-1 text-right">{tx("Betrag (AED)")}</th><th className="py-1 text-right">{tx("MwSt (AED)")}</th></tr></thead>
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
            <tr className="border-t-2 border-slate-300 font-semibold"><td className="py-1.5">14</td><td>{vr.box14 >= 0 ? tx("Zahllast") : tx("Erstattung")}</td><td /><td className="py-1.5 text-right font-mono" data-vat-payable>{vr.box14.toFixed(2)}</td></tr>
          </tbody>
        </table></div>
        <p className="mt-2 text-[11px] text-slate-500">{tx("Grundlage: Datum der Rechnung/Gutschrift und der Ausgabe, Beträge in AED. Die Werte tragen Sie im FTA-Portal (EmaraTax) ein – bitte vorher vom Steuerberater prüfen lassen.")}</p>
      </div>
      <div className={card}>
        <div className="mb-2 font-medium text-slate-800">{tx("Körperschaftsteuer {0} (Schätzung)", y)}</div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={tx("Umsatz (netto)")} value={money(rev)} /><Stat label={tx("Ausgaben")} value={money(ex)} /><Stat label={tx("Gehalt inkl. Abfindung")} value={money(pay)} />
          <Stat label={tx("Gewinn (geschätzt)")} value={money(profit)} tone={profit < 0 ? "rose" : undefined} />
        </div>
        <div className="mt-3 text-sm text-slate-700">{tx("Steuer: 0 % bis AED 375.000, 9 % darüber → etwa {0}", money(ct))}</div>
        <p className="mt-1 text-[11px] text-slate-500">{tx("Nur eine grobe Schätzung ohne Abschreibungen, nicht abziehbare Kosten, Freezone-Regeln oder Small Business Relief. Keine Steuerberatung.")}</p>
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
  const exportJournal = () => csvDownload(`journal-${y}.csv`, ["Date", "Reference", "Memo", "Account", "Debit (AED)", "Credit (AED)"], journal({ docs: d.docs, linesByDoc: d.linesByDoc, payments: d.payments, expenses: d.expenses, payruns: d.payruns, payslips: d.payslips }).filter((r) => r.date.startsWith(String(y))).map((r) => [r.date, r.ref, r.memo, r.account, r.debit.toFixed(2), r.credit.toFixed(2)]));
  const exportDocs = () => csvDownload(`invoices-${y}.csv`, ["Type", "Number", "Date", "Due", "Customer", "Customer TRN", "Currency", "Net", "VAT", "Total", "Paid", "Status", "Emirate"], d.docs.filter((x) => x.status !== "draft" && x.issue_date.startsWith(String(y))).map((x) => { const c = ctx.contactById(x.contact_id) || {}; return [x.kind, x.number, x.issue_date, x.due_date || "", c.name || "", c.trn || "", x.currency, x.subtotal, x.vat_total, x.total, x.paid, x.status, x.place_emirate || ""]; }));
  const exportExp = () => csvDownload(`expenses-${y}.csv`, ["Date", "Category", "Supplier", "Supplier TRN", "Reference", "Description", "Net", "VAT", "Total", "VAT recoverable", "Reverse charge", "Receipt"], d.expenses.filter((e) => e.exp_date.startsWith(String(y))).map((e) => { const c = ctx.contactById(e.contact_id) || {}; return [e.exp_date, e.category, c.name || "", c.trn || "", e.ref_no || "", e.description || "", e.net, e.vat, e.total, e.vat_recoverable ? "yes" : "no", e.reverse_charge ? "yes" : "no", e.has_receipt ? "yes" : "no"]; }));
  const exportPay = () => csvDownload(`payroll-${y}.csv`, ["Month", "Name", "Basic", "Housing", "Transport", "Other", "OT h", "OT night h", "OT amount", "Unpaid days", "Unpaid amount", "Bonus", "Other deduction", "Gross", "Net", "Gratuity accrual", "Status"], d.payruns.filter((r) => r.year === y).flatMap((r) => d.payslips.filter((s) => s.payrun_id === r.id).map((s) => [`${r.year}-${String(r.month).padStart(2, "0")}`, s.name, s.basic, s.housing, s.transport, s.other_allow, s.ot_hours, s.ot_night_hours, s.ot_amount, s.unpaid_days, s.unpaid_amount, s.bonus, s.other_deduction, s.gross, s.net, s.gratuity_accrual, r.status])));
  const ar = d.docs.filter((x) => x.kind === "invoice" && x.status === "issued");
  const bucket = (x) => { const s = docState(x); if (s.key !== "overdue") return 0; return s.days <= 30 ? 1 : s.days <= 60 ? 2 : s.days <= 90 ? 3 : 4; };
  const aging = [0, 1, 2, 3, 4].map((b) => ar.filter((x) => bucket(x) === b).reduce((a, x) => a + toAed(balanceOf(x), x), 0));
  return (
    <div className="space-y-4" data-reports>
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2"><div className="font-medium text-slate-800">{tx("Gewinn und Verlust")}</div><select className={inpBase} value={y} onChange={(e) => setY(Number(e.target.value))}>{[0, 1, 2, 3].map((i) => <option key={i} value={new Date().getFullYear() - i}>{new Date().getFullYear() - i}</option>)}</select></div>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
          <thead className="text-xs text-slate-500"><tr><th className="py-1 text-left" />{months.map((m) => <th key={m} className="py-1 text-right">{tx(MONTHS[Number(m.slice(5)) - 1])}</th>)}<th className="py-1 text-right">{tx("Jahr")}</th></tr></thead>
          <tbody className="font-mono">
            <tr className="border-t border-slate-100"><td className="py-1 font-sans">{tx("Umsatz")}</td>{months.map((m) => <td key={m} className="py-1 text-right">{Math.round(n.rev[m] || 0).toLocaleString("en-US")}</td>)}<td className="py-1 text-right">{Math.round(sum(n.rev)).toLocaleString("en-US")}</td></tr>
            <tr className="border-t border-slate-100"><td className="py-1 font-sans">{tx("Ausgaben")}</td>{months.map((m) => <td key={m} className="py-1 text-right">{Math.round(n.exp[m] || 0).toLocaleString("en-US")}</td>)}<td className="py-1 text-right">{Math.round(sum(n.exp)).toLocaleString("en-US")}</td></tr>
            <tr className="border-t border-slate-100"><td className="py-1 font-sans">{tx("Gehalt")}</td>{months.map((m) => <td key={m} className="py-1 text-right">{Math.round(n.pay[m] || 0).toLocaleString("en-US")}</td>)}<td className="py-1 text-right">{Math.round(sum(n.pay)).toLocaleString("en-US")}</td></tr>
            <tr className="border-t-2 border-slate-300 font-semibold"><td className="py-1 font-sans">{tx("Ergebnis")}</td>{months.map((m) => { const v = (n.rev[m] || 0) - (n.exp[m] || 0) - (n.pay[m] || 0); return <td key={m} className={`py-1 text-right ${v < 0 ? "text-rose-700" : ""}`}>{Math.round(v).toLocaleString("en-US")}</td>; })}<td className="py-1 text-right">{Math.round(sum(n.rev) - sum(n.exp) - sum(n.pay)).toLocaleString("en-US")}</td></tr>
          </tbody>
        </table></div>
        <p className="mt-1 text-[11px] text-slate-500">{tx("AED, netto ohne MwSt; Gehalt inkl. Rückstellung Abfindung.")}</p>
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
        <p className="mt-2 text-[11px] text-slate-500">{tx("CSV-Dateien öffnen sich in Excel. Das Journal ist die doppelte Buchführung, automatisch aus Rechnungen, Zahlungen, Ausgaben und Gehaltsläufen erzeugt.")}</p>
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
        <p className="mt-2 text-xs text-slate-500">{tx("Ablauf: XML herunterladen → beim ASP hochladen (oder später automatisch per Schnittstelle) → Status hier setzen.")}</p>
      </div>
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[620px] text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">{tx("Nummer")}</th><th className="px-3 py-2">{tx("Datum")}</th><th className="px-3 py-2">{tx("Kunde")}</th><th className="px-3 py-2 text-right">{tx("Gesamt")}</th><th className="px-3 py-2">{tx("E-Rechnung")}</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {!list.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">{tx("Noch keine ausgestellten Belege.")}</td></tr>}
            {list.map((x) => (
              <tr key={x.id} className="border-t border-slate-100">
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
      <p className="text-[11px] text-slate-500">{tx("Registrierung ist Pflicht ab AED 375.000 steuerpflichtigem Umsatz im Jahr. Ohne Registrierung heißt der Beleg „Invoice“ statt „Tax Invoice“.")}</p>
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
      <p className="text-[11px] text-slate-500">{tx("Pflicht in den VAE stufenweise ab 2027 (Firmen unter AED 50 Mio. Umsatz: 1. Juli 2027). Bis dahin freiwillig. Logo und Telefon kommen aus „Firmendaten“ im Dienstplan.")}</p>
      <Msg msg={msg} />
      <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={save} data-save-acc-settings><Check size={15} />{tx("Speichern")}</button></div>
    </div>
  );
}
