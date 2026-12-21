"use client";
// Spesen (20.12.2026, Skript 95): Ausgaben der Mitarbeitenden – erfasst NUR von Inhaber, Leitung, Büro
// Eigenes Produkt „spesen“. Seit 21.12.2026 (Skript 98): Mitarbeitende können Belege selbst in der App einreichen,
// wenn die Plattform die Funktion „spesen_mitarbeiter“ freischaltet UND die Leitung sie unter Einstellungen auswählt;
// eingereicht → „Freigeben“/„Ablehnen“; nur freigegebene Ausgaben zählen in Liste, Summe und Monatsabschluss.
//   Liste je Monat und Person · Erfassen mit Beleg (Foto/PDF) oder ohne · Kilometergeld = km × Satz
//   Beleg mit KI lesen, wenn die Firma „KI-Belege“ (inv_docs_ai) hat · Monatsabschluss: CSV für Excel/Lohnbüro,
//   alle Belege als PDF (Drucken), danach keine Änderung mehr (Wieder öffnen: nur Inhaber).
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import PlannerShell from "./PlannerShell";
import { tx, dmy, getLang, monthName } from "../lib/i18n";
import { useLang } from "../lib/useLang";
import { Receipt, Settings, LogOut, Plus, X, Camera, Paperclip, PencilLine, Trash2, ChevronLeft, ChevronRight, Lock, Unlock, Download, Printer, Sparkles, CalendarCheck, Layers, Inbox, Check, Ban } from "lucide-react";
import { addPrintBar } from "../lib/printBar";

const ROLE_LABEL = { owner: "Inhaber", supervisor: "Leitung", office: "Büro", planner: "Schichtplaner", employee: "Mitarbeitende" };
export const SPESEN_KINDS = [
  ["km", "Kilometergeld"], ["material", "Material"], ["food", "Verpflegung"], ["parking", "Parken"],
  ["fuel", "Tanken"], ["travel", "Fahrt / Hotel"], ["other", "Sonstiges"],
];
const KIND_LABEL = Object.fromEntries(SPESEN_KINDS);
const DEFAULT_SET = { km_rate: 0.3, receipt_from: 10, kinds: SPESEN_KINDS.map((k) => k[0]) };
const BUCKET = "spesen";

const inp = "w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white";
const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-50";
const btnPrimary = `${btn} bg-teal-600 hover:bg-teal-700 text-white`;
const btnLight = `${btn} border border-slate-300 bg-white hover:bg-slate-50 text-slate-700`;
const lbl = "block text-xs font-medium text-slate-600 mb-1";
const card = "rounded-xl border border-slate-200 bg-white p-4";

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => isoOf(new Date());
const dmyIso = (iso) => (iso ? dmy(new Date(`${iso}T12:00:00`)) : "");
const num = (v) => { const n = Number(String(v == null ? "" : v).replace(",", ".")); return Number.isFinite(n) ? n : NaN; };
const monthStart = (y, m) => `${y}-${pad(m + 1)}-01`;
const monthEnd = (y, m) => isoOf(new Date(y, m + 1, 0));

export function errText(e) {
  const m = (e && (e.message || e.details)) || String(e || "");
  if (/expense_month_closed/.test(m)) return tx("Dieser Monat ist abgeschlossen – Änderungen sind nicht mehr möglich.");
  if (/expense_reimbursed/.test(m)) return tx("Diese Ausgabe ist schon mit einem abgeschlossenen Gehalt erstattet und kann nicht mehr geändert werden.");
  if (/expense_staff_org/.test(m)) return tx("Diese Person gehört nicht zur Firma.");
  if (/row-level security|permission denied/i.test(m)) return tx("Keine Berechtigung.");
  return m || tx("Unbekannter Fehler");
}

// Foto verkleinern (lange Seite max px) → { blob, dataUrl }. Ein langer, schmaler Kassenbon (Seiten > 2 : 1)
// behält mehr Pixel in der Länge, damit die Schrift lesbar bleibt.
function shrink(file, max = 1600, q = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const long = Math.max(img.width, img.height) / Math.max(1, Math.min(img.width, img.height)) > 2;
      const s = Math.min(1, (long ? Math.round(max * 1.75) : max) / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const dataUrl = c.toDataURL("image/jpeg", q);
      c.toBlob((blob) => resolve({ blob, dataUrl }), "image/jpeg", q);
    };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

// Beleg-Dateien, die keine andere Ausgabe mehr benutzt (ein aufgeteilter Beleg hängt an mehreren Ausgaben)
async function unusedPaths(sb, orgId, paths, exceptId) {
  if (!paths || !paths.length) return [];
  const r = await sb.from("expenses").select("id, files").eq("org_id", orgId).overlaps("files", paths);
  if (r.error) return [];
  const used = new Set((r.data || []).filter((x) => x.id !== exceptId).flatMap((x) => x.files || []));
  return paths.filter((p) => !used.has(p));
}
const r2 = (n) => Math.round(Number(n) * 100) / 100;

function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`mt-6 w-full ${wide ? "max-w-3xl" : "max-w-lg"} rounded-2xl bg-white p-5 shadow-xl`} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tx("Schließen")} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
export const STATUS_LABEL = { submitted: "Eingereicht", approved: "Freigegeben", rejected: "Abgelehnt" };
const Msg = ({ msg }) => (msg ? <div className={`mt-3 rounded-lg px-3 py-2 text-sm ${msg.kind === "err" ? "bg-rose-50 text-rose-800" : msg.kind === "warn" ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>{msg.text}</div> : null);

export default function SpesenView() {
  useLang();
  const org = useContext(OrgContext);
  const sb = org.supabase;
  const now = new Date();
  const [tab, setTab] = useState("list");
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [staff, setStaff] = useState([]);
  const [set, setSet] = useState(DEFAULT_SET);
  const [closed, setClosed] = useState([]); // expense_months
  const [rows, setRows] = useState(null);
  const [who, setWho] = useState(""); // filter staff id
  const [dlg, setDlg] = useState(null); // { row } | { new: true }
  const [msg, setMsg] = useState(null);
  const ai = (org.products || []).includes("inv_docs_ai");
  const staffMode = (org.features || []).includes("spesen_mitarbeiter"); // Mitarbeitende reichen selbst ein (Skript 98)
  const [pending, setPending] = useState([]); // eingereichte Ausgaben aller Monate
  const isOwner = org.role === "owner";
  const cur = org.currency === "AED" ? "AED" : "EUR";
  const money = useCallback((v) => new Intl.NumberFormat(getLang() === "en" ? "en-GB" : "de-DE", { style: "currency", currency: cur }).format(Number(v) || 0), [cur]);
  const first = monthStart(ym.y, ym.m), last = monthEnd(ym.y, ym.m);
  const isClosed = closed.some((c) => c.month === first);
  const closedRow = closed.find((c) => c.month === first);

  const loadBase = useCallback(async () => {
    const [s, st, mo] = await Promise.all([
      sb.from("staff").select("id, name, active").eq("org_id", org.orgId).order("name"),
      sb.from("expense_settings").select("*").eq("org_id", org.orgId).maybeSingle(),
      sb.from("expense_months").select("*").eq("org_id", org.orgId),
    ]);
    if (s.error) setMsg({ kind: "err", text: errText(s.error) });
    setStaff(s.data || []);
    if (st.data) setSet({ ...DEFAULT_SET, ...st.data, kinds: Array.isArray(st.data.kinds) && st.data.kinds.length ? st.data.kinds : DEFAULT_SET.kinds });
    setClosed(mo.data || []);
  }, [sb, org.orgId]);
  const loadRows = useCallback(async () => {
    const r = await sb.from("expenses").select("*").eq("org_id", org.orgId).gte("day", first).lte("day", last).order("day");
    if (r.error) { setMsg({ kind: "err", text: errText(r.error) }); setRows([]); return; }
    // nur freigegebene zählen; Eingereichte stehen unter „Eingereicht“, Abgelehnte sieht nur die Person selbst
    setRows((r.data || []).filter((x) => !x.status || x.status === "approved"));
    if (staffMode) {
      const p = await sb.from("expenses").select("*").eq("org_id", org.orgId).eq("status", "submitted").order("day");
      setPending(p.error ? [] : p.data || []);
    }
  }, [sb, org.orgId, first, last, staffMode]);
  useEffect(() => { loadBase(); }, [loadBase]);
  useEffect(() => { setRows(null); loadRows(); }, [loadRows]);

  const nameOf = (id) => (staff.find((s) => s.id === id) || {}).name || "?";
  const shown = (rows || []).filter((r) => !who || r.staff_id === who);
  const groups = useMemo(() => {
    const g = {};
    shown.forEach((r) => { (g[r.staff_id] = g[r.staff_id] || []).push(r); });
    return Object.entries(g).map(([id, list]) => ({ id, name: nameOf(id), list, sum: list.reduce((t, r) => t + Number(r.amount || 0), 0) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [shown, staff]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = groups.reduce((t, g) => t + g.sum, 0);
  const step = (d) => setYm((p) => { const x = new Date(p.y, p.m + d, 1); return { y: x.getFullYear(), m: x.getMonth() }; });

  async function openFile(path) {
    const w = window.open("", "_blank");
    const r = await sb.storage.from(BUCKET).createSignedUrl(path, 600);
    if (r.error || !r.data) { if (w) w.close(); setMsg({ kind: "err", text: errText(r.error) }); return; }
    if (w) w.location.href = r.data.signedUrl; else window.location.href = r.data.signedUrl;
  }
  async function remove(r) {
    if (!window.confirm(tx("Diese Ausgabe löschen? ({0}, {1}, {2})", nameOf(r.staff_id), dmyIso(r.day), money(r.amount)))) return;
    const d = await sb.from("expenses").delete().eq("id", r.id);
    if (d.error) return setMsg({ kind: "err", text: errText(d.error) });
    const free = await unusedPaths(sb, org.orgId, r.files || [], r.id);
    if (free.length) await sb.storage.from(BUCKET).remove(free);
    setMsg({ kind: "ok", text: tx("Gelöscht") }); loadRows();
  }

  const item = (Icon, label, key) => (
    <button type="button" className="dg-item" aria-current={tab === key ? "page" : undefined} onClick={() => setTab(key)} data-sp-nav={key}>
      <Icon size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx(label)}</span>
    </button>
  );
  const sidebar = (
    <nav aria-label={tx("Hauptmenü")} className="dg-nav">
      <div className="dg-brand">
        <span className="dg-mark" aria-hidden="true"><Receipt size={18} strokeWidth={2} /></span>
        <span className="dg-brand-text"><span className="dg-brand-name">Dienstigo</span><span className="dg-brand-org">{org.orgName} · {tx(ROLE_LABEL[org.role] || org.role)}</span></span>
      </div>
      <div className="dg-group">
        <div className="dg-group-label" style={{ fontSize: 19, fontWeight: 750, color: "#18233A", letterSpacing: -0.2, padding: "2px 12px 10px" }}>{tx("Spesen")}</div>
        {item(Receipt, "Ausgaben", "list")}
        {staffMode && (
          <button type="button" className="dg-item" aria-current={tab === "inbox" ? "page" : undefined} onClick={() => setTab("inbox")} data-sp-nav="inbox">
            <Inbox size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Eingereicht")}</span>
            {pending.length > 0 && <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white" data-sp-pending-count>{pending.length}</span>}
          </button>
        )}
        {item(CalendarCheck, "Monatsabschluss", "close")}
        {item(Settings, "Einstellungen", "settings")}
      </div>
      <div className="dg-bottom">
        {org.switchArea && <button type="button" className="dg-item" onClick={org.switchArea}><span className="dg-item-label">{tx("Bereich wechseln")}</span></button>}
        <button type="button" className="dg-item" onClick={() => sb.auth.signOut()}><LogOut size={18} strokeWidth={1.9} aria-hidden="true" /><span className="dg-item-label">{tx("Abmelden")}</span></button>
      </div>
    </nav>
  );
  const HEAD = {
    list: ["Ausgaben", "Spesen der Mitarbeitenden: mit Beleg (Foto oder PDF) oder ohne, Kilometergeld wird berechnet."],
    close: ["Monatsabschluss", "Summen je Person, Liste für Excel und Lohnbüro, alle Belege als PDF. Danach ist der Monat gesperrt."],
    settings: ["Einstellungen", "Kilometersatz, Arten und ab welchem Betrag ein Beleg nötig ist."],
    inbox: ["Eingereicht", "Belege, die Mitarbeitende in der App eingereicht haben: prüfen, dann freigeben oder ablehnen."],
  };

  const monthBar = (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <button type="button" className={btnLight} onClick={() => step(-1)} aria-label={tx("Vormonat")}><ChevronLeft size={16} /></button>
      <div className="min-w-[150px] text-center text-base font-semibold text-slate-800" data-sp-month>{monthName(ym.m)} {ym.y}</div>
      <button type="button" className={btnLight} onClick={() => step(1)} aria-label={tx("Nächster Monat")}><ChevronRight size={16} /></button>
      {isClosed && <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-white" data-sp-closed><Lock size={12} />{tx("abgeschlossen")}</span>}
    </div>
  );

  return (
    <div className="dg-root min-h-screen bg-[#F4F6FA] p-3 sm:p-5">
      <PlannerShell sidebar={sidebar}>
        <div className="dg-pagehead mb-4">
          <h1 className="text-2xl font-bold text-slate-900">{tx(HEAD[tab][0])}</h1>
          <p className="text-sm text-slate-600">{tx(HEAD[tab][1])}</p>
        </div>
        <Msg msg={msg} />
        {tab === "list" && (
          <div className="mt-3">
            {monthBar}
            <div className="mb-3 flex flex-wrap items-end gap-2">
              <div className="w-56"><label className={lbl}>{tx("Mitarbeiter:in")}</label>
                <select className={inp} value={who} onChange={(e) => setWho(e.target.value)} data-sp-filter>
                  <option value="">{tx("Alle")}</option>
                  {staff.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active === false ? tx(" (inaktiv)") : ""}</option>)}
                </select></div>
              <div className="ml-auto flex items-center gap-3">
                <div className="text-sm text-slate-600">{tx("Summe")}: <b className="text-slate-900" data-sp-total>{money(total)}</b></div>
                {!isClosed && <button type="button" className={btnPrimary} onClick={() => { setMsg(null); setDlg({ new: true }); }} data-sp-new><Plus size={16} />{tx("Ausgabe erfassen")}</button>}
              </div>
            </div>
            {rows === null ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : groups.length === 0 ? (
              <div className={`${card} text-sm text-slate-500`}>{tx("Keine Ausgaben in diesem Monat.")}</div>
            ) : groups.map((g) => (
              <div key={g.id} className={`${card} mb-3`} data-sp-group>
                <div className="mb-2 flex items-center justify-between"><div className="font-semibold text-slate-800">{g.name}</div><div className="text-sm font-semibold text-slate-800">{money(g.sum)}</div></div>
                <div className="divide-y divide-slate-100">
                  {g.list.map((r) => {
                    const needRec = r.kind !== "km" && Number(r.amount) >= Number(set.receipt_from || 0) && !(r.files || []).length;
                    return (
                      <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm" data-sp-row>
                        <span className="w-20 text-slate-500">{dmyIso(r.day)}</span>
                        <span className="w-32 font-medium text-slate-700">{tx(KIND_LABEL[r.kind] || r.kind)}</span>
                        <span className="min-w-0 flex-1 truncate text-slate-600">{[r.kind === "km" && r.km ? tx("{0} km", String(r.km).replace(".", getLang() === "en" ? "." : ",")) : null, r.merchant, r.note, r.ai && r.ai.items && r.ai.items.length ? r.ai.items.map((x) => x.text).join(", ") : null].filter(Boolean).join(" · ")}{r.ai && r.ai.split ? <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-800">{tx("Teil eines Belegs")}</span> : null}{r.reimbursed_slip ? <span className="ml-1 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-800" data-sp-reimbursed>{tx("mit Gehalt erstattet")}</span> : null}</span>
                        {needRec && <span className="text-xs text-amber-700" title={tx("Beleg nötig ab {0}", money(set.receipt_from))}>{tx("ohne Beleg")}</span>}
                        {(r.files || []).map((f, i) => <button key={f} type="button" onClick={() => openFile(f)} className="rounded p-1 text-teal-700 hover:bg-teal-50" aria-label={tx("Beleg {0} öffnen", i + 1)} data-sp-file><Paperclip size={15} /></button>)}
                        <span className="w-24 text-right font-semibold text-slate-800">{money(r.amount)}</span>
                        {!isClosed && <>
                          <button type="button" onClick={() => { setMsg(null); setDlg({ row: r }); }} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={tx("Bearbeiten")}><PencilLine size={15} /></button>
                          <button type="button" onClick={() => remove(r)} className="rounded p-1 text-rose-600 hover:bg-rose-50" aria-label={tx("Löschen")}><Trash2 size={15} /></button>
                        </>}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === "inbox" && <InboxView sb={sb} list={pending} nameOf={nameOf} money={money} openFile={openFile} closed={closed}
          onEdit={(r) => { setMsg(null); setDlg({ row: r }); }} reload={loadRows} setMsg={setMsg} />}
        {tab === "close" && <CloseView org={org} sb={sb} monthBar={monthBar} ym={ym} rows={rows || []} pendingN={pending.filter((x) => x.day >= first && x.day <= last).length} staff={staff} nameOf={nameOf} money={money} isClosed={isClosed} closedRow={closedRow} isOwner={isOwner} reload={() => { loadBase(); loadRows(); }} setMsg={setMsg} />}
        {tab === "settings" && <SettingsView org={org} sb={sb} set={set} cur={cur} staff={staff} staffMode={staffMode} onSaved={(v) => { setSet(v); setMsg({ kind: "ok", text: tx("Gespeichert ✓") }); }} setMsg={setMsg} />}
      </PlannerShell>
      {dlg && <ExpenseDialog org={org} sb={sb} ai={ai} staff={staff} set={set} money={money} row={dlg.row || null} defStaff={who} ym={ym}
        onClose={() => setDlg(null)} onSaved={(t) => { setDlg(null); setMsg({ kind: "ok", text: t }); loadRows(); }} />}
    </div>
  );
}

// ---------- erfassen / bearbeiten ----------
// self = { staffId } → Mitarbeiter-App: Person fest, Belege unter <org>/m/<staffId>/, wird „eingereicht“
function ExpenseDialog({ org, sb, ai, staff, set, money, row, defStaff, ym, onClose, onSaved, self }) {
  const pathFor = (id, i, a) => (self ? `${org.orgId}/m/${self.staffId}/${Date.now()}-${i}` : `${org.orgId}/${id}/${Date.now()}-${i}`) + `.${a.type === "application/pdf" ? "pdf" : "jpg"}`;
  const inMonth = (iso) => iso && iso.slice(0, 7) === `${ym.y}-${pad(ym.m + 1)}`;
  const t = todayIso();
  const [f, setF] = useState(() => (row ? {
    staff_id: row.staff_id, day: row.day, kind: row.kind, amount: String(row.amount ?? ""), km: row.km != null ? String(row.km) : "", merchant: row.merchant || "", note: row.note || "",
  } : { staff_id: self ? self.staffId : defStaff || "", day: self || inMonth(t) ? t : monthStart(ym.y, ym.m), kind: "", amount: "", km: "", merchant: "", note: "" }));
  const [files, setFiles] = useState(row ? row.files || [] : []); // stored paths
  const [adds, setAdds] = useState([]); // [{ blob, name, type, preview }]
  const [gone, setGone] = useState([]); // stored paths to remove
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [msg, setMsg] = useState(null);
  const camRef = useRef(null), fileRef = useRef(null), pageCamRef = useRef(null), pageFileRef = useRef(null);
  const [multi, setMulti] = useState(null); // mehrere Seiten EINES Belegs: [{ blob, preview }]
  const [items, setItems] = useState(null); // Positionen vom Beleg (KI): [{ text, amount, kind }] – je Art eine Ausgabe
  const groups = useMemo(() => {
    if (!items || !items.length) return [];
    const g = {};
    items.forEach((x) => { g[x.kind] = r2((g[x.kind] || 0) + (Number.isFinite(num(x.amount)) ? num(x.amount) : 0)); });
    return Object.entries(g).map(([kind, amount]) => ({ kind, amount })).sort((a, b) => b.amount - a.amount);
  }, [items]);
  const itemsSum = r2(groups.reduce((t, g) => t + g.amount, 0));
  const split = groups.length > 1;
  const kinds = SPESEN_KINDS.filter(([k]) => (set.kinds || []).includes(k) || k === f.kind);
  const isKm = f.kind === "km";
  const kmAmount = isKm && !Number.isNaN(num(f.km)) ? Math.round(num(f.km) * Number(set.km_rate || 0) * 100) / 100 : null;
  const up = (patch) => setF((p) => ({ ...p, ...patch }));

  async function addFile(file, read) {
    if (!file) return;
    setMsg(null);
    if (file.type === "application/pdf") { setAdds((a) => [...a, { blob: file, name: file.name, type: "application/pdf", preview: null }]); return; }
    let s;
    try { s = await shrink(file); } catch (e) { setMsg({ kind: "err", text: tx("Das Bild konnte nicht geöffnet werden.") }); return; }
    setAdds((a) => [...a, { blob: s.blob, name: "beleg.jpg", type: "image/jpeg", preview: s.dataUrl }]);
    if (read && ai) readAi([s.dataUrl]);
  }
  // mehrere Seiten: Vorder-/Rückseite, Formular über mehrere Blätter, langer Kassenbon in Teilen
  async function addPage(file) {
    if (!file) return;
    if (file.type === "application/pdf") { setAdds((a) => [...a, { blob: file, name: file.name, type: "application/pdf", preview: null }]); return; }
    let s;
    try { s = await shrink(file, 1500, 0.72); } catch (e) { setMsg({ kind: "err", text: tx("Das Bild konnte nicht geöffnet werden.") }); return; }
    setMulti((m) => [...(m || []), { blob: s.blob, preview: s.dataUrl }]);
  }
  function pagesDone() {
    const pages = multi || [];
    setMulti(null);
    if (!pages.length) return;
    setAdds((a) => [...a, ...pages.map((p, i) => ({ blob: p.blob, name: tx("Seite {0}", i + 1), type: "image/jpeg", preview: p.preview }))]);
    if (ai) readAi(pages.slice(0, 8).map((p) => p.preview));
  }
  async function readAi(images) {
    setReading(true);
    try {
      const { data } = await sb.auth.getSession();
      const res = await fetch("/api/spesen/beleg", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${data.session ? data.session.access_token : ""}` }, body: JSON.stringify({ orgId: org.orgId, images }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || String(res.status));
      const its = Array.isArray(j.items) ? j.items.filter((x) => x && x.text).map((x) => ({ ...x, amount: Number(x.amount).toFixed(2).replace(".", getLang() === "en" ? "." : ","), kind: (set.kinds || []).includes(x.kind) && x.kind !== "km" ? x.kind : "other" })) : [];
      if (!row && its.length) setItems(its);
      const one = its.length && new Set(its.map((x) => x.kind)).size === 1 ? its[0].kind : null;
      setF((p) => ({
        ...p,
        ...(one && !p.kind ? { kind: one } : {}),
        amount: p.amount || (j.amount != null ? Number(j.amount).toFixed(2).replace(".", getLang() === "en" ? "." : ",") : ""),
        day: j.date && !row ? j.date : p.day,
        merchant: p.merchant || j.merchant || "",
        kind: p.kind || ((set.kinds || []).includes(j.kind) ? j.kind : "other"),
      }));
      const other = j.currency && j.currency !== (org.currency === "AED" ? "AED" : "EUR");
      setMsg({ kind: j.sure && !other ? "ok" : "warn", text: other ? tx("Gelesen – der Beleg ist in {0}. Bitte den Betrag umrechnen.", j.currency) : j.sure ? tx("Vom Beleg gelesen – bitte kurz prüfen.") : tx("Unsicher gelesen – bitte genau prüfen.") });
    } catch (e) {
      setMsg({ kind: "warn", text: String(e.message || e) });
    } finally { setReading(false); }
  }

  async function save() {
    setMsg(null);
    if (!f.staff_id) return setMsg({ kind: "err", text: tx("Bitte eine Person wählen.") });
    if (!f.day) return setMsg({ kind: "err", text: tx("Bitte das Datum eintragen.") });
    const kindUse = f.kind || (groups.length === 1 ? groups[0].kind : "");
    const itemsN = (items || []).map((x) => ({ text: x.text, kind: x.kind, amount: r2(num(x.amount) || 0) }));
    if (!kindUse && !split) return setMsg({ kind: "err", text: tx("Bitte die Art wählen.") });
    const amount = isKm ? kmAmount : num(f.amount);
    if (isKm && (Number.isNaN(num(f.km)) || num(f.km) <= 0)) return setMsg({ kind: "err", text: tx("Bitte die Kilometer eintragen.") });
    if (amount === null || Number.isNaN(amount) || amount < 0) return setMsg({ kind: "err", text: tx("Bitte einen gültigen Betrag eintragen.") });
    const nFiles = files.filter((p) => !gone.includes(p)).length + adds.length;
    if (!isKm && amount >= Number(set.receipt_from || 0) && Number(set.receipt_from || 0) > 0 && !nFiles
      && !window.confirm(tx("Ab {0} ist ein Beleg vorgesehen. Trotzdem ohne Beleg speichern?", money(set.receipt_from)))) return;
    // Beleg mit Positionen verschiedener Arten → je Art eine Ausgabe, alle am selben Beleg; Rest-Unterschied zur größten Art
    if (split && !row && !isKm) {
      if (groups.some((g) => g.amount < 0)) return setMsg({ kind: "err", text: tx("Eine Art hat einen negativen Betrag – bitte die Positionen prüfen.") });
      const parts = groups.map((g) => ({ ...g })); const diff = r2(amount - itemsSum);
      if (Math.abs(diff) >= 0.01) parts[0].amount = r2(parts[0].amount + diff);
      if (parts[0].amount < 0) return setMsg({ kind: "err", text: tx("Die Positionen passen nicht zum Gesamtbetrag – bitte prüfen.") });
      setBusy(true);
      const base = { org_id: org.orgId, staff_id: f.staff_id, day: f.day, km: null, merchant: f.merchant || null, note: f.note || null, ...(self ? { status: "submitted" } : {}) };
      const first = await sb.from("expenses").insert({ ...base, kind: parts[0].kind, amount: parts[0].amount, ai: { items: itemsN.filter((x) => x.kind === parts[0].kind), total: amount } }).select().single();
      if (first.error) { setBusy(false); return setMsg({ kind: "err", text: errText(first.error) }); }
      const fid = first.data.id; const paths = [];
      for (let i = 0; i < adds.length; i++) {
        const a = adds[i];
        const path = pathFor(fid, i, a);
        const u = await sb.storage.from(BUCKET).upload(path, a.blob, { contentType: a.type, upsert: false });
        if (u.error) { setBusy(false); return setMsg({ kind: "err", text: tx("Gespeichert, aber der Beleg konnte nicht hochgeladen werden: {0}", errText(u.error)) }); }
        paths.push(path);
      }
      const u1 = await sb.from("expenses").update({ files: paths, ai: { items: itemsN.filter((x) => x.kind === parts[0].kind), total: amount, split: fid } }).eq("id", fid);
      if (u1.error) { setBusy(false); return setMsg({ kind: "err", text: errText(u1.error) }); }
      for (const g of parts.slice(1)) {
        const r = await sb.from("expenses").insert({ ...base, kind: g.kind, amount: g.amount, files: paths, ai: { items: itemsN.filter((x) => x.kind === g.kind), total: amount, split: fid } });
        if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); }
      }
      setBusy(false);
      return onSaved(self ? tx("Eingereicht ✓ ({0} Ausgaben)", parts.length) : tx("Beleg in {0} Ausgaben aufgeteilt ✓", parts.length));
    }
    setBusy(true);
    const rec = { staff_id: f.staff_id, day: f.day, kind: kindUse, amount, km: isKm ? num(f.km) : null, merchant: f.merchant || null, note: f.note || null, ...(self ? { status: "submitted" } : {}), ...(items && items.length && !row ? { ai: { items: itemsN, total: amount } } : {}) };
    let id = row && row.id;
    const r = row ? await sb.from("expenses").update(rec).eq("id", row.id).select().single() : await sb.from("expenses").insert({ ...rec, org_id: org.orgId }).select().single();
    if (r.error) { setBusy(false); return setMsg({ kind: "err", text: errText(r.error) }); }
    id = r.data.id;
    const paths = files.filter((p) => !gone.includes(p));
    for (let i = 0; i < adds.length; i++) {
      const a = adds[i];
      const path = pathFor(id, i, a);
      const u = await sb.storage.from(BUCKET).upload(path, a.blob, { contentType: a.type, upsert: false });
      if (u.error) { setBusy(false); return setMsg({ kind: "err", text: tx("Gespeichert, aber der Beleg konnte nicht hochgeladen werden: {0}", errText(u.error)) }); }
      paths.push(path);
    }
    if (adds.length || gone.length) {
      const u2 = await sb.from("expenses").update({ files: paths }).eq("id", id);
      if (u2.error) { setBusy(false); return setMsg({ kind: "err", text: errText(u2.error) }); }
      if (gone.length) { const free = await unusedPaths(sb, org.orgId, gone, id); if (free.length) await sb.storage.from(BUCKET).remove(free); }
    }
    setBusy(false);
    onSaved(self ? tx("Eingereicht ✓ – die Leitung prüft den Beleg.") : row ? tx("Gespeichert ✓") : tx("Ausgabe erfasst ✓"));
  }

  return (
    <Modal title={self ? (row ? tx("Ausgabe ändern") : tx("Beleg einreichen")) : row ? tx("Ausgabe bearbeiten") : tx("Ausgabe erfassen")} onClose={onClose}>
      <div className="space-y-3" data-sp-dialog>
        {!isKm && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btnPrimary} onClick={() => camRef.current && camRef.current.click()} data-sp-photo><Camera size={16} />{tx("Beleg fotografieren")}</button>
              <button type="button" className={btnLight} onClick={() => fileRef.current && fileRef.current.click()}><Paperclip size={16} />{tx("Datei wählen")}</button>
              <button type="button" className={btnLight} onClick={() => { setMulti([]); setTimeout(() => pageCamRef.current && pageCamRef.current.click(), 0); }} data-sp-multi><Layers size={16} />{tx("Mehrere Seiten")}</button>
              {ai && <span className="inline-flex items-center gap-1 text-xs text-teal-700"><Sparkles size={13} />{reading ? tx("Wird gelesen …") : tx("Betrag, Datum und Händler werden vom Beleg gelesen")}</span>}
            </div>
            <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addFile(e.target.files && e.target.files[0], true); e.target.value = ""; }} />
            <input ref={pageCamRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addPage(e.target.files && e.target.files[0]); e.target.value = ""; }} />
            <input ref={pageFileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { [...(e.target.files || [])].forEach((fl) => addPage(fl)); e.target.value = ""; }} data-sp-page-input />
            {multi && (
              <div className="mt-2 rounded-lg border border-teal-200 bg-white p-2.5" data-sp-pages>
                <div className="text-xs font-medium text-slate-700">{tx("Ein Beleg mit mehreren Seiten (Vorder- und Rückseite, mehrere Blätter, langer Kassenbon in Teilen)")}</div>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  {multi.map((p, i) => (
                    <span key={i} className="relative inline-flex flex-col items-center gap-0.5 text-[10px] text-slate-500">
                      <img src={p.preview} alt="" className="h-16 w-12 rounded border border-slate-200 object-cover" />{tx("Seite {0}", i + 1)}
                      <button type="button" onClick={() => setMulti((m) => m.filter((_, k) => k !== i))} aria-label={tx("Entfernen")} className="absolute -right-1.5 -top-1.5 rounded-full bg-white text-slate-400 shadow hover:text-rose-600"><X size={12} /></button>
                    </span>
                  ))}
                  {multi.length < 8 && <button type="button" className={btnLight} onClick={() => pageCamRef.current && pageCamRef.current.click()} data-sp-page-add><Camera size={15} />{multi.length ? tx("Weitere Seite") : tx("Seite 1 fotografieren")}</button>}
                  {multi.length < 8 && <button type="button" className={btnLight} onClick={() => pageFileRef.current && pageFileRef.current.click()}><Paperclip size={15} />{tx("Aus Datei")}</button>}
                </div>
                <div className="mt-2 flex justify-end gap-2">
                  <button type="button" className={btnLight} onClick={() => setMulti(null)}>{tx("Abbrechen")}</button>
                  <button type="button" className={btnPrimary} onClick={pagesDone} disabled={!multi.length} data-sp-pages-done>{ai ? tx("Fertig – lesen ({0} Seiten)", multi.length) : tx("Fertig ({0} Seiten)", multi.length)}</button>
                </div>
              </div>
            )}
            <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const fl = e.target.files && e.target.files[0]; addFile(fl, !!fl && fl.type !== "application/pdf"); e.target.value = ""; }} data-sp-file-input />
            {(files.length > 0 || adds.length > 0) && (
              <div className="mt-2 flex flex-wrap gap-2">
                {files.filter((p) => !gone.includes(p)).map((p) => (
                  <span key={p} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600"><Paperclip size={12} />{tx("Beleg")}
                    <button type="button" onClick={() => setGone((g) => [...g, p])} aria-label={tx("Entfernen")} className="text-slate-400 hover:text-rose-600"><X size={12} /></button></span>
                ))}
                {adds.map((a, i) => (
                  <span key={i} className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-white px-1 py-1 text-xs text-slate-600">
                    {a.preview ? <img src={a.preview} alt="" className="h-10 w-8 rounded object-cover" /> : <Paperclip size={12} />}{a.preview ? "" : a.name}
                    <button type="button" onClick={() => setAdds((x) => x.filter((_, k) => k !== i))} aria-label={tx("Entfernen")} className="text-slate-400 hover:text-rose-600"><X size={12} /></button></span>
                ))}
              </div>
            )}
          </div>
        )}
        {items && items.length > 0 && !isKm && (
          <div className="rounded-xl border border-slate-200 p-3" data-sp-items>
            <div className="mb-1.5 flex items-center justify-between"><span className="text-xs font-semibold text-slate-700">{tx("Positionen vom Beleg")}</span>
              <button type="button" className="text-xs text-slate-500 underline" onClick={() => setItems(null)}>{tx("nicht verwenden")}</button></div>
            <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
              {items.map((x, i) => (
                <div key={i} className="flex items-center gap-2 py-1 text-sm" data-sp-item>
                  <span className="min-w-0 flex-1 truncate text-slate-700" title={x.text}>{x.text}</span>
                  <select className="rounded border border-slate-300 px-1 py-0.5 text-xs" value={x.kind} onChange={(e) => setItems((a) => a.map((y, k) => (k === i ? { ...y, kind: e.target.value } : y)))} data-sp-item-kind>
                    {SPESEN_KINDS.filter(([k]) => k !== "km" && ((set.kinds || []).includes(k) || k === x.kind)).map(([k, l]) => <option key={k} value={k}>{tx(l)}</option>)}
                  </select>
                  <input inputMode="decimal" className="w-20 rounded border border-slate-300 px-1.5 py-0.5 text-right text-xs" value={x.amount}
                    onChange={(e) => setItems((a) => a.map((y, k) => (k === i ? { ...y, amount: e.target.value } : y)))} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2 text-xs">
              {groups.map((g) => <span key={g.kind} className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{tx(KIND_LABEL[g.kind] || g.kind)} {money(g.amount)}</span>)}
              <span className="ml-auto text-slate-600">{tx("Summe Positionen")} <b>{money(itemsSum)}</b></span>
            </div>
            {!Number.isNaN(num(f.amount)) && Math.abs(r2(num(f.amount) - itemsSum)) >= 0.01 && <div className="mt-1 text-xs text-amber-700">{tx("Unterschied zum Gesamtbetrag: {0} – wird bei „{1}“ verbucht.", money(r2(num(f.amount) - itemsSum)), tx(KIND_LABEL[groups[0] && groups[0].kind] || ""))}</div>}
            {split && <div className="mt-1 text-xs font-medium text-sky-800" data-sp-split>{tx("Wird in {0} Ausgaben aufgeteilt – alle mit diesem Beleg.", groups.length)}</div>}
          </div>
        )}
        {row && row.status === "rejected" && row.reject_reason && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{tx("Abgelehnt: {0}", row.reject_reason)}</div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {!self && <div><label className={lbl}>{tx("Mitarbeiter:in")}</label>
            <select className={inp} value={f.staff_id} onChange={(e) => up({ staff_id: e.target.value })} data-sp-staff>
              <option value="">{tx("— wählen —")}</option>
              {staff.filter((s) => s.active !== false || s.id === f.staff_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></div>}
          <div><label className={lbl}>{tx("Datum")}</label><input type="date" className={inp} value={f.day} onChange={(e) => up({ day: e.target.value })} data-sp-day /></div>
        </div>
        {!split && <div><label className={lbl}>{tx("Art")}</label>
          <div className="flex flex-wrap gap-1.5">
            {kinds.map(([k, l]) => (
              <button key={k} type="button" onClick={() => up({ kind: k })} data-sp-kind={k}
                className={`rounded-full border px-3 py-1 text-sm ${f.kind === k ? "border-teal-600 bg-teal-50 font-medium text-teal-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{tx(l)}</button>
            ))}
          </div></div>}
        {isKm ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><label className={lbl}>{tx("Kilometer")}</label><input inputMode="decimal" className={inp} value={f.km} onChange={(e) => up({ km: e.target.value })} placeholder="42" data-sp-km /></div>
            <div><label className={lbl}>{tx("Betrag ({0} je km)", money(set.km_rate))}</label><div className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-sm font-semibold text-slate-800" data-sp-km-amount>{kmAmount === null ? "—" : money(kmAmount)}</div></div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><label className={lbl}>{split ? tx("Gesamtbetrag des Belegs") : tx("Betrag")}</label><input inputMode="decimal" className={inp} value={f.amount} onChange={(e) => up({ amount: e.target.value })} placeholder="0,00" data-sp-amount /></div>
            <div><label className={lbl}>{tx("Händler / Geschäft")}</label><input className={inp} value={f.merchant} onChange={(e) => up({ merchant: e.target.value })} maxLength={160} data-sp-merchant /></div>
          </div>
        )}
        <div><label className={lbl}>{isKm ? tx("Strecke / Anlass") : tx("Bemerkung (optional)")}</label><input className={inp} value={f.note} onChange={(e) => up({ note: e.target.value })} maxLength={500} placeholder={isKm ? tx("z. B. Büro → Kunde Müller und zurück") : ""} data-sp-note /></div>
        <Msg msg={msg} />
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btnLight} onClick={onClose}>{tx("Abbrechen")}</button>
          <button type="button" className={btnPrimary} onClick={save} disabled={busy || reading || !!multi} data-sp-save>{busy ? tx("Speichert …") : self ? tx("Einreichen") : tx("Speichern")}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Monatsabschluss ----------
function CloseView({ org, sb, monthBar, ym, rows, pendingN = 0, staff, nameOf, money, isClosed, closedRow, isOwner, reload, setMsg }) {
  const [busy, setBusy] = useState(false);
  const per = useMemo(() => {
    const g = {};
    rows.forEach((r) => { const x = g[r.staff_id] || (g[r.staff_id] = { id: r.staff_id, n: 0, sum: 0, km: 0, files: 0 }); x.n++; x.sum += Number(r.amount || 0); x.km += Number(r.km || 0); x.files += (r.files || []).length; });
    return Object.values(g).sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)));
  }, [rows, staff]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = per.reduce((t, x) => t + x.sum, 0);
  const label = `${monthName(ym.m)} ${ym.y}`;
  const de = getLang() !== "en";
  const dec = (v) => (de ? (Math.round(Number(v) * 100) / 100).toFixed(2).replace(".", ",") : (Math.round(Number(v) * 100) / 100).toFixed(2));

  function csv() {
    const sep = de ? ";" : ",";
    const q = (v) => { const s = String(v == null ? "" : v); return /[";,\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = [tx("Mitarbeiter:in"), tx("Datum"), tx("Art"), tx("Händler / Geschäft"), tx("Bemerkung"), tx("Kilometer"), tx("Betrag"), tx("Währung"), tx("Beleg")];
    const lines = [head.map(q).join(sep)];
    [...rows].sort((a, b) => nameOf(a.staff_id).localeCompare(nameOf(b.staff_id)) || a.day.localeCompare(b.day)).forEach((r) => {
      lines.push([nameOf(r.staff_id), dmyIso(r.day), tx(KIND_LABEL[r.kind] || r.kind), r.merchant || "", r.note || "", r.km != null ? dec(r.km).replace(/[,.]0+$/, "") : "", dec(r.amount), org.currency === "AED" ? "AED" : "EUR", (r.files || []).length ? tx("ja") : tx("nein")].map(q).join(sep));
    });
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `Spesen-${ym.y}-${pad(ym.m + 1)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function pdf() {
    const w = window.open("", "_blank");
    if (!w) return setMsg({ kind: "err", text: tx("Bitte Pop-ups für diese Seite erlauben.") });
    w.document.write(`<p style="font-family:system-ui;padding:20px">${tx("Belege werden geladen …")}</p>`);
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const list = [...rows].sort((a, b) => nameOf(a.staff_id).localeCompare(nameOf(b.staff_id)) || a.day.localeCompare(b.day));
    const urls = {};
    for (const r of list) for (const p of r.files || []) { const s = await sb.storage.from(BUCKET).createSignedUrl(p, 1800); if (!s.error && s.data) urls[p] = s.data.signedUrl; }
    const rowsHtml = list.map((r) => `<tr><td>${esc(nameOf(r.staff_id))}</td><td>${esc(dmyIso(r.day))}</td><td>${esc(tx(KIND_LABEL[r.kind] || r.kind))}</td><td>${esc([r.merchant, r.note].filter(Boolean).join(" · "))}</td><td style="text-align:right">${esc(money(r.amount))}</td></tr>`).join("");
    const recHtml = list.flatMap((r) => (r.files || []).map((p) => {
      const cap = `${esc(nameOf(r.staff_id))} · ${esc(dmyIso(r.day))} · ${esc(tx(KIND_LABEL[r.kind] || r.kind))} · ${esc(money(r.amount))}`;
      const u = urls[p];
      if (!u) return `<div class="rec"><div class="cap">${cap}</div><p>${esc(tx("Beleg nicht verfügbar"))}</p></div>`;
      return /\.pdf$/i.test(p) ? `<div class="rec"><div class="cap">${cap}</div><p><a href="${esc(u)}">${esc(tx("PDF-Beleg öffnen"))}</a></p></div>` : `<div class="rec"><div class="cap">${cap}</div><img src="${esc(u)}" alt=""></div>`;
    })).join("");
    w.document.open();
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(tx("Spesen"))} ${esc(label)}</title><style>
      body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#1B2433;margin:24px}h1{font-size:20px;margin:0 0 4px}.sub{color:#6B7588;font-size:12px;margin-bottom:14px}
      table{border-collapse:collapse;width:100%;font-size:12px}td,th{border-bottom:1px solid #E2E8F0;padding:5px 6px;text-align:left}th{background:#F1F5F9}
      .tot{font-weight:700}.rec{page-break-before:always;break-before:page}.cap{font-size:12px;font-weight:600;margin-bottom:8px}.rec img{max-width:100%;max-height:92vh}
      @media print{.noprint{display:none}}</style></head><body>
      <button class="noprint" onclick="print()" style="float:right;padding:6px 12px">${esc(tx("Drucken / als PDF speichern"))}</button>
      <h1>${esc(tx("Spesen"))} ${esc(label)}</h1><div class="sub">${esc(org.orgName || "")} · ${esc(tx("{0} Ausgaben", list.length))} · ${esc(money(total))}</div>
      <table><thead><tr><th>${esc(tx("Mitarbeiter:in"))}</th><th>${esc(tx("Datum"))}</th><th>${esc(tx("Art"))}</th><th>${esc(tx("Händler / Bemerkung"))}</th><th style="text-align:right">${esc(tx("Betrag"))}</th></tr></thead>
      <tbody>${rowsHtml}<tr class="tot"><td colspan="4">${esc(tx("Summe"))}</td><td style="text-align:right">${esc(money(total))}</td></tr></tbody></table>
      ${recHtml}</body></html>`);
    w.document.close(); addPrintBar(w);
  }
  async function close() {
    if (pendingN && !window.confirm(tx("{0} eingereichte Belege dieses Monats sind noch nicht geprüft. Nach dem Abschluss können sie nicht mehr freigegeben werden. Trotzdem abschließen?", pendingN))) return;
    if (!window.confirm(tx("Monat {0} abschließen? Danach können die Ausgaben dieses Monats nicht mehr geändert werden.", label))) return;
    setBusy(true);
    const r = await sb.from("expense_months").insert({ org_id: org.orgId, month: monthStart(ym.y, ym.m) });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    setMsg({ kind: "ok", text: tx("Monat {0} abgeschlossen ✓", label) }); reload();
  }
  async function reopen() {
    if (!window.confirm(tx("Monat {0} wieder öffnen? Danach kann wieder geändert werden.", label))) return;
    setBusy(true);
    const r = await sb.from("expense_months").delete().eq("org_id", org.orgId).eq("month", monthStart(ym.y, ym.m));
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    setMsg({ kind: "ok", text: tx("Monat {0} ist wieder offen.", label) }); reload();
  }

  return (
    <div className="mt-3">
      {monthBar}
      <div className={card}>
        {per.length === 0 ? <p className="text-sm text-slate-500">{tx("Keine Ausgaben in diesem Monat.")}</p> : (
          <table className="w-full text-sm" data-sp-summary>
            <thead><tr className="text-left text-xs text-slate-500"><th className="py-1.5">{tx("Mitarbeiter:in")}</th><th>{tx("Ausgaben")}</th><th>{tx("Kilometer")}</th><th>{tx("Belege")}</th><th className="text-right">{tx("Summe")}</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {per.map((x) => <tr key={x.id}><td className="py-1.5 font-medium text-slate-800">{nameOf(x.id)}</td><td>{x.n}</td><td>{x.km ? String(Math.round(x.km * 10) / 10).replace(".", de ? "," : ".") : "—"}</td><td>{x.files}</td><td className="text-right font-semibold">{money(x.sum)}</td></tr>)}
              <tr><td className="py-1.5 font-semibold" colSpan={4}>{tx("Summe")}</td><td className="text-right font-bold" data-sp-close-total>{money(total)}</td></tr>
            </tbody>
          </table>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={btnLight} onClick={csv} disabled={!rows.length} data-sp-csv><Download size={16} />{tx("Liste für Excel (CSV)")}</button>
          <button type="button" className={btnLight} onClick={pdf} disabled={!rows.length} data-sp-pdf><Printer size={16} />{tx("Alle Belege als PDF")}</button>
          {!isClosed ? <button type="button" className={`${btnPrimary} ml-auto`} onClick={close} disabled={busy} data-sp-lock><Lock size={16} />{tx("Monat abschließen")}</button>
            : isOwner ? <button type="button" className={`${btnLight} ml-auto`} onClick={reopen} disabled={busy} data-sp-unlock><Unlock size={16} />{tx("Wieder öffnen")}</button> : null}
        </div>
        {pendingN > 0 && !isClosed && <p className="mt-2 text-xs text-amber-700" data-sp-close-pending>{tx("{0} eingereichte Belege dieses Monats warten noch auf Prüfung (unter „Eingereicht“).", pendingN)}</p>}
        {isClosed && closedRow && <p className="mt-2 text-xs text-slate-500">{tx("Abgeschlossen am {0} von {1}.", dmy(new Date(closedRow.closed_at)), closedRow.closed_by_name || "—")}{!isOwner ? tx(" Wieder öffnen kann nur der Inhaber.") : ""}</p>}
      </div>
    </div>
  );
}

// ---------- Einstellungen ----------
function SettingsView({ org, sb, set, cur, onSaved, setMsg, staff = [], staffMode }) {
  const de = getLang() !== "en";
  const fmt = (v) => String(v ?? "").replace(".", de ? "," : ".");
  const init = () => ({ km_rate: fmt(set.km_rate), receipt_from: fmt(set.receipt_from), kinds: set.kinds || DEFAULT_SET.kinds, submitters: Array.isArray(set.submitters) ? set.submitters : [] });
  const [f, setF] = useState(init);
  useEffect(() => { setF(init()); }, [set]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  async function save() {
    const km = num(f.km_rate), rf = num(f.receipt_from);
    if (Number.isNaN(km) || km < 0 || km > 10) return setMsg({ kind: "err", text: tx("Bitte einen gültigen Kilometersatz eintragen.") });
    if (Number.isNaN(rf) || rf < 0) return setMsg({ kind: "err", text: tx("Bitte einen gültigen Betrag eintragen.") });
    if (!f.kinds.length) return setMsg({ kind: "err", text: tx("Bitte mindestens eine Art wählen.") });
    setBusy(true);
    const row = { org_id: org.orgId, km_rate: km, receipt_from: rf, kinds: f.kinds, updated_at: new Date().toISOString(), ...(staffMode ? { submitters: f.submitters } : {}) };
    const r = await sb.from("expense_settings").upsert(row, { onConflict: "org_id" });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: errText(r.error) });
    onSaved({ ...set, ...row });
  }
  return (
    <div className={`${card} mt-3 max-w-xl space-y-4`} data-sp-settings>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div><label className={lbl}>{tx("Kilometersatz ({0} je km)", cur)}</label><input inputMode="decimal" className={inp} value={f.km_rate} onChange={(e) => setF({ ...f, km_rate: e.target.value })} data-sp-set-km /></div>
        <div><label className={lbl}>{tx("Beleg nötig ab ({0})", cur)}</label><input inputMode="decimal" className={inp} value={f.receipt_from} onChange={(e) => setF({ ...f, receipt_from: e.target.value })} data-sp-set-rf /></div>
      </div>
      <p className="-mt-2 text-xs text-slate-500">{tx("In Deutschland sind 0,30 € je km steuerfrei üblich. 0 = Beleg nie nötig.")}</p>
      <div><label className={lbl}>{tx("Arten")}</label>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {SPESEN_KINDS.map(([k, l]) => (
            <label key={k} className="inline-flex items-center gap-1.5 text-sm text-slate-700">
              <input type="checkbox" checked={f.kinds.includes(k)} onChange={(e) => setF({ ...f, kinds: e.target.checked ? [...f.kinds, k] : f.kinds.filter((x) => x !== k) })} />{tx(l)}
            </label>
          ))}
        </div></div>
      {staffMode && (
        <div data-sp-submitters><label className={lbl}>{tx("Wer darf Belege selbst in der App einreichen?")}</label>
          <p className="mb-1.5 text-xs text-slate-500">{tx("Die ausgewählten Personen sehen in der Mitarbeiter-App „Ausgaben“. Ihre Belege kommen unter „Eingereicht“ und zählen erst nach „Freigeben“.")}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {staff.filter((p) => p.active !== false).map((p) => (
              <label key={p.id} className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                <input type="checkbox" checked={f.submitters.includes(p.id)} onChange={(e) => setF({ ...f, submitters: e.target.checked ? [...f.submitters, p.id] : f.submitters.filter((x) => x !== p.id) })} data-sp-submitter={p.name} />{p.name}
              </label>
            ))}
          </div>
          <div className="mt-1.5 flex gap-3 text-xs">
            <button type="button" className="text-teal-700 underline" onClick={() => setF({ ...f, submitters: staff.filter((p) => p.active !== false).map((p) => p.id) })}>{tx("Alle")}</button>
            <button type="button" className="text-slate-500 underline" onClick={() => setF({ ...f, submitters: [] })}>{tx("Keine")}</button>
          </div>
        </div>
      )}
      <div className="flex justify-end"><button type="button" className={btnPrimary} onClick={save} disabled={busy} data-sp-set-save>{busy ? tx("Speichert …") : tx("Speichern")}</button></div>
    </div>
  );
}

// ---------- Eingereicht (von Mitarbeitenden, Skript 98) ----------
function InboxView({ sb, list, nameOf, money, openFile, closed, onEdit, reload, setMsg }) {
  const [busy, setBusy] = useState(null);
  const isClosedDay = (d) => closed.some((c) => c.month === `${d.slice(0, 7)}-01`);
  async function decide(r, status) {
    let reason = null;
    if (status === "rejected") {
      reason = window.prompt(tx("Warum wird der Beleg abgelehnt? (sieht {0} in der App)", nameOf(r.staff_id)), "");
      if (reason === null) return;
      if (!reason.trim()) return setMsg({ kind: "err", text: tx("Bitte einen Grund angeben.") });
    }
    setBusy(r.id);
    const u = await sb.from("expenses").update({ status, reject_reason: reason }).eq("id", r.id);
    setBusy(null);
    if (u.error) return setMsg({ kind: "err", text: errText(u.error) });
    setMsg({ kind: "ok", text: status === "approved" ? tx("Freigegeben ✓") : tx("Abgelehnt – {0} sieht den Grund in der App.", nameOf(r.staff_id)) });
    reload();
  }
  if (!list.length) return <div className={`${card} mt-3 text-sm text-slate-500`} data-sp-inbox-empty>{tx("Nichts zu prüfen – keine eingereichten Belege.")}</div>;
  return (
    <div className={`${card} mt-3 divide-y divide-slate-100`} data-sp-inbox>
      {list.map((r) => {
        const locked = isClosedDay(r.day);
        return (
          <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm" data-sp-inbox-row={nameOf(r.staff_id)}>
            <span className="w-32 font-medium text-slate-800">{nameOf(r.staff_id)}</span>
            <span className="w-20 text-slate-500">{dmyIso(r.day)}</span>
            <span className="w-28 text-slate-700">{tx(KIND_LABEL[r.kind] || r.kind)}</span>
            <span className="min-w-0 flex-1 truncate text-slate-600">{[r.kind === "km" && r.km ? tx("{0} km", String(r.km).replace(".", getLang() === "en" ? "." : ",")) : null, r.merchant, r.note].filter(Boolean).join(" · ")}</span>
            {(r.files || []).map((f, i) => <button key={f} type="button" onClick={() => openFile(f)} className="rounded p-1 text-teal-700 hover:bg-teal-50" aria-label={tx("Beleg {0} öffnen", i + 1)}><Paperclip size={15} /></button>)}
            <span className="w-24 text-right font-semibold text-slate-800">{money(r.amount)}</span>
            {locked ? <span className="text-xs text-slate-500">{tx("Monat abgeschlossen")}</span> : <>
              <button type="button" onClick={() => onEdit(r)} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label={tx("Bearbeiten")}><PencilLine size={15} /></button>
              <button type="button" className={`${btn} border border-rose-200 bg-white text-rose-700 hover:bg-rose-50`} disabled={busy === r.id} onClick={() => decide(r, "rejected")} data-sp-reject><Ban size={14} />{tx("Ablehnen")}</button>
              <button type="button" className={btnPrimary} disabled={busy === r.id} onClick={() => decide(r, "approved")} data-sp-approve><Check size={14} />{tx("Freigeben")}</button>
            </>}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Mitarbeiter-App: „Ausgaben“ (21.12.2026, Skript 98) ----------
// Nur wenn die Firma die Funktion hat UND die Person in den Spesen-Einstellungen ausgewählt ist (is_spesen_submitter).
export function MyExpenses({ org }) {
  useLang();
  const sb = org.supabase;
  const [set, setSet] = useState(DEFAULT_SET);
  const [rows, setRows] = useState(null);
  const [dlg, setDlg] = useState(null);
  const [msg, setMsg] = useState(null);
  const cur = org.currency === "AED" ? "AED" : "EUR";
  const money = useCallback((v) => new Intl.NumberFormat(getLang() === "en" ? "en-GB" : "de-DE", { style: "currency", currency: cur }).format(Number(v) || 0), [cur]);
  const ai = (org.products || []).includes("inv_docs_ai");
  const now = new Date();
  const ym = { y: now.getFullYear(), m: now.getMonth() };
  const load = useCallback(async () => {
    const since = isoOf(new Date(now.getFullYear(), now.getMonth() - 2, 1));
    const [st, r] = await Promise.all([
      sb.from("expense_settings").select("*").eq("org_id", org.orgId).maybeSingle(),
      sb.from("expenses").select("*").eq("org_id", org.orgId).eq("staff_id", org.staffId).gte("day", since).order("day", { ascending: false }),
    ]);
    if (st.data) setSet({ ...DEFAULT_SET, ...st.data, kinds: Array.isArray(st.data.kinds) && st.data.kinds.length ? st.data.kinds : DEFAULT_SET.kinds });
    if (r.error) setMsg({ kind: "err", text: errText(r.error) });
    setRows(r.data || []);
  }, [sb, org.orgId, org.staffId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  async function openFile(path) {
    const w = window.open("", "_blank");
    const r = await sb.storage.from(BUCKET).createSignedUrl(path, 600);
    if (r.error || !r.data) { if (w) w.close(); setMsg({ kind: "err", text: errText(r.error) }); return; }
    if (w) w.location.href = r.data.signedUrl; else window.location.href = r.data.signedUrl;
  }
  async function remove(r) {
    if (!window.confirm(tx("Diese Ausgabe zurückziehen? ({0}, {1})", dmyIso(r.day), money(r.amount)))) return;
    const d = await sb.from("expenses").delete().eq("id", r.id);
    if (d.error) return setMsg({ kind: "err", text: errText(d.error) });
    const free = await unusedPaths(sb, org.orgId, r.files || [], r.id);
    if (free.length) await sb.storage.from(BUCKET).remove(free);
    setMsg({ kind: "ok", text: tx("Zurückgezogen") }); load();
  }
  const TONE = { submitted: "bg-amber-50 text-amber-800", approved: "bg-emerald-50 text-emerald-800", rejected: "bg-rose-50 text-rose-800" };
  const open = (rows || []).filter((r) => r.status === "submitted").reduce((t, r) => t + Number(r.amount || 0), 0);
  return (
    <div data-my-expenses>
      <div style={{ fontSize: 22, fontWeight: 750, marginBottom: 4 }}>{tx("Meine Ausgaben")}</div>
      <div style={{ fontSize: 14, color: "#5B6577", marginBottom: 12 }}>{tx("Beleg fotografieren und einreichen – die Leitung prüft und gibt frei.")}</div>
      <button type="button" className={`${btnPrimary} w-full justify-center py-3 text-base`} onClick={() => { setMsg(null); setDlg({ new: true }); }} data-my-exp-new><Camera size={18} />{tx("Beleg einreichen")}</button>
      <Msg msg={msg} />
      {open > 0 && <div className="mt-3 text-sm text-slate-600">{tx("Noch in Prüfung")}: <b>{money(open)}</b></div>}
      <div className="mt-3 space-y-2">
        {rows === null ? <p className="text-sm text-slate-500">{tx("Lädt …")}</p> : rows.length === 0 ? (
          <div className={`${card} text-sm text-slate-500`}>{tx("Noch keine Ausgaben eingereicht.")}</div>
        ) : rows.map((r) => {
          const canEdit = r.status === "submitted" || r.status === "rejected";
          return (
            <div key={r.id} className={`${card} p-3`} data-my-exp-row={r.status}>
              <div className="flex items-center gap-2 text-sm">
                <span className="text-slate-500">{dmyIso(r.day)}</span>
                <span className="font-medium text-slate-800">{tx(KIND_LABEL[r.kind] || r.kind)}</span>
                <span className="ml-auto font-semibold text-slate-900">{money(r.amount)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                <span className={`rounded-full px-2 py-0.5 font-medium ${TONE[r.status] || TONE.approved}`}>{tx(STATUS_LABEL[r.status] || "Freigegeben")}</span>
                {r.merchant && <span className="truncate text-slate-500">{r.merchant}</span>}
                {(r.files || []).map((f, i) => <button key={f} type="button" onClick={() => openFile(f)} className="rounded p-0.5 text-teal-700" aria-label={tx("Beleg {0} öffnen", i + 1)}><Paperclip size={14} /></button>)}
                {canEdit && <span className="ml-auto flex gap-1">
                  <button type="button" onClick={() => { setMsg(null); setDlg({ row: r }); }} className="rounded p-1 text-slate-500" aria-label={tx("Ändern")}><PencilLine size={15} /></button>
                  <button type="button" onClick={() => remove(r)} className="rounded p-1 text-rose-600" aria-label={tx("Zurückziehen")}><Trash2 size={15} /></button>
                </span>}
              </div>
              {r.status === "rejected" && r.reject_reason && <div className="mt-1.5 rounded bg-rose-50 px-2 py-1 text-xs text-rose-800">{tx("Grund: {0}", r.reject_reason)} {tx("– ändern und erneut einreichen oder zurückziehen.")}</div>}
            </div>
          );
        })}
      </div>
      {dlg && <ExpenseDialog org={org} sb={sb} ai={ai} staff={[]} set={set} money={money} row={dlg.row || null} defStaff={org.staffId} ym={ym} self={{ staffId: org.staffId }}
        onClose={() => setDlg(null)} onSaved={(t) => { setDlg(null); setMsg({ kind: "ok", text: t }); load(); }} />}
    </div>
  );
}
