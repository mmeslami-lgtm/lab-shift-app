"use client";
// /lager/scan (28.11.2026): Scannen für alle Mitarbeitenden der Firma (auch ohne Zugriff auf die Lagerverwaltung).
// Gleiche Scan-Ansicht wie im Lager, mit schmaler Kopfzeile. Eigene Handy-App „Scanner“ (app/lager/scan/layout.js).
// Leitung mit mehreren Bereichen: Knopf „⇄ Wechseln“ (ProductGate askLeaders).
import React, { useContext, useMemo, useState } from "react";
import { OrgContext } from "../lib/orgContext";
import { tx } from "../lib/i18n";
import { useLang } from "../lib/useLang";
import { useInvData, useTree, makeCtx, OrdersView, DocsView, buildAlerts, isExp, DocDetailHost } from "./LagerView";
import LagerScan from "./LagerScan";
import { LogOut } from "lucide-react";

export default function LagerScanPage() {
  useLang();
  const org = useContext(OrgContext);
  const { d, load, loaded, loadErr } = useInvData(org);
  const tree = useTree(d.locs);
  const ctx = makeCtx(org, d, tree, load);
  // 12.12.2026: Leitung/Büro haben im Handy auch Bestellungen (Wareneingang) und Lieferscheine (Foto → lesen → bestätigen)
  const [view, setView] = useState("scan");
  const alerts = useMemo(() => (loaded ? buildAlerts(ctx).filter((a) => !isExp(a)) : []), [d, tree, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const tabs = [["scan", "Scannen"], ["orders", "Bestellungen"], ...(ctx.pur || ctx.docsAi ? [["docs", "Belege"]] : [])];
  return (
    <div className="dg-root min-h-screen bg-[#F4F6FA] p-3 sm:p-5">
      <div className="mx-auto max-w-3xl">
        <div className="mb-3 flex items-center gap-2">
          <img src="/icons/scan-192.png" alt="" width="32" height="32" className="rounded-lg" />
          <span className="min-w-0 flex-1 truncate text-sm text-slate-600"><b className="text-slate-800">{tx("Scannen")}</b> · {org.orgName}</span>
          {org.switchArea && <button type="button" data-switch-area className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-700" onClick={org.switchArea}>⇄ {tx("Wechseln")}</button>}
          {ctx.canManage && !org.switchArea && <a href="/lager" className="text-sm text-teal-700 underline">{tx("Lagerverwaltung")}</a>}
          <button type="button" className="rounded-lg p-2 text-slate-500" onClick={() => org.supabase.auth.signOut()} aria-label={tx("Abmelden")}><LogOut size={18} /></button>
        </div>
        {loadErr && <div role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{loadErr}</div>}
        {!loadErr && !loaded && <p className="text-sm text-slate-500">{tx("Lädt …")}</p>}
        {!loadErr && loaded && ctx.canManage && (
          <div className={`mb-3 grid ${tabs.length === 3 ? "grid-cols-3" : "grid-cols-2"} gap-1 rounded-xl border border-slate-200 bg-white p-1`} role="tablist" data-scan-tabs>
            {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
              className={`rounded-lg px-2 py-2 text-sm font-medium ${view === k ? "bg-teal-700 text-white" : "text-slate-700"}`}>{tx(l)}</button>)}
          </div>)}
        {!loadErr && loaded && (view === "scan" || !ctx.canManage) && <LagerScan ctx={ctx} />}
        {!loadErr && loaded && ctx.canManage && view === "orders" && <OrdersView ctx={ctx} alerts={alerts} />}
        {!loadErr && loaded && ctx.canManage && view === "docs" && (ctx.pur || ctx.docsAi) && <DocsView ctx={ctx} />}
        {!loadErr && loaded && ctx.canManage && <DocDetailHost ctx={ctx} />}
      </div>
    </div>
  );
}
