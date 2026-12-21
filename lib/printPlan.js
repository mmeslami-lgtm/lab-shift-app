import { tx, dmy, getLang } from "./i18n";
import { addPrintBar } from "./printBar";
// Print / PDF view of a Dienstplan for the notice board ("Drucken / PDF" in both planners).
// Gets the SAME input object as the Excel export (see buildScheduleXlsx in the planners) and opens
// a clean A4-landscape page in a new tab, two sheets:
//   1) "nach Schicht": the whole month, in rows of 7 days (Monday first), shift types on the left, names in the cells
//   2) "nach Mitarbeitenden": one row per person, days across, shift code in the cell
// The browser's print window prints it or saves it as PDF ("Als PDF speichern").
// Absences: vacation is printed as "U". Sickness is printed only as neutral "A" (abwesend), never as
// "K", because the board is seen by everybody (health data). Change SICK_CODE if the company decides otherwise.
const SICK_CODE = "A";
// 8 Nov 2026: the Abwesend row and page 2 show the reason: U = Urlaub, FB = Fortbildung, K = Krank only if the
// Leitung confirmed it for this print (input.showSick), else neutral "A".
const ABS_CODES = ["U", "K", "FB"];
const absLabel = (c, showSick) => tx(c === "U" ? "Urlaub" : c === "FB" ? "Fortbildung" : showSick ? "Krank" : "abwesend");

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");

// which people work a shift type on a day, and how many required places stay empty
function cellFor(input, d, key) {
  if (d.isClosed || (d.blockedKeys && d.blockedKeys.includes(key))) return { names: [], open: 0, needed: false, closed: true }; // closed / other half of the day
  const reduced = d.isWeekend || d.isHoliday;
  const names = [];
  const ids = [];
  let open = 0, soft = 0;
  let needed = false;
  input.columns.forEach((col) => {
    if (col.key !== key) return;
    const id = ((d.shifts && d.shifts[col.key]) || [])[col.slotIndex];
    if (id) { names.push(input.nameOf[id] || ""); ids.push(id); needed = true; return; }
    const wMax = input.weekendMax ? (input.weekendMax[col.key] || 0) : 1; // Sa/So/holiday: people wanted (planner setting; before: always 1)
    if ((d.skipKeys ? d.skipKeys.includes(col.key) : reduced && input.skipKeys.has(col.key)) || (reduced && col.slotIndex >= wMax)) return; // extra shift not on this day / weekends: weekend number
    if (input.quotaKeys && input.quotaKeys.has(col.key)) return; // monthly-quota shift: not needed every day
    if (input.wanted && !(reduced && input.weekendMax) && col.slotIndex >= (input.wanted[col.key] || 1)) return; // extra place (more people than wanted): empty is fine
    if (input.softSecondSlot && input.softSecondSlot.includes(col.key) && col.slotIndex >= 1) { soft += 1; needed = true; return; } // e.g. 2nd Frühdienst: 1 person is allowed
    open += 1; needed = true;
  });
  const keep = names.map((n, i) => [n, ids[i]]).filter((x) => x[0]); // ids stay aligned with names (red ↺ = eingesprungen)
  return { names: keep.map((x) => x[0]), ids: keep.map((x) => x[1]), open, needed, soft };
}

export function buildPrintHtml(input, meta) {
  const { year, monthIdx, orgName, status, printedAt } = meta;
  const shiftByKey = {}; input.shifts.forEach((s) => { shiftByKey[s.key] = s; });
  const shiftByCode = {}; input.shifts.forEach((s) => { shiftByCode[s.code] = s; });
  const usedKeys = new Set(input.columns.map((c) => c.key));
  const rows = input.shifts.filter((s) => usedKeys.has(s.key));
  const slotsOf = (key) => input.columns.filter((c) => c.key === key).length;
  const wdShort = input.weekdayNames.map((w) => w.slice(0, 2));
  const dayByNum = {}; input.days.forEach((d) => { dayByNum[d.day] = d; });
  const nDays = input.days.length;

  // calendar weeks, Monday first
  const first = new Date(year, monthIdx, 1);
  const offset = (first.getDay() + 6) % 7; // 0 = Monday
  const weeks = [];
  for (let start = 1 - offset; start <= nDays; start += 7) weeks.push(Array.from({ length: 7 }, (_, i) => start + i));

  // size page 1 so that all weeks fit on one A4-landscape sheet
  const linesPerWeek = 2.5 + rows.reduce((sum, s) => sum + Math.max(1, slotsOf(s.key)), 0); // + absence row
  const lineMm = Math.max(2.6, Math.min(5.2, 168 / (weeks.length * linesPerWeek)));
  const font1 = Math.max(5.5, Math.min(10, lineMm / 1.25 / 0.3528)).toFixed(1);
  const lineMm2 = Math.max(3.2, Math.min(6.5, 150 / (input.staff.length + 3)));
  const font2 = Math.max(5.5, Math.min(9.5, lineMm2 / 1.35 / 0.3528)).toFixed(1);

  const title = esc(tx("Dienstplan {0} {1}", input.monthName, year));
  const stamp = esc(tx("Stand: {0}, {1} Uhr", dmy(printedAt), `${pad(printedAt.getHours())}:${pad(printedAt.getMinutes())}`));
  const statusText = status === "published" ? tx("Veröffentlichte Fassung") : status === "draft" ? tx("Entwurf – noch nicht veröffentlicht") : "";
  const head = (sub) => `<header><div><h1>${title}</h1><div class="sub">${esc(orgName || "")}${orgName ? " · " : ""}${sub}</div></div><div class="stamp">${stamp}${statusText ? `<br><b class="${status}">${statusText}</b>` : ""}</div></header>`;
  const legend = `<div class="legend">${rows.map((s) => `<span class="chip" style="background:#${s.hex.soft};color:#${s.hex.ink};border-color:#${s.hex.solid}"><b>${esc(s.code)}</b> ${esc(s.label)} ${esc(s.time)}</span>`).join("")}<span class="chip" style="background:#d1fae5;color:#065f46;border-color:#10b981"><b>U</b> ${esc(tx("Urlaub"))}</span><span class="chip" style="background:#e5e7eb;color:#374151;border-color:#9ca3af"><b>${input.showSick ? "K" : SICK_CODE}</b> ${esc(tx(input.showSick ? "Krank" : "abwesend"))}</span><span class="chip" style="background:#dbeafe;color:#1e3a8a;border-color:#93c5fd"><b>FB</b> ${esc(tx("Fortbildung"))}</span>${input.covers && input.covers.size ? `<span class="chip" style="background:#dc2626;color:#fff;border-color:#991b1b"><b>↺</b> ${esc(tx("rot = eingesprungen (Ersatz)"))}</span>` : ""}${input.swaps && input.swaps.size ? `<span class="chip" style="background:#6d28d9;color:#fff;border-color:#4c1d95"><b>⇄</b> ${esc(tx("violett = getauscht"))}</span>` : ""}${input.days.some((d) => d.isClosed) ? `<span class="chip" style="background:#9ca3af;color:#fff;border-color:#6b7280">${esc(tx("geschlossen"))}</span>` : ""}</div>`;
  const foot = tx("<footer>Änderungen sind möglich. Der aktuelle Plan steht immer in der App „Meine Schichten“.</footer>");

  // ---- page 1: by shift, one block per week ----
  let p1 = "";
  weeks.forEach((week) => {
    p1 += `<tr class="wk"><th class="lab"></th>${week.map((n) => {
      const d = dayByNum[n];
      if (!d) return `<th class="out"></th>`;
      const cls = d.isClosed ? "closed" : d.isHoliday ? "hol" : d.isWeekend ? "we" : "";
      return `<th class="${cls}">${wdShort[d.weekday]} ${pad(n)}.${pad(monthIdx + 1)}.${d.isClosed ? tx(" <small>geschlossen</small>") : d.half === "am" ? tx(" <small>nur vorm.</small>") : d.half === "pm" ? tx(" <small>nur nachm.</small>") : d.isHoliday ? tx(" <small>Feiertag</small>") : ""}</th>`;
    }).join("")}</tr>`;
    const absentOn = (n) => {
      const d = dayByNum[n]; if (!d || d.isClosed) return [];
      return input.staff.filter((p) => ABS_CODES.includes(input.matrix[p.id] && input.matrix[p.id][d.day])).map((p) => `${p.name} · ${absLabel(input.matrix[p.id][d.day], input.showSick)}`);
    };
    const absMax = Math.max(0, ...week.map((n) => absentOn(n).length));
    rows.forEach((s) => {
      const lines = Math.max(1, slotsOf(s.key));
      p1 += `<tr style="height:${(lines * lineMm).toFixed(2)}mm"><td class="lab" style="border-left:3mm solid #${s.hex.solid}"><b>${esc(s.label)}</b> <small>${esc(s.time)}</small></td>${week.map((n) => {
        const d = dayByNum[n];
        if (!d) return `<td class="out"></td>`;
        const c = cellFor(input, d, s.key);
        const bg = c.names.length ? `background:#${s.hex.soft};color:#${s.hex.ink}` : "";
        const we = !c.names.length && (d.isWeekend || d.isHoliday) ? " we" : "";
        const isIn = (set, k) => !!(set && c.ids && c.ids[k] && set.has(`${c.ids[k]}|${d.day}`));
        const inner = c.names.map((nm, k) => (isIn(input.swaps, k) ? `<div class="nm swp">⇄ ${esc(nm)}</div>` : isIn(input.covers, k) ? `<div class="nm rep">↺ ${esc(nm)}</div>` : `<div class="nm">${esc(nm)}</div>`)).join("") +
          (c.open ? `<div class="open">${c.open > 1 ? c.open + " × " : ""}${tx("unbesetzt")}</div>` : "") +
          (c.soft && c.names.length ? tx("<div class=\"dash\">(1 Person)</div>") : "") +
          (!c.needed && !c.closed ? `<div class="dash">–</div>` : "");
        if (c.closed && !c.names.length) return `<td class="cell closedc"></td>`;
        const wkd = d.isWeekend || d.isHoliday ? " wkd" : "";
        return `<td class="cell${we}${wkd}" style="${bg}">${inner}</td>`;
      }).join("")}</tr>`;
    });
    if (absMax > 0) {
      p1 += `<tr class="abs"><td class="lab" style="border-left:3mm solid #9ca3af"><b>${tx("Abwesend")}</b></td>${week.map((n) => {
        const d = dayByNum[n];
        if (!d) return `<td class="out"></td>`;
        return `<td class="cell absc">${absentOn(n).map((nm) => `<div class="nm">${esc(nm)}</div>`).join("")}</td>`;
      }).join("")}</tr>`;
    }
  });

  // ---- page 2: by person ----
  const dayHead = input.days.map((d) => `<th class="${d.isClosed ? "closed" : d.isHoliday ? "hol" : d.isWeekend ? "we" : ""}">${d.day}<br><small>${wdShort[d.weekday]}</small></th>`).join("");
  const p2rows = input.staff.map((p) => `<tr style="height:${lineMm2.toFixed(2)}mm"><td class="name">${esc(p.name)}</td>${input.days.map((d) => {
    if (d.isClosed) return `<td class="closedc"></td>`;
    const code = input.matrix[p.id] && input.matrix[p.id][d.day];
    if (code === "U") return `<td class="code leave">U</td>`;
    if (code === "K") return `<td class="code away">${input.showSick ? "K" : SICK_CODE}</td>`; // "K" only when confirmed for this print
    if (code === "FB") return `<td class="code train">FB</td>`;
    const s = code ? shiftByCode[code] : null;
    if (!s) return `<td class="${d.isWeekend || d.isHoliday ? "we" : ""}"></td>`;
    if (input.swaps && input.swaps.has(`${p.id}|${d.day}`)) return `<td class="code swp">⇄${esc(s.code)}</td>`; // getauscht
    if (input.covers && input.covers.has(`${p.id}|${d.day}`)) return `<td class="code rep">↺${esc(s.code)}</td>`; // eingesprungen
    return `<td class="code" style="background:#${s.hex.soft};color:#${s.hex.ink}">${esc(s.code)}</td>`;
  }).join("")}</tr>`).join("");

  return `<!doctype html><html lang="${getLang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
@page { size: A4 landscape; margin: 8mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #1f2937; background: #e5e7eb; }
.bar { position: sticky; top: 0; z-index: 2; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 10px 14px; background: #134e4a; color: #fff; font-size: 14px; }
.bar button { border: 0; border-radius: 10px; padding: 9px 14px; font-size: 14px; font-weight: 700; cursor: pointer; }
.bar button:active { transform: translateY(1px); opacity: .85; }
.bar .pri { background: #fff; color: #134e4a; }
.bar .sec { background: transparent; color: #fff; border: 1px solid rgba(255,255,255,.5); }
.bar span { opacity: .85; font-size: 13px; }
.page { box-sizing: content-box; width: 281mm; margin: 12px auto; background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.15); padding: 6mm; }
header { display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; margin-bottom: 3mm; }
h1 { margin: 0; font-size: 17pt; color: #134e4a; }
.sub { font-size: 9pt; color: #4b5563; margin-top: 1mm; }
.stamp { font-size: 8.5pt; color: #4b5563; text-align: right; white-space: nowrap; }
.stamp .draft { color: #b45309; } .stamp .published { color: #047857; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { border: 0.25mm solid #9ca3af; padding: 0.4mm 1mm; vertical-align: middle; }
.t1 { font-size: ${font1}pt; line-height: 1.2; }
.t1 col.lab { width: 33mm; }
.t1 tr.wk th { background: #d5ece9; color: #134e4a; font-weight: 700; text-align: center; padding: 0.8mm 1mm; }
.t1 tr.wk th.we { background: #134e4a; color: #fff; } .t1 tr.wk th.hol { background: #b45309; color: #fff; }
.t1 tr.wk th.lab { text-align: left; }
.t1 th.out, .t1 td.out { background: #f3f4f6; border-color: #e5e7eb; }
.t1 td.lab { line-height: 1.1; } .t1 td.lab small { color: #6b7280; font-size: 0.8em; white-space: nowrap; }
.t1 td.cell { text-align: center; }
.nm { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.nm.rep, td.code.rep { background: #dc2626 !important; color: #fff !important; font-weight: 800; }
.nm.swp, td.code.swp { background: #6d28d9 !important; color: #fff !important; font-weight: 800; }
.nm.rep, .nm.swp { border-radius: 1mm; padding: 0 0.6mm; }
.open { color: #b91c1c; font-weight: 700; background: #fee2e2; border-radius: 1mm; }
.dash { color: #9ca3af; }
th.closed, .t1 tr.wk th.closed, .t2 th.closed { background: #9ca3af !important; color: #fff !important; }
td.closedc { background: repeating-linear-gradient(45deg, #e5e7eb 0 1.2mm, #f3f4f6 1.2mm 2.4mm) !important; }
.abs td.absc { color: #374151; background: #f9fafb; font-weight: 400; }
.abs td.absc .nm { font-weight: 400; }
.t2 td.leave { background: #d1fae5; color: #065f46; }
.t2 td.train { background: #dbeafe; color: #1e3a8a; }
.t2 td.away { background: #e5e7eb; color: #374151; }
td.we { background: #cbd5e1; }
.t1 td.wkd { border-left-color: #134e4a; border-right-color: #134e4a; }
.t2 { font-size: ${font2}pt; }
.t2 col.name { width: 42mm; }
.t2 th { background: #d5ece9; color: #134e4a; text-align: center; font-weight: 700; padding: 0.6mm 0; line-height: 1.1; }
.t2 th.we { background: #134e4a; color: #fff; } .t2 th.hol { background: #b45309; color: #fff; }
.t2 th.nm2 { text-align: left; padding-left: 1.5mm; }
.t2 td { text-align: center; padding: 0; }
.t2 td.name { text-align: left; font-weight: 700; padding-left: 1.5mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.t2 td.code { font-weight: 700; }
.legend { display: flex; flex-wrap: wrap; gap: 2mm; margin-top: 3mm; font-size: 8.5pt; }
.chip { border: 0.3mm solid; border-radius: 1.5mm; padding: 0.6mm 2mm; }
footer { margin-top: 2.5mm; font-size: 8pt; color: #6b7280; }
@media print {
  html, body { background: #fff; }
  .bar { display: none; }
  .page { margin: 0; box-shadow: none; width: auto; min-height: 0; padding: 0; break-after: page; page-break-after: always; }
  .page:last-child { break-after: auto; page-break-after: auto; }
}
</style></head><body>
<div class="bar"><button class="pri" onclick="window.print()">${tx("Drucken / Als PDF speichern")}</button><button class="sec" onclick="window.close()">${tx("Schließen")}</button><span>${tx("Im Druckfenster als Ziel „Als PDF speichern“ wählen, um eine PDF-Datei zu erhalten.")}</span></div>
<section class="page">${head(tx("nach Schicht"))}
<table class="t1"><colgroup><col class="lab">${"<col>".repeat(7)}</colgroup>${p1}</table>
${legend}${foot}</section>
<section class="page">${head(tx("nach Mitarbeitenden"))}
<table class="t2"><colgroup><col class="name">${input.days.map(() => "<col>").join("")}</colgroup><tr><th class="nm2">${tx("Name")}</th>${dayHead}</tr>${p2rows}</table>
${legend}${foot}</section>
<script>
// make every sheet fit on ONE A4-landscape page: shrink the text step by step if it is too tall
function fitPages() {
  var mm = 96 / 25.4, limit = 192 * mm;
  Array.prototype.forEach.call(document.querySelectorAll(".page"), function (pg) {
    var t = pg.querySelector("table"), size = parseFloat(getComputedStyle(t).fontSize) * 72 / 96;
    var guard = 0;
    while (pg.scrollHeight > limit && size > 5 && guard++ < 60) { size -= 0.25; t.style.fontSize = size + "pt"; Array.prototype.forEach.call(t.querySelectorAll("tr[style]"), function (tr) { tr.style.height = ""; }); }
  });
}
window.addEventListener("load", function () { fitPages(); setTimeout(function () { try { window.focus(); window.print(); } catch (e) {} }, 400); });
</script>
</body></html>`;
}

// Opens the browser's print window (with its own preview) right on top of the planner, using a
// hidden frame: the planner page stays exactly as it is, nothing has to be loaded again.
// iPhone/iPad print frames badly, so there the sheets open in a new tab instead.
// Returns false only when the browser blocked that new tab.
export function openPrintView(input, meta) {
  const html = buildPrintHtml(input, { ...meta, printedAt: meta.printedAt || new Date() });
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios) {
    const w = window.open("", "_blank");
    if (!w) return false;
    w.document.open(); w.document.write(html); w.document.close(); addPrintBar(w);
    return true;
  }
  const old = document.getElementById("dienstplan-print-frame");
  if (old) old.remove();
  const f = document.createElement("iframe");
  f.id = "dienstplan-print-frame";
  f.setAttribute("aria-hidden", "true");
  f.tabIndex = -1;
  f.style.cssText = "position:fixed;left:-12000px;top:0;width:1200px;height:900px;border:0;opacity:0;pointer-events:none;";
  f.srcdoc = html; // the page inside fits itself to A4 and then opens the print window
  document.body.appendChild(f);
  return true;
}
