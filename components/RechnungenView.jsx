"use client";
// Rechnungen Deutschland mit E-Rechnung (21.12.2026, Skript 100). Eigenes Produkt „rechnungen“.
// In Touren als Menüpunkt (embedded), ohne Touren als eigene Seite /rechnungen.
//   Rechnungen & Rechnungskorrekturen (21.12.2026: statt „Gutschrift“ – § 14 UStG) · „Aus Aufträgen abrechnen“ (erledigte Touren-Aufträge) · Kunden · Preise · Firmendaten
//   Ausstellen nur über re_issue() (Server rechnet nach, vergibt die Nummer, friert Firma/Kunde ein; danach unveränderbar, GoBD)
//   Dateien: ZUGFeRD (PDF/A-3 mit factur-x.xml) und XRechnung (UBL) – lib/eRechnung.js, lib/zugferdPdf.js
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import PlannerShell from "./PlannerShell";
import { tx, dmy, getLang } from "../lib/i18n";
import { useLang } from "../lib/useLang";
import { calcDoc, missing, buildXRechnung, buildCII, UNITS, VAT_MODES, r2 } from "../lib/eRechnung";
import { Receipt, Plus, X, Download, FileText, Trash2, Users, Tag, Building2, LogOut, Check, ClipboardList, Printer } from "lucide-react";

const inp = "w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white disabled:bg-slate-50";
const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-teal-600 hover:bg-teal-700 text-white`;
const btnLight = `${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`;
const btnDanger = `${btn} border border-rose-200 bg-white hover:bg-rose-50 text-rose-700`;
const lbl = "block text-xs font-medium text-slate-600 mb-1";
const card = "rounded-xl border border-slate-200 bg-white p-4";
const pad = (x) => String(x).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoOf(new Date());
const dIso = (iso) => (iso ? dmy(new Date(`${iso}T12:00:00`)) : "");
const num = (v) => { const x = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(x) ? x : 0; };
const fmtIn = (v) => (v === null || v === undefined || v === "" ? "" : String(v).replace(".", getLang() === "en" ? "." : ","));
const money = (v) => new Intl.NumberFormat(getLang() === "en" ? "en-GB" : "de-DE", { style: "currency", currency: "EUR" }).format(Number(v) || 0);
const custName = (c) => (c ? c.company || c.name || "" : "");

export function reErr(e) {
  const m = (e && (e.message || e.details)) || String(e || "");
  let k;
  if ((k = m.match(/re_missing:(.*)/))) return tx("Zum Ausstellen fehlt noch: {0}", k[1]);
  if ((k = m.match(/re_job_billed:(\S*)/))) return tx("Dieser Auftrag ist schon abgerechnet ({0}).", k[1]);
  if (/re_doc_issued/.test(m)) return tx("Ausgestellte Belege können nicht mehr geändert werden – bitte eine Rechnungskorrektur erstellen.");
  if (/re_pay_draft/.test(m)) return tx("Zahlungen erst nach dem Ausstellen.");
  if (/re_issue_only/.test(m)) return tx("Bitte über „Ausstellen“.");
  if (/violates foreign key.*re_contacts|re_docs_contact_id_fkey/.test(m)) return tx("Dieser Kunde hat schon Belege und kann nicht gelöscht werden.");
  if (/row-level security|permission denied|re_no_access/i.test(m)) return tx("Keine Berechtigung.");
  return m || tx("Unbekannter Fehler");
}

// freie Adresse „Straße 1, 12345 Ort“ zerlegen (Touren-Adressen sind Freitext)
export function splitAddress(a) {
  const s = String(a || "").replace(/\s*\n\s*/g, ", ").trim();
  const m = s.match(/^(.*?)[,\s]+(\d{5})\s+([^,]+?)(?:,\s*(Deutschland|Germany|DE))?$/i);
  return m ? { street: m[1].replace(/,\s*$/, ""), zip: m[2], city: m[3] } : { street: s, zip: "", city: "" };
}

const Msg = ({ msg }) => (msg ? <div role={msg.kind === "err" ? "alert" : "status"} className={`mt-3 rounded-lg px-3 py-2 text-sm ${msg.kind === "err" ? "bg-rose-50 text-rose-800" : msg.kind === "warn" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{msg.text}</div> : null);
function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`w-full ${wide ? "max-w-5xl" : "max-w-xl"} rounded-2xl bg-white p-5 shadow-xl`} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={tx("Schließen")}><X size={18} /></button></div>
        {children}
      </div>
    </div>
  );
}
function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
let assetCache = null;
async function pdfAssets() {
  if (assetCache) return assetCache;
  const get = async (p) => { const r = await fetch(p); if (!r.ok) throw new Error(`${p}: ${r.status}`); return new Uint8Array(await r.arrayBuffer()); };
  const [regular, bold, icc] = await Promise.all([get("/erechnung/LiberationSans-Regular.ttf"), get("/erechnung/LiberationSans-Bold.ttf"), get("/erechnung/sRGB.icc")]);
  assetCache = { regular, bold, icc };
  return assetCache;
}

export default function RechnungenView({ embedded = false }) {
  useLang();
  const org = useContext(OrgContext);
  const sb = org.supabase;
  const hasTouren = (org.products || []).includes("touren");
  const [tab, setTab] = useState("docs");
  const [d, setD] = useState(null); // { settings, contacts, docs, prices, services, customers, addresses, billed }
  const [msg, setMsg] = useState(null);
  const [edit, setEdit] = useState(null); // { doc } | { new: true, kind, ref }
  const [fromJobs, setFromJobs] = useState(false);
  const [filter, setFilter] = useState("all");

  const load = useCallback(async () => {
    const q = (t) => sb.from(t).select("*").eq("org_id", org.orgId);
    const [s, c, docs, pr, sv, cu, ad, bl, pa] = await Promise.all([
      q("re_settings").maybeSingle(), q("re_contacts").order("name"), q("re_docs").order("created_at", { ascending: false }), q("re_prices"),
      hasTouren ? q("service_types").order("sort_order") : { data: [] }, hasTouren ? q("customers").order("customer_no") : { data: [] },
      hasTouren ? q("customer_addresses").order("created_at") : { data: [] },
      sb.from("re_lines").select("touren_job_id, doc_id").eq("org_id", org.orgId).not("touren_job_id", "is", null),
      sb.from("re_payments").select("pay_date, amount").eq("org_id", org.orgId).gte("pay_date", `${today().slice(0, 7)}-01`),
    ]);
    const err = s.error || c.error || docs.error || pr.error;
    if (err) { setMsg({ kind: "err", text: reErr(err) }); return; }
    setD({ settings: s.data || null, contacts: c.data || [], docs: docs.data || [], prices: pr.data || [], services: sv.data || [], customers: cu.data || [], addresses: ad.data || [], billed: bl.data || [], payMonth: r2((pa.data || []).reduce((a, x) => a + num(x.amount), 0)) });
  }, [sb, org.orgId, hasTouren]);
  useEffect(() => { load(); }, [load]);

  const tday = today();
  const openAmt = (x) => r2(num(x.total) - num(x.paid));
  const stateOf = (x) => (x.status === "draft" ? "draft" : x.kind === "credit" ? "credit" : openAmt(x) <= 0.004 ? "paid" : x.due_date && x.due_date < tday ? "overdue" : "open");
  const docsShown = useMemo(() => (d ? d.docs.filter((x) => filter === "all" || stateOf(x) === filter) : []), [d, filter]); // eslint-disable-line react-hooks/exhaustive-deps
  const kpi = useMemo(() => {
    if (!d) return null;
    const inv = d.docs.filter((x) => x.kind === "invoice" && x.status === "issued");
    return {
      open: r2(inv.filter((x) => stateOf(x) === "open").reduce((a, x) => a + openAmt(x), 0)),
      overdue: r2(inv.filter((x) => stateOf(x) === "overdue").reduce((a, x) => a + openAmt(x), 0)),
      paidMonth: d.payMonth || 0,
    };
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const billedSet = useMemo(() => new Set((d ? d.billed : []).map((x) => x.touren_job_id)), [d]);
  const contactName = (id) => ((d && d.contacts.find((c) => c.id === id)) || {}).name || "—";

  const tabs = [["docs", "Rechnungen", Receipt], ["contacts", "Kunden", Users], ...(hasTouren ? [["prices", "Preise", Tag]] : []), ["settings", "Firmendaten", Building2]];
  const seg = (
    <div className="mb-4 flex flex-wrap gap-1.5" role="tablist">
      {tabs.map(([k, l, I]) => (
        <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-re-tab={k}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${tab === k ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}><I size={15} aria-hidden="true" />{tx(l)}</button>
      ))}
    </div>
  );
  const noSettings = d && (!d.settings || !d.settings.legal_name);
  const body = !d ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : (
    <>
      {seg}
      <Msg msg={msg} />
      {tab === "docs" && (
        <div className="mt-2 space-y-3" data-re-docs>
          {noSettings && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{tx("Bitte zuerst die Firmendaten eintragen (Name, Anschrift, Steuernummer, IBAN) – sie stehen auf jeder Rechnung.")} <button type="button" className="underline" onClick={() => setTab("settings")}>{tx("Firmendaten")}</button></div>}
          <div className="flex flex-wrap items-center gap-2">
            {hasTouren && <button type="button" className={btnPrimary} onClick={() => setFromJobs(true)} data-re-fromjobs><ClipboardList size={16} />{tx("Aus Aufträgen abrechnen")}</button>}
            <button type="button" className={hasTouren ? btnLight : btnPrimary} onClick={() => setEdit({ new: true, kind: "invoice" })} data-re-new><Plus size={16} />{tx("Freie Rechnung")}</button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className={card}><div className="text-xs text-slate-500">{tx("Offen")}</div><div className="mt-1 text-xl font-bold" data-re-kpi-open>{money(kpi.open)}</div></div>
            <div className={card}><div className="text-xs text-slate-500">{tx("Überfällig")}</div><div className="mt-1 text-xl font-bold text-rose-700">{money(kpi.overdue)}</div></div>
            <div className={card}><div className="text-xs text-slate-500">{tx("Bezahlt diesen Monat")}</div><div className="mt-1 text-xl font-bold text-emerald-700">{money(kpi.paidMonth)}</div></div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[["all", "Alle"], ["draft", "Entwürfe"], ["open", "Offen"], ["overdue", "Überfällig"], ["paid", "Bezahlt"], ["credit", "Korrekturen"]].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} className={`rounded-full border px-2.5 py-1 ${filter === k ? "border-teal-600 bg-teal-50 text-teal-800" : "border-slate-300 bg-white text-slate-600"}`}>{tx(l)}</button>
            ))}
          </div>
          <div className={`${card} overflow-x-auto p-0`}>
            {docsShown.length === 0 ? <p className="p-4 text-sm text-slate-500">{tx("Noch keine Rechnungen.")}</p> : (
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr className="text-left text-xs text-slate-500"><th className="px-4 py-2.5">{tx("Nummer")}</th><th className="px-2">{tx("Kunde")}</th><th className="px-2">{tx("Datum")}</th><th className="px-2">{tx("Fällig")}</th><th className="px-2 text-right">{tx("Betrag")}</th><th className="px-4">{tx("Status")}</th></tr></thead>
                <tbody>
                  {docsShown.map((x) => {
                    const st = stateOf(x);
                    const chip = { draft: ["bg-slate-100 text-slate-600", "Entwurf"], open: ["bg-amber-50 text-amber-800", "offen"], overdue: ["bg-rose-50 text-rose-700", "überfällig"], paid: ["bg-emerald-50 text-emerald-800", "bezahlt"], credit: ["bg-sky-50 text-sky-800", "Korrektur"] }[st];
                    return (
                      <tr key={x.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setEdit({ doc: x })} data-re-row={x.number || "draft"}>
                        <td className="px-4 py-2.5 font-medium text-slate-800">{x.number || <span className="text-slate-400">{tx("Entwurf")}</span>}</td>
                        <td className="px-2">{(x.buyer && x.buyer.name) || contactName(x.contact_id)}</td>
                        <td className="px-2">{dIso(x.issue_date)}</td>
                        <td className="px-2">{x.kind === "invoice" ? dIso(x.due_date) : ""}</td>
                        <td className="px-2 text-right font-semibold">{x.kind === "credit" ? "−" : ""}{money(x.total)}</td>
                        <td className="px-4"><span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${chip[0]}`}>{tx(chip[1])}</span>{st === "open" && num(x.paid) > 0 ? <span className="ml-1 text-xs text-slate-500">{tx("Rest {0}", money(openAmt(x)))}</span> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      {tab === "contacts" && <ContactsView org={org} sb={sb} d={d} reload={load} setMsg={setMsg} />}
      {tab === "prices" && hasTouren && <PricesView org={org} sb={sb} d={d} reload={load} setMsg={setMsg} />}
      {tab === "settings" && <SettingsView org={org} sb={sb} d={d} reload={load} setMsg={setMsg} />}
      {edit && <DocEditor key={edit.doc ? `${edit.doc.id}-${edit.doc.status}-${edit.doc.paid}` : `new-${edit.kind}-${edit.ref || ""}`} org={org} sb={sb} d={d} edit={edit} onClose={() => setEdit(null)} onChanged={async (t, next) => { await load(); if (t) setMsg({ kind: "ok", text: t }); setEdit(next || null); }} />}
      {fromJobs && <FromJobsDialog org={org} sb={sb} d={d} billedSet={billedSet} onClose={() => setFromJobs(false)} onCreated={async (doc) => { setFromJobs(false); await load(); setEdit({ doc }); }} />}
    </>
  );
  if (embedded) return <div data-re-embedded>{body}</div>;
  const sidebar = (
    <nav aria-label={tx("Hauptmenü")} className="dg-nav">
      <div className="dg-brand"><span className="dg-mark" aria-hidden="true"><Receipt size={18} strokeWidth={2} /></span>
        <span className="dg-brand-text"><span className="dg-brand-name">Dienstigo</span><span className="dg-brand-org">{org.orgName}</span></span></div>
      <div className="dg-group"><div className="dg-group-label" style={{ fontSize: 19, fontWeight: 750, color: "#18233A", padding: "2px 12px 10px" }}>{tx("Rechnungen")}</div>
        {tabs.map(([k, l, I]) => <button key={k} type="button" className="dg-item" aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}><I size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx(l)}</span></button>)}
      </div>
      <div className="dg-bottom">
        {org.switchArea && <button type="button" className="dg-item" onClick={org.switchArea}><span className="dg-item-label">{tx("Bereich wechseln")}</span></button>}
        <button type="button" className="dg-item" onClick={() => sb.auth.signOut()}><LogOut size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Abmelden")}</span></button>
      </div>
    </nav>
  );
  return (
    <div className="dg-root min-h-screen bg-[#F4F6FA] p-3 sm:p-5">
      <PlannerShell sidebar={sidebar}>
        <div className="dg-pagehead mb-4"><h1 className="text-2xl font-bold text-slate-900">{tx("Rechnungen")}</h1>
          <p className="text-sm text-slate-600">{tx("Rechnungen und Korrekturen – als E-Rechnung (ZUGFeRD oder XRechnung) und PDF.")}</p></div>
        {body}
      </PlannerShell>
    </div>
  );
}

// ---------- Beleg bearbeiten / ansehen ----------
function DocEditor({ org, sb, d, edit, onClose, onChanged }) {
  const src = edit.doc || null;
  const isNew = !src;
  const ro = !!(src && src.status === "issued");
  const S = d.settings || {};
  const [f, setF] = useState(() => (src ? {
    kind: src.kind, contact_id: src.contact_id || "", issue_date: src.issue_date || "", service_from: src.service_from || "", service_to: src.service_to || "",
    due_date: src.due_date || "", vat_mode: src.vat_mode, buyer_reference: src.buyer_reference || "", leitweg_id: src.leitweg_id || "", notes: src.notes || "", ref_doc_id: src.ref_doc_id || null,
  } : { kind: edit.kind || "invoice", contact_id: edit.contactId || "", issue_date: "", service_from: today(), service_to: "", due_date: "", vat_mode: S.kleinunternehmer ? "klein" : "standard", buyer_reference: "", leitweg_id: "", notes: "", ref_doc_id: edit.ref || null, ...(edit.copy || {}) }));
  const [lines, setLines] = useState(edit.lines || null);
  const [pays, setPays] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [payForm, setPayForm] = useState(null);
  const up = (p) => setF((x) => ({ ...x, ...p }));
  useEffect(() => {
    if (!src) { if (!lines) setLines([{ description: "", qty: "1", unit: "HUR", unit_price: "", vat_rate: 19 }]); return; }
    (async () => {
      const [l, p] = await Promise.all([sb.from("re_lines").select("*").eq("doc_id", src.id).order("pos"), sb.from("re_payments").select("*").eq("doc_id", src.id).order("pay_date")]);
      setLines((l.data || []).map((x) => ({ ...x, qty: fmtIn(x.qty), unit_price: fmtIn(x.unit_price) })));
      setPays(p.data || []);
    })();
  }, [src && src.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const contact = d.contacts.find((c) => c.id === f.contact_id) || null;
  const credit = f.kind === "credit";
  const refDoc = f.ref_doc_id ? d.docs.find((x) => x.id === f.ref_doc_id) : null;
  const numLines = (lines || []).map((l) => ({ ...l, qty: num(l.qty), unit_price: num(l.unit_price), vat_rate: Number(l.vat_rate) }));
  const T = calcDoc(numLines, f.vat_mode);
  const setLine = (i, k, v) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const docForFile = () => {
    const base = src && ro ? { ...src } : { ...f, number: (src && src.number) || tx("ENTWURF"), issue_date: f.issue_date || today() };
    return { ...base, ref_number: refDoc ? refDoc.number : null, ref_date: refDoc ? refDoc.issue_date : null };
  };
  const sellerFor = () => (ro && src.seller ? src.seller : S);
  const buyerFor = () => (ro && src.buyer ? src.buyer : { ...(contact || {}), customer_no: contact && contact.touren_customer_id ? ((d.customers.find((c) => c.id === contact.touren_customer_id) || {}).customer_no || null) : null });

  async function save(quiet) {
    if (ro) return src.id;
    setMsg(null);
    if (!f.contact_id) { setMsg({ kind: "err", text: tx("Bitte einen Kunden wählen.") }); return null; }
    const ls = (lines || []).filter((l) => String(l.description || "").trim() || num(l.unit_price));
    if (ls.some((l) => !String(l.description || "").trim())) { setMsg({ kind: "err", text: tx("Jede Position braucht eine Beschreibung.") }); return null; }
    setBusy(true);
    const row = { org_id: org.orgId, kind: f.kind, contact_id: f.contact_id, issue_date: f.issue_date || null, service_from: f.service_from || null, service_to: f.service_to || null,
      due_date: credit ? null : f.due_date || null, vat_mode: f.vat_mode, buyer_reference: f.buyer_reference || null, leitweg_id: f.leitweg_id || null, notes: f.notes || null, ref_doc_id: f.ref_doc_id || null,
      subtotal: T.subtotal, vat_total: T.vat, total: T.total };
    const r = isNew ? await sb.from("re_docs").insert({ ...row, status: "draft" }).select().single() : await sb.from("re_docs").update(row).eq("id", src.id).select().single();
    if (r.error) { setBusy(false); setMsg({ kind: "err", text: reErr(r.error) }); return null; }
    const id = r.data.id;
    if (!isNew) { const del = await sb.from("re_lines").delete().eq("doc_id", id); if (del.error) { setBusy(false); setMsg({ kind: "err", text: reErr(del.error) }); return null; } }
    if (ls.length) {
      const ins = await sb.from("re_lines").insert(ls.map((l, i) => ({ doc_id: id, org_id: org.orgId, pos: i, description: String(l.description).trim().slice(0, 500), qty: num(l.qty), unit: l.unit || "HUR", unit_price: num(l.unit_price), vat_rate: Number(l.vat_rate) || 0, touren_job_id: l.touren_job_id || null })));
      if (ins.error) { setBusy(false); setMsg({ kind: "err", text: reErr(ins.error) }); return null; }
    }
    setBusy(false);
    if (!quiet) onChanged(tx("Entwurf gespeichert ✓"), { doc: r.data });
    return id;
  }
  async function issue() {
    const miss = missing({ seller: S, buyer: buyerFor(), doc: { ...f }, lines: numLines.filter((l) => String(l.description || "").trim()) });
    if (miss.length) { setMsg({ kind: "err", text: tx("Zum Ausstellen fehlt noch: {0}", miss.join(", ")) }); return; }
    const zero = numLines.filter((l) => String(l.description || "").trim() && !(num(l.unit_price) > 0)).length;
    if (zero && !window.confirm(tx("{0} Position(en) ohne Preis. Trotzdem weiter?", zero))) return;
    if (!window.confirm(tx("{0} jetzt ausstellen? Danach kann sie nicht mehr geändert werden (nur per Rechnungskorrektur).", credit ? tx("Rechnungskorrektur") : tx("Rechnung")))) return;
    const id = await save(true); if (!id) return;
    setBusy(true);
    const r = await sb.rpc("re_issue", { p_doc: id });
    setBusy(false);
    if (r.error) { setMsg({ kind: "err", text: reErr(r.error) }); return; }
    const fresh = await sb.from("re_docs").select("*").eq("id", id).single();
    onChanged(tx("{0} ausgestellt ✓", r.data), { doc: fresh.data });
  }
  async function remove() {
    if (!window.confirm(tx("Diesen Entwurf löschen?"))) return;
    const r = await sb.from("re_docs").delete().eq("id", src.id);
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    onChanged(tx("Gelöscht"));
  }
  async function file(kind) {
    setMsg(null);
    const doc = docForFile(), seller = sellerFor(), buyer = buyerFor();
    const ls = numLines.filter((l) => String(l.description || "").trim());
    try {
      if (kind === "xr") { download(`${doc.number}.xml`, buildXRechnung({ doc, lines: ls, seller, buyer }), "application/xml"); return; }
      setBusy(true);
      const { buildZugferdPdf } = await import("../lib/zugferdPdf");
      const bytes = await buildZugferdPdf({ doc, lines: ls, seller, buyer, xml: buildCII({ doc, lines: ls, seller, buyer }), assets: await pdfAssets() });
      const blob = new Blob([bytes], { type: "application/pdf" });
      if (kind === "view") { const w = window.open(URL.createObjectURL(blob), "_blank"); if (!w) download(`${doc.number}.pdf`, blob); }
      else download(`${doc.number}.pdf`, blob);
    } catch (e) { setMsg({ kind: "err", text: tx("Die Datei konnte nicht erstellt werden: {0}", String(e.message || e)) }); }
    finally { setBusy(false); }
  }
  async function addPay() {
    const amt = num(payForm.amount);
    if (!(amt > 0)) return setMsg({ kind: "err", text: tx("Bitte einen Betrag eintragen.") });
    const r = await sb.from("re_payments").insert({ doc_id: src.id, org_id: org.orgId, pay_date: payForm.date || today(), amount: amt, note: payForm.note || null });
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    setPayForm(null);
    const fresh = await sb.from("re_docs").select("*").eq("id", src.id).single();
    onChanged(tx("Zahlung eingetragen ✓"), { doc: fresh.data });
  }
  async function delPay(p) {
    if (!window.confirm(tx("Zahlung vom {0} über {1} löschen?", dIso(p.pay_date), money(p.amount)))) return;
    const r = await sb.from("re_payments").delete().eq("id", p.id);
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    const fresh = await sb.from("re_docs").select("*").eq("id", src.id).single();
    onChanged(tx("Zahlung gelöscht"), { doc: fresh.data });
  }
  const makeCredit = () => onChanged(null, { new: true, kind: "credit", ref: src.id, contactId: src.contact_id, copy: { service_from: src.service_from || today(), service_to: src.service_to || "", vat_mode: src.vat_mode, buyer_reference: src.buyer_reference || "", leitweg_id: src.leitweg_id || "" }, lines: (lines || []).map((l) => ({ description: l.description, qty: l.qty, unit: l.unit, unit_price: l.unit_price, vat_rate: l.vat_rate })) });

  const title = isNew ? (credit ? tx("Neue Rechnungskorrektur") : tx("Neue Rechnung")) : `${credit ? tx("Rechnungskorrektur") : tx("Rechnung")} ${src.number || tx("(Entwurf)")}`;
  const field = (label, el) => <div><label className={lbl}>{label}</label>{el}</div>;
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="flex flex-col gap-4 lg:flex-row" data-re-editor>
        <div className="min-w-0 flex-1 space-y-4">
          {credit && refDoc && <div className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">{tx("Korrektur zur Rechnung {0} vom {1}", refDoc.number, dIso(refDoc.issue_date))}</div>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {field(tx("Kunde"), <select className={inp} value={f.contact_id} disabled={ro || (credit && !!refDoc)} onChange={(e) => up({ contact_id: e.target.value })} data-re-contact>
              <option value="">{tx("— wählen —")}</option>{d.contacts.filter((c) => c.active || c.id === f.contact_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>)}
            {field(tx("Umsatzsteuer"), <select className={inp} value={f.vat_mode} disabled={ro} onChange={(e) => up({ vat_mode: e.target.value })} data-re-vatmode>{VAT_MODES.map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}</select>)}
            {field(tx("Leistung von"), <input type="date" className={inp} value={f.service_from} disabled={ro} onChange={(e) => up({ service_from: e.target.value })} data-re-from />)}
            {field(tx("Leistung bis (optional)"), <input type="date" className={inp} value={f.service_to} disabled={ro} onChange={(e) => up({ service_to: e.target.value })} />)}
            {field(tx("Rechnungsdatum"), <input type="date" className={inp} value={f.issue_date} disabled={ro} placeholder={tx("beim Ausstellen: heute")} onChange={(e) => up({ issue_date: e.target.value })} />)}
            {!credit && field(tx("Fällig am"), <input type="date" className={inp} value={f.due_date} disabled={ro} onChange={(e) => up({ due_date: e.target.value })} title={tx("Leer = Rechnungsdatum + Zahlungsziel")} />)}
            {field(tx("Ihre Referenz / Bestellnummer"), <input className={inp} value={f.buyer_reference} disabled={ro} maxLength={100} onChange={(e) => up({ buyer_reference: e.target.value })} />)}
            {field(tx("Leitweg-ID (nur Behörden)"), <input className={inp} value={f.leitweg_id} disabled={ro} maxLength={50} onChange={(e) => up({ leitweg_id: e.target.value })} />)}
          </div>
          {contact && (!contact.street || !contact.zip || !contact.city || !contact.email) && !ro && <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{tx("Beim Kunden fehlen noch Anschrift oder E-Mail – bitte unter „Kunden“ ergänzen.")}</div>}
          <div>
            <div className="mb-1.5 text-sm font-semibold text-slate-800">{tx("Positionen")}</div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm" data-re-lines>
                <thead><tr className="text-left text-xs text-slate-500"><th className="py-1 pr-2">{tx("Beschreibung")}</th><th className="w-20 py-1 pr-2 text-right">{tx("Menge")}</th><th className="w-28 py-1 pr-2">{tx("Einheit")}</th><th className="w-24 py-1 pr-2 text-right">{tx("Einzelpreis")}</th>{f.vat_mode === "standard" && <th className="w-20 py-1 pr-2">{tx("USt")}</th>}<th className="w-24 py-1 text-right">{tx("Netto")}</th>{!ro && <th className="w-8" />}</tr></thead>
                <tbody>
                  {(lines || []).map((l, i) => (
                    <tr key={i} className="border-t border-slate-100 align-top">
                      <td className="py-1 pr-2"><textarea rows={2} className={`${inp} min-h-[34px] resize-y`} disabled={ro} value={l.description || ""} onChange={(e) => setLine(i, "description", e.target.value)} data-re-line-desc /></td>
                      <td className="py-1 pr-2"><input inputMode="decimal" className={`${inp} text-right`} disabled={ro} value={l.qty} onChange={(e) => setLine(i, "qty", e.target.value)} data-re-line-qty /></td>
                      <td className="py-1 pr-2"><select className={inp} disabled={ro} value={l.unit} onChange={(e) => setLine(i, "unit", e.target.value)}>{UNITS.map(([k, n]) => <option key={k} value={k}>{tx(n)}</option>)}</select></td>
                      <td className="py-1 pr-2"><input inputMode="decimal" className={`${inp} text-right`} disabled={ro} value={l.unit_price} onChange={(e) => setLine(i, "unit_price", e.target.value)} data-re-line-price /></td>
                      {f.vat_mode === "standard" && <td className="py-1 pr-2"><select className={inp} disabled={ro} value={String(l.vat_rate)} onChange={(e) => setLine(i, "vat_rate", Number(e.target.value))}>{[19, 7, 0].map((v) => <option key={v} value={v}>{v} %</option>)}</select></td>}
                      <td className="py-2 text-right font-mono">{money(r2(num(l.qty) * num(l.unit_price)))}</td>
                      {!ro && <td className="py-1"><button type="button" className="rounded p-1 text-slate-400 hover:text-rose-600" aria-label={tx("Position entfernen")} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><X size={15} /></button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!ro && <button type="button" className={`${btnLight} mt-2 border-dashed`} onClick={() => setLines((ls) => [...(ls || []), { description: "", qty: "1", unit: "HUR", unit_price: "", vat_rate: 19 }])} data-re-addline><Plus size={14} />{tx("Position")}</button>}
            <div className="ml-auto mt-3 w-full max-w-xs space-y-1 text-sm" data-re-totals>
              <div className="flex"><span className="flex-1 text-slate-600">{tx("Netto")}</span><span>{money(T.subtotal)}</span></div>
              {T.taxes.map((t) => <div key={`${t.cat}${t.rate}`} className="flex"><span className="flex-1 text-slate-600">{t.cat === "S" ? tx("USt {0} %", t.rate) : t.cat === "E" ? tx("keine USt (§ 19)") : t.cat === "AE" ? tx("keine USt (§ 13b)") : tx("USt 0 %")}</span><span>{money(t.tax)}</span></div>)}
              <div className="flex border-t border-slate-200 pt-1 text-base font-bold"><span className="flex-1">{tx("Gesamt")}</span><span data-re-total>{money(T.total)}</span></div>
            </div>
          </div>
          {field(tx("Hinweis auf der Rechnung (optional)"), <textarea rows={2} className={inp} disabled={ro} value={f.notes} maxLength={1000} onChange={(e) => up({ notes: e.target.value })} />)}
          <Msg msg={msg} />
        </div>
        <aside className="w-full shrink-0 space-y-3 lg:w-72">
          {!ro && (
            <div className={`${card} space-y-2`}>
              <button type="button" className={`${btnPrimary} w-full justify-center`} onClick={issue} disabled={busy} data-re-issue><Check size={16} />{tx("Ausstellen")}</button>
              <button type="button" className={`${btnLight} w-full justify-center`} onClick={() => save(false)} disabled={busy} data-re-save>{tx("Als Entwurf speichern")}</button>
              <button type="button" className={`${btnLight} w-full justify-center`} onClick={() => file("view")} disabled={busy}><Printer size={15} />{tx("Vorschau (PDF)")}</button>
              {!isNew && <button type="button" className={`${btnDanger} w-full justify-center`} onClick={remove} disabled={busy}><Trash2 size={15} />{tx("Entwurf löschen")}</button>}
              <p className="text-xs text-slate-500">{tx("Nach dem Ausstellen ist der Beleg unveränderbar (GoBD); Korrektur nur per Rechnungskorrektur.")}</p>
            </div>
          )}
          {ro && (
            <div className={`${card} space-y-2`} data-re-files>
              <div className="text-sm font-semibold text-slate-800">{tx("E-Rechnung")}</div>
              <button type="button" className={`${btnPrimary} w-full flex-col items-start`} onClick={() => file("pdf")} disabled={busy} data-re-zugferd><span className="inline-flex items-center gap-1.5"><Download size={15} />ZUGFeRD (PDF)</span><span className="text-[11px] font-normal opacity-90">{tx("für die meisten Kunden – lesbar und maschinenlesbar")}</span></button>
              <button type="button" className={`${btnLight} w-full flex-col items-start`} onClick={() => file("xr")} disabled={busy} data-re-xrechnung><span className="inline-flex items-center gap-1.5"><FileText size={15} />XRechnung (XML)</span><span className="text-[11px] font-normal text-slate-500">{tx("für Behörden und Kunden, die XML wünschen")}</span></button>
              <button type="button" className={`${btnLight} w-full justify-center`} onClick={() => file("view")} disabled={busy}><Printer size={15} />{tx("PDF ansehen / drucken")}</button>
              <p className="text-[11px] text-slate-500">{tx("Ausgestellt am {0} von {1}.", src.issued_at ? dmy(new Date(src.issued_at)) : "", src.issued_by_name || "—")}</p>
            </div>
          )}
          {ro && !credit && (
            <div className={`${card} space-y-2`} data-re-payments>
              <div className="flex items-center"><span className="flex-1 text-sm font-semibold text-slate-800">{tx("Zahlungen")}</span><span className="text-xs text-slate-500">{tx("offen {0}", money(r2(num(src.total) - num(src.paid))))}</span></div>
              {pays.map((p) => <div key={p.id} className="flex items-center gap-2 text-sm"><span className="text-slate-600">{dIso(p.pay_date)}</span><span className="flex-1 truncate text-xs text-slate-500">{p.note}</span><span className="font-medium">{money(p.amount)}</span><button type="button" className="text-slate-400 hover:text-rose-600" aria-label={tx("Zahlung löschen")} onClick={() => delPay(p)}><X size={14} /></button></div>)}
              {payForm ? (
                <div className="space-y-2">
                  <input type="date" className={inp} value={payForm.date} onChange={(e) => setPayForm({ ...payForm, date: e.target.value })} />
                  <input inputMode="decimal" className={inp} value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} placeholder={tx("Betrag")} data-re-pay-amount />
                  <input className={inp} value={payForm.note} maxLength={200} onChange={(e) => setPayForm({ ...payForm, note: e.target.value })} placeholder={tx("Notiz (optional)")} />
                  <div className="flex gap-2"><button type="button" className={btnLight} onClick={() => setPayForm(null)}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={addPay} data-re-pay-save>{tx("Speichern")}</button></div>
                </div>
              ) : r2(num(src.total) - num(src.paid)) > 0 && <button type="button" className={`${btnLight} w-full justify-center`} onClick={() => setPayForm({ date: today(), amount: fmtIn(r2(num(src.total) - num(src.paid)).toFixed(2)), note: "" })} data-re-pay>{tx("Zahlung eintragen")}</button>}
              <button type="button" className={`${btnLight} w-full justify-center`} onClick={makeCredit} data-re-credit>{tx("Rechnung korrigieren / stornieren")}</button>
            </div>
          )}
        </aside>
      </div>
    </Modal>
  );
}

// ---------- Aus Touren-Aufträgen abrechnen ----------
function FromJobsDialog({ org, sb, d, billedSet, onClose, onCreated }) {
  const now = new Date();
  const [from, setFrom] = useState(isoOf(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
  const [to, setTo] = useState(today());
  const [jobs, setJobs] = useState(null);
  const [cust, setCust] = useState("");
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    (async () => {
      const r = await sb.from("jobs").select("id, job_no, customer_id, address_id, address_text, work_date, start_time, duration_min, staff_needed, service_type_id, status").eq("org_id", org.orgId).eq("status", "done").gte("work_date", from).lte("work_date", to).order("work_date");
      setJobs(r.error ? [] : (r.data || []).filter((j) => !billedSet.has(j.id)));
    })();
  }, [sb, org.orgId, from, to, billedSet]);
  const byCust = useMemo(() => { const g = {}; (jobs || []).forEach((j) => { (g[j.customer_id] = g[j.customer_id] || []).push(j); }); return g; }, [jobs]);
  const custs = Object.keys(byCust).map((id) => ({ id, c: d.customers.find((c) => c.id === id), n: byCust[id].length })).sort((a, b) => custName(a.c).localeCompare(custName(b.c)));
  useEffect(() => { if (!cust && custs.length) setCust(custs[0].id); }, [custs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPick(Object.fromEntries((byCust[cust] || []).map((j) => [j.id, true]))); }, [cust, jobs]); // eslint-disable-line react-hooks/exhaustive-deps
  const svcName = (id) => ((d.services.find((s) => s.id === id) || {}).name) || tx("Einsatz");
  const priceOf = (j) => d.prices.find((p) => p.service_type_id === j.service_type_id && p.customer_id === j.customer_id) || d.prices.find((p) => p.service_type_id === j.service_type_id && !p.customer_id) || null;
  const lineOf = (j) => {
    const p = priceOf(j); const persons = Math.max(1, Number(j.staff_needed) || 1); const h = Math.round(((Number(j.duration_min) || 0) / 60) * 100) / 100;
    const unit = p ? p.unit : "HUR";
    const qty = unit === "HUR" ? Math.round(h * (p && p.per_person === false ? 1 : persons) * 100) / 100 : 1;
    return { description: `${svcName(j.service_type_id)} ${dIso(j.work_date)}${persons > 1 ? ` (${tx("{0} Personen", persons)})` : ""} – #${j.job_no}`, qty: fmtIn(qty), unit, unit_price: p ? fmtIn(Number(p.price).toFixed(2)) : "", vat_rate: 19, touren_job_id: j.id, _noPrice: !p };
  };
  const chosen = (byCust[cust] || []).filter((j) => pick[j.id]);
  async function create() {
    setMsg(null);
    if (!chosen.length) return setMsg({ kind: "err", text: tx("Bitte mindestens einen Auftrag wählen.") });
    setBusy(true);
    // Rechnungsempfänger: vorhandenen Kunden nehmen oder aus Touren anlegen
    let contact = d.contacts.find((c) => c.touren_customer_id === cust);
    if (!contact) {
      const c = d.customers.find((x) => x.id === cust) || {};
      const adr = d.addresses.find((a) => a.customer_id === cust && a.active !== false);
      const sp = splitAddress(adr && adr.address);
      const r = await sb.from("re_contacts").insert({ org_id: org.orgId, name: custName(c) || tx("Kunde"), contact_name: c.company && c.name ? c.name : null, email: c.email || null, ...sp, touren_customer_id: cust }).select().single();
      if (r.error) { setBusy(false); return setMsg({ kind: "err", text: reErr(r.error) }); }
      contact = r.data;
    }
    const days = chosen.map((j) => j.work_date).sort();
    const S = d.settings || {};
    const doc = await sb.from("re_docs").insert({ org_id: org.orgId, kind: "invoice", status: "draft", contact_id: contact.id, service_from: days[0], service_to: days[days.length - 1], vat_mode: S.kleinunternehmer ? "klein" : "standard" }).select().single();
    if (doc.error) { setBusy(false); return setMsg({ kind: "err", text: reErr(doc.error) }); }
    const ins = await sb.from("re_lines").insert(chosen.map((j, i) => { const l = lineOf(j); return { doc_id: doc.data.id, org_id: org.orgId, pos: i, description: l.description, qty: num(l.qty), unit: l.unit, unit_price: num(l.unit_price), vat_rate: 19, touren_job_id: j.id }; }));
    setBusy(false);
    if (ins.error) { await sb.from("re_docs").delete().eq("id", doc.data.id); return setMsg({ kind: "err", text: reErr(ins.error) }); }
    onCreated(doc.data);
  }
  const noPrice = chosen.filter((j) => !priceOf(j)).length;
  return (
    <Modal title={tx("Aus Aufträgen abrechnen")} onClose={onClose} wide>
      <div className="space-y-3" data-re-fromjobs-dialog>
        <div className="flex flex-wrap items-end gap-3">
          <div><label className={lbl}>{tx("Erledigt von")}</label><input type="date" className={inp} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={lbl}>{tx("bis")}</label><input type="date" className={inp} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div className="min-w-[220px] flex-1"><label className={lbl}>{tx("Kunde")}</label>
            <select className={inp} value={cust} onChange={(e) => setCust(e.target.value)} data-re-fj-cust>
              {custs.length === 0 && <option value="">{tx("— keine offenen Aufträge —")}</option>}
              {custs.map((x) => <option key={x.id} value={x.id}>{custName(x.c) || "?"} ({x.n})</option>)}
            </select></div>
        </div>
        {jobs === null ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : !(byCust[cust] || []).length ? <p className="text-sm text-slate-500">{tx("Keine erledigten, noch nicht abgerechneten Aufträge in diesem Zeitraum.")}</p> : (
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-slate-200">
            {(byCust[cust] || []).map((j) => { const l = lineOf(j); return (
              <label key={j.id} className="flex items-center gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0" data-re-fj-job>
                <input type="checkbox" checked={!!pick[j.id]} onChange={(e) => setPick((p) => ({ ...p, [j.id]: e.target.checked }))} />
                <span className="min-w-0 flex-1 truncate">{l.description}</span>
                <span className="w-24 text-right text-slate-600">{l.qty} {tx((UNITS.find((u) => u[0] === l.unit) || [0, ""])[1])}</span>
                <span className={`w-24 text-right ${l._noPrice ? "text-amber-700" : "font-medium"}`}>{l._noPrice ? tx("kein Preis") : money(r2(num(l.qty) * num(l.unit_price)))}</span>
              </label>); })}
          </div>
        )}
        {noPrice > 0 && <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{tx("{0} Aufträge haben keinen Preis – unter „Preise“ je Leistung hinterlegen oder in der Rechnung eintragen.", noPrice)}</div>}
        <Msg msg={msg} />
        <div className="flex justify-end gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} onClick={create} disabled={busy || !chosen.length} data-re-fj-create>{tx("Rechnung erstellen ({0} Aufträge)", chosen.length)}</button></div>
      </div>
    </Modal>
  );
}

// ---------- Kunden ----------
function ContactsView({ org, sb, d, reload, setMsg }) {
  const [dlg, setDlg] = useState(null);
  return (
    <div className="mt-2 space-y-3">
      <div><button type="button" className={btnPrimary} onClick={() => setDlg({})} data-re-contact-new><Plus size={16} />{tx("Neuer Kunde")}</button></div>
      <div className={`${card} overflow-x-auto p-0`}>
        {d.contacts.length === 0 ? <p className="p-4 text-sm text-slate-500">{tx("Noch keine Kunden. Kunden aus Touren werden beim Abrechnen automatisch übernommen.")}</p> : (
          <table className="w-full min-w-[640px] text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="px-4 py-2.5">{tx("Name")}</th><th className="px-2">{tx("Anschrift")}</th><th className="px-2">{tx("E-Mail")}</th><th className="px-4" /></tr></thead>
            <tbody>{d.contacts.map((c) => { const incomplete = !c.street || !c.zip || !c.city || !c.email; return (
              <tr key={c.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => setDlg(c)} data-re-contact-row={c.name}>
                <td className="px-4 py-2.5 font-medium">{c.name}{c.touren_customer_id ? <span className="ml-1.5 rounded bg-slate-100 px-1.5 text-[10px] text-slate-600">Touren</span> : null}</td>
                <td className="px-2 text-slate-600">{[c.street, [c.zip, c.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</td>
                <td className="px-2 text-slate-600">{c.email}</td>
                <td className="px-4 text-xs">{incomplete ? <span className="text-amber-700">{tx("unvollständig")}</span> : null}</td>
              </tr>); })}</tbody></table>
        )}
      </div>
      {dlg && <ContactDialog org={org} sb={sb} c={dlg} onClose={() => setDlg(null)} onSaved={async (t) => { setDlg(null); await reload(); setMsg({ kind: "ok", text: t }); }} />}
    </div>
  );
}
function ContactDialog({ org, sb, c, onClose, onSaved }) {
  const [f, setF] = useState({ name: c.name || "", contact_name: c.contact_name || "", street: c.street || "", zip: c.zip || "", city: c.city || "", country: c.country || "DE", email: c.email || "", vat_id: c.vat_id || "", leitweg_id: c.leitweg_id || "", buyer_reference: c.buyer_reference || "", payment_days: c.payment_days ?? "" });
  const [msg, setMsg] = useState(null);
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save() {
    if (!f.name.trim()) return setMsg({ kind: "err", text: tx("Bitte einen Namen eintragen.") });
    const row = { ...f, name: f.name.trim(), country: (f.country || "DE").toUpperCase().slice(0, 2), payment_days: f.payment_days === "" ? null : Math.max(0, Math.min(365, parseInt(f.payment_days, 10) || 0)) };
    Object.keys(row).forEach((k) => { if (row[k] === "") row[k] = null; });
    const r = c.id ? await sb.from("re_contacts").update(row).eq("id", c.id) : await sb.from("re_contacts").insert({ ...row, org_id: org.orgId });
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    onSaved(tx("Gespeichert ✓"));
  }
  async function remove() {
    if (!window.confirm(tx("Kunden „{0}“ löschen?", c.name))) return;
    const r = await sb.from("re_contacts").delete().eq("id", c.id);
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    onSaved(tx("Gelöscht"));
  }
  const fld = (k, l, props = {}) => <div {...(props.wrap || {})}><label className={lbl}>{l}</label><input className={inp} value={f[k]} onChange={up(k)} {...(props.input || {})} /></div>;
  return (
    <Modal title={c.id ? tx("Kunde bearbeiten") : tx("Neuer Kunde")} onClose={onClose}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-re-contact-dialog>
        {fld("name", tx("Firma / Name"), { wrap: { className: "sm:col-span-2" }, input: { maxLength: 200, "data-re-c-name": "" } })}
        {fld("contact_name", tx("Ansprechpartner (optional)"))}
        {fld("email", tx("E-Mail (für die E-Rechnung)"), { input: { type: "email", "data-re-c-email": "" } })}
        {fld("street", tx("Straße und Hausnummer"), { wrap: { className: "sm:col-span-2" }, input: { "data-re-c-street": "" } })}
        {fld("zip", tx("PLZ"), { input: { "data-re-c-zip": "" } })}
        {fld("city", tx("Ort"), { input: { "data-re-c-city": "" } })}
        {fld("vat_id", tx("USt-IdNr. (bei Reverse Charge nötig)"))}
        {fld("payment_days", tx("Zahlungsziel in Tagen (leer = Standard)"), { input: { inputMode: "numeric" } })}
        {fld("buyer_reference", tx("Kunden-Referenz (optional)"))}
        {fld("leitweg_id", tx("Leitweg-ID (nur Behörden)"))}
      </div>
      <Msg msg={msg} />
      <div className="mt-4 flex justify-between gap-2">
        {c.id ? <button type="button" className={btnDanger} onClick={remove}><Trash2 size={15} />{tx("Löschen")}</button> : <span />}
        <div className="flex gap-2"><button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button><button type="button" className={btnPrimary} onClick={save} data-re-c-save>{tx("Speichern")}</button></div>
      </div>
    </Modal>
  );
}

// ---------- Preise je Leistung ----------
function PricesView({ org, sb, d, reload, setMsg }) {
  const general = (sid) => d.prices.find((p) => p.service_type_id === sid && !p.customer_id);
  const [busy, setBusy] = useState(false);
  async function setPrice(sid, patch, existing, customerId = null) {
    setBusy(true);
    const row = { org_id: org.orgId, service_type_id: sid, customer_id: customerId, unit: patch.unit ?? (existing ? existing.unit : "HUR"), price: patch.price ?? (existing ? existing.price : 0), per_person: patch.per_person ?? (existing ? existing.per_person : true) };
    const r = existing ? await sb.from("re_prices").update(row).eq("id", existing.id) : await sb.from("re_prices").insert(row);
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    await reload();
  }
  async function delPrice(p) { const r = await sb.from("re_prices").delete().eq("id", p.id); if (r.error) setMsg({ kind: "err", text: reErr(r.error) }); else await reload(); }
  const [addFor, setAddFor] = useState(null);
  return (
    <div className="mt-2 space-y-3" data-re-prices>
      <p className="text-sm text-slate-600">{tx("Preis netto je Leistung. „Je Stunde“ rechnet Auftragsdauer × Personen; einzelne Kunden können eigene Preise haben.")}</p>
      {d.services.filter((s) => s.active !== false).map((s) => { const g = general(s.id); const specials = d.prices.filter((p) => p.service_type_id === s.id && p.customer_id); return (
        <div key={s.id} className={card} data-re-price={s.name}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[160px] flex-1 font-semibold text-slate-800">{s.name}</div>
            <div className="w-28"><label className={lbl}>{tx("Preis (netto)")}</label><input inputMode="decimal" className={`${inp} text-right`} defaultValue={g ? fmtIn(Number(g.price).toFixed(2)) : ""} placeholder="0,00" key={g ? g.id + g.price : "new"} onBlur={(e) => { const v = num(e.target.value); if (!g && !e.target.value) return; if (!g || v !== Number(g.price)) setPrice(s.id, { price: v }, g); }} data-re-price-input /></div>
            <div className="w-36"><label className={lbl}>{tx("Abrechnung")}</label><select className={inp} value={g ? g.unit : "HUR"} disabled={busy} onChange={(e) => setPrice(s.id, { unit: e.target.value }, g)}><option value="HUR">{tx("je Stunde")}</option><option value="LS">{tx("Pauschale je Auftrag")}</option></select></div>
            {(!g || g.unit === "HUR") && <label className="flex items-center gap-1.5 pb-2 text-sm text-slate-700"><input type="checkbox" checked={g ? g.per_person !== false : true} disabled={busy} onChange={(e) => setPrice(s.id, { per_person: e.target.checked }, g)} />{tx("× Personen")}</label>}
          </div>
          {specials.length > 0 && <div className="mt-2 space-y-1">{specials.map((p) => <div key={p.id} className="flex items-center gap-2 text-sm text-slate-700"><span className="flex-1">{custName(d.customers.find((c) => c.id === p.customer_id))}</span><span>{money(p.price)} {p.unit === "HUR" ? tx("je Std.") : tx("pauschal")}</span><button type="button" className="text-slate-400 hover:text-rose-600" aria-label={tx("Entfernen")} onClick={() => delPrice(p)}><X size={14} /></button></div>)}</div>}
          {addFor === s.id ? (
            <CustomerPriceForm d={d} onCancel={() => setAddFor(null)} onSave={async (cid, price) => { setAddFor(null); await setPrice(s.id, { price, unit: g ? g.unit : "HUR", per_person: g ? g.per_person : true }, d.prices.find((p) => p.service_type_id === s.id && p.customer_id === cid), cid); }} />
          ) : <button type="button" className="mt-2 text-xs text-teal-700 underline" onClick={() => setAddFor(s.id)}>{tx("+ eigener Preis für einen Kunden")}</button>}
        </div>); })}
      {d.services.length === 0 && <p className="text-sm text-slate-500">{tx("Noch keine Leistungen – in Touren unter Einstellungen anlegen.")}</p>}
    </div>
  );
}
function CustomerPriceForm({ d, onCancel, onSave }) {
  const [cid, setCid] = useState(""); const [p, setP] = useState("");
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <select className={`${inp} w-56`} value={cid} onChange={(e) => setCid(e.target.value)}><option value="">{tx("— Kunde —")}</option>{d.customers.filter((c) => c.active !== false).map((c) => <option key={c.id} value={c.id}>{custName(c)}</option>)}</select>
      <input inputMode="decimal" className={`${inp} w-28 text-right`} value={p} onChange={(e) => setP(e.target.value)} placeholder="0,00" />
      <button type="button" className={btnLight} onClick={onCancel}>{tx("Abbrechen")}</button>
      <button type="button" className={btnPrimary} disabled={!cid} onClick={() => onSave(cid, num(p))}>{tx("Speichern")}</button>
    </div>
  );
}

// ---------- Firmendaten ----------
function SettingsView({ org, sb, d, reload, setMsg }) {
  const s = d.settings || {};
  const [f, setF] = useState({ legal_name: s.legal_name || org.orgName || "", street: s.street || "", zip: s.zip || "", city: s.city || "", vat_id: s.vat_id || "", tax_number: s.tax_number || "", kleinunternehmer: !!s.kleinunternehmer, contact_name: s.contact_name || "", phone: s.phone || "", email: s.email || "", iban: s.iban || "", bic: s.bic || "", account_holder: s.account_holder || "", payment_days: s.payment_days ?? 14, inv_prefix: s.inv_prefix || "RE-", cr_prefix: s.cr_prefix || "RK-" });
  const [busy, setBusy] = useState(false);
  const up = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const ibanOk = (v) => { const x = String(v || "").replace(/\s+/g, "").toUpperCase(); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(x)) return false; const r = (x.slice(4) + x.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55)); let m = 0; for (const ch of r) m = (m * 10 + Number(ch)) % 97; return m === 1; };
  async function save() {
    if (f.iban && !ibanOk(f.iban)) return setMsg({ kind: "err", text: tx("Die IBAN ist nicht gültig – bitte prüfen.") });
    setBusy(true);
    const row = { ...f, org_id: org.orgId, iban: f.iban ? f.iban.replace(/\s+/g, "").toUpperCase() : null, payment_days: Math.max(0, Math.min(365, parseInt(f.payment_days, 10) || 0)), updated_at: new Date().toISOString() };
    Object.keys(row).forEach((k) => { if (row[k] === "") row[k] = null; });
    row.inv_prefix = f.inv_prefix || "RE-"; row.cr_prefix = f.cr_prefix || "RK-";
    const r = await sb.from("re_settings").upsert(row, { onConflict: "org_id" });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: reErr(r.error) });
    await reload(); setMsg({ kind: "ok", text: tx("Gespeichert ✓") });
  }
  const fld = (k, l, wrap = "", extra = {}) => <div className={wrap}><label className={lbl}>{l}</label><input className={inp} value={f[k]} onChange={up(k)} {...extra} /></div>;
  return (
    <div className={`${card} mt-2 max-w-3xl space-y-4`} data-re-settings>
      <p className="text-sm text-slate-600">{tx("Diese Angaben stehen auf jeder Rechnung und in der E-Rechnung (Pflichtangaben nach § 14 UStG).")}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fld("legal_name", tx("Firmenname (wie im Handelsregister)"), "sm:col-span-2", { "data-re-s-name": "" })}
        {fld("street", tx("Straße und Hausnummer"), "sm:col-span-2")}
        {fld("zip", tx("PLZ"))}{fld("city", tx("Ort"))}
        {fld("vat_id", tx("USt-IdNr. (z. B. DE123456789)"))}{fld("tax_number", tx("Steuernummer"))}
        <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={f.kleinunternehmer} onChange={up("kleinunternehmer")} />{tx("Kleinunternehmer (§ 19 UStG) – keine Umsatzsteuer auf neuen Rechnungen")}</label>
        {fld("contact_name", tx("Ansprechpartner"))}{fld("phone", tx("Telefon"))}
        {fld("email", tx("E-Mail für Rechnungen"), "sm:col-span-2", { type: "email" })}
        {fld("iban", tx("IBAN"), "", { "data-re-s-iban": "" })}{fld("bic", tx("BIC (optional)"))}
        {fld("account_holder", tx("Kontoinhaber (leer = Firmenname)"), "sm:col-span-2")}
        {fld("payment_days", tx("Zahlungsziel (Tage)"), "", { inputMode: "numeric" })}
        <div className="grid grid-cols-2 gap-3">{fld("inv_prefix", tx("Präfix Rechnung"), "", { maxLength: 12 })}{fld("cr_prefix", tx("Präfix Rechnungskorrektur"), "", { maxLength: 12 })}</div>
      </div>
      <p className="text-xs text-slate-500">{tx("Nummern laufen je Jahr lückenlos: {0}{1}-0001, {0}{1}-0002 …", f.inv_prefix || "RE-", new Date().getFullYear())}</p>
      <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={save} disabled={busy} data-re-s-save>{busy ? tx("Speichert …") : tx("Speichern")}</button></div>
    </div>
  );
}
