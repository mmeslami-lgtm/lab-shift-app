import { tx } from "./i18n";

// 21.12.2026: Druckfenster (neuer Tab) bekommen oben eine Leiste mit „Schließen“ und „Drucken“.
// Grund: Auf dem Handy und in der installierten App hat ein neuer Tab oft keinen sichtbaren Weg zurück.
// Die Leiste wird beim Drucken ausgeblendet. Aufruf direkt nach w.document.close().
export function addPrintBar(w) {
  try {
    const d = w && w.document;
    if (!d || !d.body || d.getElementById("dg-printbar")) return;
    const st = d.createElement("style");
    st.textContent = "#dg-printbar{position:sticky;top:0;z-index:2147483647;display:flex;gap:8px;justify-content:flex-end;align-items:center;margin:0 0 10px;padding:8px 10px;background:#f1f5f9;border-bottom:1px solid #cbd5e1;font:14px system-ui,Arial,sans-serif}"
      + "#dg-printbar button{min-height:42px;padding:0 16px;border-radius:9px;border:1px solid #94a3b8;background:#fff;color:#0f172a;font:600 15px system-ui,Arial,sans-serif;cursor:pointer}"
      + "#dg-printbar button.p{background:#0d9488;border-color:#0d9488;color:#fff}"
      + "@media print{#dg-printbar{display:none!important}}";
    d.head ? d.head.appendChild(st) : d.body.appendChild(st);
    const bar = d.createElement("div");
    bar.id = "dg-printbar";
    const mk = (label, cls, fn) => { const b = d.createElement("button"); b.type = "button"; b.textContent = label; if (cls) b.className = cls; b.onclick = fn; bar.appendChild(b); };
    const back = typeof window !== "undefined" ? window.location.href : "/";
    mk("✕ " + tx("Schließen"), "", () => {
      try { w.close(); } catch (e) { /* weiter */ }
      // Lässt sich der Tab nicht schließen (z. B. installierte App), zurück zu Dienstigo
      setTimeout(() => { try { if (!w.closed) w.location.href = back; } catch (e) { /* nichts */ } }, 250);
    });
    mk(tx("Drucken"), "p", () => { try { w.focus(); w.print(); } catch (e) { /* nichts */ } });
    d.body.insertBefore(bar, d.body.firstChild);
  } catch (e) { /* Druck geht auch ohne Leiste */ }
}
