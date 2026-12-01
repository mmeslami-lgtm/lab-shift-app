"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Rundgang auf /demo: echte Bildschirmfotos (public/demo/*.webp) mit einem hervorgehobenen Bereich und
// kurzem Text. Weiter/Zurück per Klick oder Pfeiltasten, oder "Abspielen": dann läuft der Rundgang wie ein
// Film von selbst durch alle Kapitel. Hervorhebung in Prozent des Bildes: [links, oben, rechts, unten].
// 01.12.2026: Rundgang erweitert (36 Schritte): echte Bilder für Dienstplan allgemein, Touren als Pflegedienst, neues Kapitel Lagerverwaltung;
// Bilder tour-*-de/en.webp (Hervorhebung je Sprache: box / boxEn), Kapitel per #key in der Adresse.
// 25.11.2026: Deutsch / Englisch (en: [Titel, Text]) und neues Kapitel „Touren / Dispatcher“ (Bilder je Sprache: img-de / img-en).
const CHAPTERS = [
  {
    key: "plan", title: "Dienstplan Labor", who: "für Labore", en: ["Shift plan – lab", "for laboratories"],
    steps: [
      { img: "personen", phone: false, box: [54, 6, 99, 92], title: "Mitarbeitende anlegen", text: "Name, Wochenstunden und Vollzeit, Teilzeit oder Minijob einmal eintragen. Wer keine Nächte oder Wochenenden arbeitet, bekommt ein Häkchen.", en: ["Add your staff", "Enter each person’s name, weekly hours, and full-time, part-time, or mini-job status once. Anyone who does not work nights or weekends simply gets a checkmark."] },
      { img: "plan", phone: false, box: [14, 7, 92, 100], title: "Dienstplan erstellen", text: "Ein Klick: Dienstigo verteilt alle Schichten des Monats gerecht und zeigt Ihnen die beste von 60 Varianten.", en: ["Create the schedule", "One click: Dienstigo distributes all of the month’s shifts fairly and shows you the best of 60 variants."] },
      { img: "plan", phone: false, box: [75, 0, 91, 100], title: "Jede Schicht im Blick", text: "Früh, Mittel, Büro, Spät und Nacht sind für Labore schon eingerichtet. Ändern geht per Klick in die Zelle.", en: ["Every shift at a glance", "Early, middle, office, late, and night shifts are already set up for laboratories. To change one, simply click the cell."] },
      { img: "summe", phone: false, box: [46, 9, 66, 98], title: "Stunden fair verteilt", text: "Ziel und Differenz zeigen, ob jede Person ihre Vertragsstunden erreicht. Am Monatsende geht der Saldo in den nächsten Monat.", en: ["Hours distributed fairly", "Target and difference show whether each person reaches their contract hours. At the end of the month, the balance is carried over to the next month."] },
      { img: "tour-allg-freigabe", lang: true, phone: false, box: [1.3, 16.0, 98.7, 31.9], boxEn: [1.3, 11.3, 98.7, 27.2], title: "Freigeben und veröffentlichen", text: "Erst mit „Veröffentlichen“ sehen alle den Plan in der App. Bis dahin können Sie in Ruhe ändern; jeder freigegebene Monat bleibt im Archiv nachvollziehbar.", en: ["Approve and publish", "Only when you click “Publish” does everyone see the schedule in the app. Until then, you can make changes in peace; every approved month stays traceable in the archive."] },
    ],
  },
  {
    key: "allgemein", title: "Dienstplan allgemein", who: "für alle Betriebe", en: ["Shift plan – general", "for every business"],
    steps: [
      { img: "tour-allg-schichten", lang: true, phone: false, box: [1.0, 27.7, 99.0, 98.4], title: "Eigene Schichten", text: "Ob Praxis, Café, Pflegedienst oder Laden: Sie legen Ihre Schichten mit Namen und Uhrzeit selbst an – so viele, wie Sie brauchen.", en: ["Your own shifts", "Whether you run a practice, a café, a care service, or a shop: you create your shifts yourself, with name and time – as many as you need."] },
      { img: "tour-allg-besetzung", lang: true, phone: false, box: [50.2, 1.3, 99.2, 26.1], title: "Wie viele Personen?", text: "Hier legen Sie fest, wie viele Personen pro Schicht gleichzeitig arbeiten – getrennt für Werktage und für Wochenende und Feiertage.", en: ["How many people?", "Here you set how many people work in each shift at the same time – separately for weekdays and for weekends and public holidays."] },
      { img: "tour-allg-oeffnung", lang: true, phone: false, box: [2.5, 25.4, 97.5, 38.9], title: "Öffnungstage", text: "Ein Klick auf einen Tag wechselt zwischen ganztags, vormittags, nachmittags und geschlossen. Betriebsferien tragen Sie für den ganzen Monat ein.", en: ["Opening days", "One click on a day switches between all day, mornings only, afternoons only, and closed. You enter company holidays for the whole month."] },
      { img: "tour-allg-generiert", lang: true, phone: false, box: [0.1, 31.4, 99.9, 100], boxEn: [0.1, 26.7, 99.9, 100], title: "Ein Klick: der Monatsplan", text: "„Generieren“ verteilt alle Schichten fair nach Wochenstunden – Urlaub, Krankheit und Wünsche sind schon berücksichtigt. Jede Zelle können Sie danach von Hand ändern.", en: ["One click: the monthly schedule", "“Generate” distributes all shifts fairly according to weekly hours – leave, sickness, and wishes are already taken into account. You can then change any cell by hand."] },
      { img: "tour-allg-woche", lang: true, phone: false, box: [1.6, 48.9, 98.4, 92.9], title: "Die Woche im Blick", text: "Die Wochenansicht zeigt jede Schicht als Karte. Darunter steht, wer an diesem Tag noch verfügbar ist – mit seinen Stunden. Ein Tipp auf eine Karte tauscht die Person.", en: ["The week at a glance", "The week view shows every shift as a card. Below, you see who is still available that day – with their hours. One tap on a card swaps the person."] },
      { img: "tour-allg-krank", lang: true, phone: false, box: [1.8, 30.5, 98.2, 50.6], title: "Krankmeldung und Ersatz", text: "Fällt jemand aus, zeigt „Krankmeldung / Ausfall“ sofort die besten Möglichkeiten, ohne eine Regel zu brechen. Ein Klick auf „Übernehmen“ – fertig.", en: ["Sick note and replacement", "If someone is absent, “Sick note / absence” immediately shows the best options without breaking any rule. One click on “Apply” – done."] },
    ],
  },
  {
    key: "touren", title: "Touren", who: "mobile Pflege und Einsätze", en: ["Dispatcher", "home care and field visits"],
    steps: [
      { img: "tour-pfl-woche", lang: true, phone: false, box: [22.8, 46.1, 97.6, 100], boxEn: [22.8, 44.6, 97.6, 100], title: "Die Woche des Pflegedienstes", text: "Alle Einsätze mit Uhrzeit, Klient, Leistung und Pflegekraft. Mit der Branchenvorlage „Pflege & Betreuung“ heißen Kunden „Klienten“ und Aufträge „Einsätze“.", en: ["The care service’s week", "All visits with time, client, service, and carer. With the “Care & support” industry template, customers are called “clients” and jobs are called “visits”."] },
      { img: "tour-pfl-neu", lang: true, phone: false, box: [2.0, 44.9, 49.9, 71.2], title: "Neuer Einsatz", text: "Klient wählen – Adresse, Telefon und Hinweise sind schon da. Dann Datum, Uhrzeit, Dauer und Leistung, zum Beispiel Grundpflege oder Behandlungspflege.", en: ["New visit", "Choose the client – the address, phone number, and notes are already there. Then the date, time, duration, and service, for example basic care or medical care."] },
      { img: "tour-pfl-verfuegbar", lang: true, phone: false, box: [2.1, 50.9, 97.9, 68.0], title: "Personal verfügbar?", text: "Schon beim Eintragen sehen Sie, wer zu dieser Zeit frei ist. Ideal, während der Klient oder die Angehörigen noch am Telefon sind.", en: ["Staff available?", "While you are still entering the visit, you see who is free at that time. Ideal while the client or their family is still on the phone."] },
      { img: "tour-pfl-wiederholen", lang: true, phone: false, box: [2.1, 57.1, 97.9, 84.0], title: "Feste Touren", text: "Jede Woche, alle zwei Wochen oder monatlich, an festen Wochentagen und mit derselben Pflegekraft. So entstehen Morgen- und Abendtouren von selbst.", en: ["Fixed rounds", "Every week, every two weeks, or every month, on fixed weekdays and with the same carer. This is how morning and evening rounds build themselves."] },
      { img: "tour-pfl-zuteilen", lang: true, phone: false, box: [2.1, 23.5, 97.9, 33.5], title: "Die passende Pflegekraft", text: "Dienstigo schlägt vor, wer passt: in der Nähe, fair nach Vertragsstunden und mit der nötigen Qualifikation. Fehlt sie, steht es gleich dabei.", en: ["The right carer", "Dienstigo suggests who fits best: nearby, fair according to contract hours, and with the required qualification. If it is missing, you see that right away."] },
      { img: "tour-pfl-pruefen", lang: true, phone: false, box: [22.8, 13.7, 97.5, 36.6], boxEn: [22.8, 13.7, 97.5, 35.1], title: "„Bitte prüfen“", text: "Meldet sich eine Pflegekraft krank, sammelt der rote Kasten sofort alle betroffenen Einsätze. „Ersatz für alle Tage“ übergibt sie mit einem Klick.", en: ["“Please check”", "If a carer calls in sick, the red box immediately collects all affected visits. “Replacement for all days” hands them over with one click."] },
      { img: "tour-pfl-verschieben", lang: true, phone: false, box: [1.8, 76.9, 15.6, 84.3], title: "Verschieben mit dem Klienten", text: "Ist niemand frei, schlagen Sie einen neuen Termin vor und fragen den Klienten per WhatsApp. Bestätigt wird erst nach seiner Zustimmung.", en: ["Move with the client", "If nobody is free, you suggest a new time and ask the client via WhatsApp. The visit is confirmed only after they agree."] },
      { img: "tour-pfl-handy", lang: true, phone: true, box: [3.3, 15.6, 96.7, 44.8], title: "Der Einsatz auf dem Handy", text: "Die Pflegekraft sieht Zeit, Adresse, Leistung und Hinweise wie „Schlüsselsafe“. Vor Ort tippt sie „Ich bin da“, am Ende „Fertig“ – das Büro sieht alles live.", en: ["The visit on the phone", "The carer sees the time, address, service, and notes such as “key safe”. On site, they tap “I’m here” and, at the end, “Finish” – the office follows everything live."] },
    ],
  },
  {
    key: "lager", title: "Lagerverwaltung", who: "Material und Reagenzien", en: ["Inventory", "materials and reagents"],
    steps: [
      { img: "tour-lag-bestand", lang: true, phone: false, box: [28.6, 37.1, 98.1, 62.6], title: "Was liegt wo?", text: "Der Bestand zeigt jeden Artikel mit Menge, Untereinheit und Hinweisen – zum Beispiel „bestellt“ oder „unter Mindestmenge“.", en: ["What is where?", "The stock shows every item with quantity, sub-unit, and notes – for example “ordered” or “below minimum”."] },
      { img: "tour-lag-artikel", lang: true, phone: false, box: [28.6, 29.0, 98.1, 61.2], title: "Artikel anlegen", text: "Jeder Artikel bekommt Barcode, Packungsgröße, Mindestmenge und Lagerort. Auf Wunsch mit Lot, Verfallsdatum und Kühlung.", en: ["Add items", "Each item gets a barcode, pack size, minimum stock, and storage place. If needed, with lot, expiry date, and cooling."] },
      { img: "tour-lag-scan", lang: true, phone: true, box: [1.5, 25.5, 98.5, 39.6], title: "Scannen mit dem Handy", text: "Ort scannen, dann jeden entnommenen Artikel – fertig. Mit der Handykamera oder einem Handscanner, ganz ohne App-Store.", en: ["Scan with your phone", "Scan the place, then every item you take – done. With the phone camera or a hand scanner, no app store needed."] },
      { img: "tour-lag-eingang", lang: true, phone: true, box: [1.5, 63.5, 98.5, 87.2], title: "Wareneingang mit Lot und Verfall", text: "Beim Wareneingang werden Menge, Chargennummer und Verfallsdatum erfasst – bei vielen Pharma-Codes direkt aus dem Barcode.", en: ["Goods in with lot and expiry", "When goods arrive, the quantity, lot number, and expiry date are recorded – for many pharma codes straight from the barcode."] },
      { img: "tour-lag-warnungen", lang: true, phone: false, box: [28.6, 29.4, 98.1, 86.2], boxEn: [28.6, 29.4, 98.1, 83.1], title: "Warnhinweise", text: "Unter Mindestmenge, bald abgelaufen, schon abgelaufen oder nicht gekühlt: Alles steht in einer Liste, mit „Zu bestellen“ und „Bestellt“.", en: ["Alerts", "Below minimum, expiring soon, already expired, or not refrigerated: everything is in one list, with “To be ordered” and “Ordered”."] },
      { img: "tour-lag-statistik", lang: true, phone: false, box: [28.6, 17.0, 98.1, 100], title: "Statistik", text: "Verbrauch für den ganzen Betrieb, je Untereinheit und je Artikel – mit Reichweite in Tagen. Als Excel-Datei oder als PDF mit Ihrem Briefkopf.", en: ["Statistics", "Usage for the whole business, per sub-unit, and per item – including how many days the stock will last. As an Excel file or as a PDF with your letterhead."] },
    ],
  },
  {
    key: "app", title: "Mitarbeiter-App", who: "für das Team", en: ["Staff app", "for the team"],
    steps: [
      { img: "app-plan", phone: true, box: [2, 6, 97, 27], title: "Die nächste Schicht", text: "Jede Person sieht ihre nächste Schicht und den ganzen Monat auf dem Handy. Ohne App-Store.", en: ["The next shift", "Everyone sees their next shift and the whole month on their phone. No app store needed."] },
      { img: "app-antrag", phone: true, box: [3, 17, 95, 68], title: "Urlaub beantragen", text: "Art, von, bis, an die Leitung senden. Nach der Genehmigung steht der Urlaub automatisch im Plan.", en: ["Requesting leave", "Choose the type and dates and send the request to management. Once approved, the leave appears in the schedule automatically."] },
      { img: "app-zeiten", phone: true, box: [2, 5, 62, 16], title: "Das eigene Zeitkonto", text: "Plus- und Minusstunden sind immer aktuell. Jeder Tag lässt sich öffnen und bei Bedarf eine Korrektur beantragen.", en: ["Your own time account", "Overtime and undertime are always up to date. Any day can be opened, and a correction can be requested if necessary."] },
      { img: "tour-app-wuensche", lang: true, phone: true, box: [3.3, 12.9, 96.7, 55.4], title: "Wünsche für den Plan", text: "Freie Tage oder Wunschschichten trägt jede Person selbst ein. Die Leitung entscheidet, und die Antwort steht gleich in der App.", en: ["Wishes for the schedule", "Everyone enters days off or preferred shifts themselves. Management decides, and the answer appears right in the app."] },
    ],
  },
  {
    key: "stempeln", title: "Stempeln", who: "am Eingang", en: ["Clocking in", "at the entrance"],
    steps: [
      { img: "terminal", phone: false, box: [21, 31, 78, 48], title: "Kommen oder Gehen", text: "Am Tablet im Eingang zuerst die Richtung wählen.", en: ["In or out", "On the tablet at the entrance, first choose the direction."] },
      { img: "terminal-qr", phone: false, box: [32, 56, 68, 100], title: "Handy oder Chip", text: "Dann den QR-Code mit der App scannen oder den Chip an den Leser halten. Auf Wunsch geht es auch nur mit PIN.", en: ["Phone or chip card", "Then scan the QR code with the app or hold the chip card to the reader. A PIN alone can also be used if you prefer."] },
      { img: "app-ok", phone: true, box: [2, 38, 98, 66], title: "Sofort bestätigt", text: "Grün heißt eingestempelt. Die Uhrzeit kommt vom Server, gestempelte Zeiten bleiben unverändert.", en: ["Confirmed instantly", "Green means clocked in. The time comes from the server, and recorded times cannot be altered."] },
      { img: "tour-stp-anwesenheit", lang: true, phone: false, box: [1.8, 26.0, 98.2, 48.3], title: "Wer ist heute da?", text: "„Anwesenheit“ zeigt, wer gerade da ist, was geprüft werden muss und welche Korrekturen offen sind. Sie entscheiden mit einem Klick.", en: ["Who is here today?", "“Attendance” shows who is here right now, what needs checking, and which corrections are open. You decide with one click."] },
    ],
  },
  {
    key: "zettel", title: "Stundenzettel", who: "zum Monatsende", en: ["Timesheets", "at the end of the month"],
    steps: [
      { img: "stundenzettel-start", phone: false, box: [0, 8, 62, 38], title: "Monat wählen, drucken", text: "Für alle oder eine Person. Im Druckfenster als PDF speichern und an die Lohnbuchhaltung schicken.", en: ["Choose the month and print", "For everyone or for one person. Save as a PDF in the print window and send it to payroll."] },
      { img: "stundenzettel", phone: false, box: [0, 6, 100, 16], title: "Alles auf einen Blick", text: "Zeitkonto, Urlaub, Krankheit und Zuschlagsstunden stehen oben auf jeder Seite, darunter jeder Tag des Monats.", en: ["Everything at a glance", "The time account, leave, sickness, and premium hours appear at the top of every page, followed by each day of the month."] },
      { img: "stundenzettel", phone: false, box: [0, 81, 100, 98], title: "Zuschläge mit Lohnart", text: "Nacht-, Sonntags- und Feiertagszuschläge samt Lohnart-Code, so wie die Lohnbuchhaltung sie braucht.", en: ["Premiums with wage codes", "Night, Sunday, and public-holiday premiums, including the wage-type code, exactly as payroll needs them."] },
    ],
  },
];
const UI = {
  de: { chapters: "Kapitel", step: (c, a, b) => `${c}, Schritt ${a} von ${b}`, back: "Zurück", next: "Weiter", pause: "Pause", play: "Abspielen", all: "Alle Schritte" },
  en: { chapters: "Chapters", step: (c, a, b) => `${c}, step ${a} of ${b}`, back: "Back", next: "Next", pause: "Pause", play: "Play", all: "All steps" },
};
const SCL = {
  de: { aria: "Beispielansicht: Schichten, Öffnungstage und Wochenplan einer Arztpraxis", shifts: "Schichten", add: "+ Schicht hinzufügen", open: "Öffnungstage", per: "Personen je Schicht", firm: "Praxis Dr. Muster", tag: "Beispielansicht", names: ["Vormittag", "Nachmittag", "Samstag"], days: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] },
  en: { aria: "Sample view: shifts, opening days, and weekly schedule of a medical practice", shifts: "Shifts", add: "+ Add shift", open: "Opening days", per: "People per shift", firm: "Dr. Muster’s practice", tag: "Sample view", names: ["Morning", "Afternoon", "Saturday"], days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] },
};
// Beispielansicht für den allgemeinen Dienstplaner (Arztpraxis), gezeichnet statt fotografiert.
const SC = {
  shifts: [["Vormittag", "08:00 – 13:00", "#D6EAF8", "#0E5E8C"], ["Nachmittag", "13:30 – 18:30", "#D8F0E0", "#1E6B3E"], ["Samstag", "09:00 – 13:00", "#FBEACB", "#8A5A00"]],
  days: [["Mo", 1], ["Di", 1], ["Mi", 1], ["Do", 1], ["Fr", 1], ["Sa", 1], ["So", 0]],
  staff: [["Lena", "V V N V - S"], ["Murat", "N N V - V -"], ["Sofia", "V - V N N -"], ["Jonas", "- V N V V S"]],
};
export function SceneAllgemein({ lang }) {
  const W = SCL[lang];
  const chip = (k) => (k === "V" ? SC.shifts[0] : k === "N" ? SC.shifts[1] : k === "S" ? SC.shifts[2] : null);
  return (
    <div className="dt-scene" role="img" aria-label={W.aria}>
      <div className="dt-sc-col" style={{ left: "3%", top: "4%", width: "44%" }}>
        <div className="dt-sc-h">{W.shifts}</div>
        {SC.shifts.map(([n, t, bg, fg], k) => (
          <div key={n} className="dt-sc-row"><i style={{ background: bg, borderColor: fg }} /><span className="dt-sc-in">{W.names[k]}</span><span className="dt-sc-in dt-sc-t">{t}</span></div>
        ))}
        <div className="dt-sc-add">{W.add}</div>
      </div>
      <div className="dt-sc-col" style={{ left: "53%", top: "4%", width: "44%" }}>
        <div className="dt-sc-h">{W.open}</div>
        <div className="dt-sc-days">{SC.days.map(([d, on], k) => <span key={d} className={on ? "dt-on" : "dt-off"}>{W.days[k]}</span>)}</div>
        <div className="dt-sc-h" style={{ marginTop: "1em" }}>{W.per}</div>
        {SC.shifts.map(([n], k) => <div key={n} className="dt-sc-row"><span className="dt-sc-lbl">{W.names[k]}</span><span className="dt-sc-in dt-sc-num">{[3, 2, 1][k]}</span></div>)}
      </div>
      <div className="dt-sc-grid" style={{ left: "3%", top: "52%", width: "94%" }}>
        <span className="dt-sc-gh">{W.firm}</span>{W.days.slice(0, 6).map((d) => <span key={d} className="dt-sc-gh">{d}</span>)}
        {SC.staff.map(([n, row]) => (
          <React.Fragment key={n}>
            <span className="dt-sc-name">{n}</span>
            {row.split(" ").map((k, i) => { const c = chip(k); return <span key={i} className="dt-sc-cell" style={c ? { background: c[2], color: c[3] } : { border: "1px dashed #E1E6EF" }}>{c ? W.names[SC.shifts.indexOf(c)].slice(0, 3) : ""}</span>; })}
          </React.Fragment>
        ))}
      </div>
      <span className="dt-sc-tag">{W.tag}</span>
    </div>
  );
}

const ALL = CHAPTERS.flatMap((c, ci) => c.steps.map((s, si) => ({ ...s, ci, si })));
const STEP_MS = 6500;

export const DT_CSS = `
.dt{--navy:#243B6B;--ink:#18233A;--muted:#56617A;--line:#DCE2EC;--now:#E3A72F}
.dt-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 18px}
.dt-tab{border:1.5px solid var(--line);background:#fff;color:var(--ink);border-radius:999px;padding:8px 14px;font:inherit;font-size:.95rem;cursor:pointer}
.dt-tab[aria-selected="true"]{background:var(--navy);border-color:var(--navy);color:#fff}
.dt-tab small{opacity:.75;margin-left:6px}
.dt-stage{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(260px,1fr);gap:28px;align-items:start}
.dt-shot{background:#E9EEF6;border:1px solid var(--line);border-radius:20px;padding:16px;display:flex;justify-content:center;align-items:center;min-height:420px}
.dt-frame{position:relative;overflow:hidden;border-radius:12px;line-height:0;max-width:100%}
.dt-frame.dt-phone{max-width:300px;border-radius:26px;border:8px solid #1B2433}
.dt-frame img{width:100%;height:auto;display:block;max-height:68vh;object-fit:contain}
.dt-frame img{animation:dt-in .45s ease both}
.dt-hl{position:absolute;border:3px solid var(--now);border-radius:10px;box-shadow:0 0 0 9999px rgba(15,25,45,.42);transition:left .55s cubic-bezier(.3,.7,.2,1),top .55s cubic-bezier(.3,.7,.2,1),width .55s cubic-bezier(.3,.7,.2,1),height .55s cubic-bezier(.3,.7,.2,1);pointer-events:none}
@keyframes dt-in{from{opacity:0}to{opacity:1}}
.dt-frame:has(.dt-scene){width:100%;max-width:820px}
.dt-scene{position:relative;width:100%;aspect-ratio:16/10;background:#fff;container-type:inline-size;line-height:1.25;color:#18233A}
.dt-scene>*{font-size:1.55cqw}
.dt-sc-col,.dt-sc-grid{position:absolute}
.dt-sc-h{font-weight:700;margin-bottom:.6em}
.dt-sc-row{display:flex;align-items:center;gap:.5em;margin-bottom:.4em}
.dt-sc-row i{width:1em;height:1em;border-radius:.25em;border:1.5px solid;flex:none}
.dt-sc-in{border:1px solid #C9D2E2;border-radius:.45em;padding:.25em .5em;flex:1;white-space:nowrap;overflow:hidden}
.dt-sc-t{font-family:ui-monospace,monospace;flex:1.2}
.dt-sc-num{flex:none;width:3em;text-align:center}
.dt-sc-lbl{flex:1}
.dt-sc-add{color:#0E5E8C;font-weight:700;margin-top:.3em}
.dt-sc-days{display:flex;gap:.35em;flex-wrap:wrap}
.dt-sc-days span{border-radius:.45em;padding:.3em .55em;font-weight:700}
.dt-on{background:#243B6B;color:#fff}.dt-off{background:#EEF1F6;color:#8A94A8;text-decoration:line-through}
.dt-sc-grid{display:grid;grid-template-columns:7.5em repeat(6,1fr);gap:.3em;align-items:center}
.dt-sc-gh{font-size:.85em;color:#56617A;text-align:center}.dt-sc-gh:first-child{text-align:left;font-weight:700;color:#18233A}
.dt-sc-name{font-weight:700;font-size:.9em}
.dt-sc-cell{height:2.1em;border-radius:.4em;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.8em}
.dt-scene>.dt-sc-tag{position:absolute;right:2%;top:2%;font-size:1.2cqw;color:#8A94A8}
.dt-side h2{font-family:var(--dg-display),system-ui,sans-serif;font-weight:700;font-size:1.7rem;letter-spacing:-.025em;line-height:1.15;margin:4px 0 10px;color:var(--ink)}
.dt-side p{margin:0 0 20px;color:#3A465E;font-size:1.06rem;line-height:1.6}
.dt-count{font-size:.92rem;color:var(--muted)}
.dt-ctrl{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.dt-btn{border:1.5px solid #AEBBD3;background:#fff;color:var(--ink);border-radius:12px;padding:11px 16px;font:inherit;font-weight:700;cursor:pointer}
.dt-btn:disabled{opacity:.45;cursor:not-allowed}
.dt-btn.dt-primary{background:var(--navy);border-color:var(--navy);color:#fff}
.dt-btn:active:not(:disabled){transform:translateY(1px)}
.dt-bar{height:4px;background:var(--line);border-radius:4px;overflow:hidden;margin:18px 0 6px}
.dt-bar i{display:block;height:100%;background:var(--navy);width:0}
.dt-bar i.dt-run{animation:dt-grow linear forwards}
@keyframes dt-grow{from{width:0}to{width:100%}}
.dt-dots{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px}
.dt-dot{width:10px;height:10px;border-radius:50%;border:0;background:var(--line);padding:0;cursor:pointer}
.dt-dot[aria-current="step"]{background:var(--navy)}
.dt :focus-visible{outline:3px solid var(--now);outline-offset:3px}
@media (prefers-reduced-motion:reduce){.dt-hl{transition:none}.dt-frame img{animation:none}}
@media (max-width:560px){.dt-tabs{flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px;margin-right:-22px}.dt-tab{white-space:nowrap;flex:none}.dt-tab small{display:none}}
@media (max-width:860px){.dt-stage{grid-template-columns:1fr}.dt-shot{min-height:0;padding:10px}.dt-frame.dt-phone{max-width:240px}}
`;

export default function DemoTour({ lang = "de" }) {
  const U = UI[lang === "en" ? "en" : "de"];
  const en = lang === "en";
  const ct = (c) => (en ? c.en[0] : c.title);
  const cw = (c) => (en ? c.en[1] : c.who);
  const st = (x) => (en ? x.en[0] : x.title);
  const sx = (x) => (en ? x.en[1] : x.text);
  const src = (x) => `/demo/${x.img}${x.lang ? (en ? "-en" : "-de") : ""}.webp`;
  const [idx, setIdx] = useState(() => { try { const h = window.location.hash.slice(1); const ci = CHAPTERS.findIndex((c) => c.key === h); if (ci >= 0) return ALL.findIndex((x) => x.ci === ci); } catch (e) { /* ignore */ } return 0; });
  const [playing, setPlaying] = useState(false);
  const timer = useRef(null);
  const step = ALL[idx];
  const chapter = CHAPTERS[step.ci];

  const go = useCallback((n) => setIdx(Math.max(0, Math.min(ALL.length - 1, n))), []);
  const stop = useCallback(() => setPlaying(false), []);

  // autoplay: next step every STEP_MS; stops at the end
  useEffect(() => {
    clearTimeout(timer.current);
    if (!playing) return;
    if (idx >= ALL.length - 1) { timer.current = setTimeout(() => setPlaying(false), STEP_MS); return; }
    timer.current = setTimeout(() => setIdx((i) => i + 1), STEP_MS);
    return () => clearTimeout(timer.current);
  }, [playing, idx]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.key === "ArrowRight") { stop(); go(idx + 1); }
      if (e.key === "ArrowLeft") { stop(); go(idx - 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [idx, go, stop]);

  // preload the next picture so the film runs smoothly
  useEffect(() => { const n = ALL[idx + 1]; if (n && n.img) { const im = new window.Image(); im.src = src(n); } }, [idx]); // eslint-disable-line react-hooks/exhaustive-deps

  const [l, t, r, b] = (en && step.boxEn) || step.box;
  const startOf = useMemo(() => CHAPTERS.map((c, ci) => ALL.findIndex((s) => s.ci === ci)), []);

  return (
    <div className="dt">
      <style dangerouslySetInnerHTML={{ __html: DT_CSS }} />
      <div className="dt-tabs" role="tablist" aria-label={U.chapters}>
        {CHAPTERS.map((c, ci) => (
          <button key={c.key} role="tab" aria-selected={ci === step.ci} className="dt-tab" onClick={() => { stop(); go(startOf[ci]); }}>
            {ct(c)}<small>{cw(c)}</small>
          </button>
        ))}
      </div>
      <div className="dt-stage">
        <div className="dt-shot">
          <div className={`dt-frame${step.phone ? " dt-phone" : ""}`}>
            {step.scene ? <SceneAllgemein lang={en ? "en" : "de"} /> : <img key={src(step)} src={src(step)} alt={`${ct(chapter)}: ${st(step)}`} />}
            <span className="dt-hl" aria-hidden="true" style={{ left: `${l}%`, top: `${t}%`, width: `${r - l}%`, height: `${b - t}%` }} />
          </div>
        </div>
        <div className="dt-side" aria-live="polite">
          <div className="dt-count">{U.step(ct(chapter), step.si + 1, chapter.steps.length)}</div>
          <h2>{st(step)}</h2>
          <p>{sx(step)}</p>
          <div className="dt-ctrl">
            <button className="dt-btn" onClick={() => { stop(); go(idx - 1); }} disabled={idx === 0}>{U.back}</button>
            <button className="dt-btn" onClick={() => { stop(); go(idx + 1); }} disabled={idx === ALL.length - 1}>{U.next}</button>
            <button className="dt-btn dt-primary" onClick={() => { if (playing) stop(); else { if (idx === ALL.length - 1) setIdx(0); setPlaying(true); } }} aria-pressed={playing}>
              {playing ? U.pause : U.play}
            </button>
          </div>
          <div className="dt-bar" aria-hidden="true"><i key={`${idx}-${playing}`} className={playing ? "dt-run" : ""} style={{ animationDuration: `${STEP_MS}ms` }} /></div>
          <div className="dt-dots" aria-label={U.all}>
            {ALL.map((s, k) => (
              <button key={k} className="dt-dot" aria-label={`${ct(CHAPTERS[s.ci])}: ${st(s)}`} aria-current={k === idx ? "step" : undefined} onClick={() => { stop(); go(k); }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
