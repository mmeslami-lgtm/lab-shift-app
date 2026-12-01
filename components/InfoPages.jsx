"use client";

import React from "react";
import { SiteShell } from "./SiteChrome";
import DemoButton, { DemoForm } from "./DemoRequest";

// Über uns, Fragen (FAQ), Kontakt (25.11.2026). Deutsch / Englisch, gleicher Rahmen wie die Startseite.

const ICSS = `
.dg-blocks{display:grid;grid-template-columns:1fr 1fr;gap:20px}
.dg-block{background:#fff;border:1px solid var(--line);border-radius:20px;padding:26px;box-shadow:0 18px 36px -30px rgba(24,35,58,.5);position:relative;overflow:hidden}
.dg-block h2{font-family:var(--dg-display),system-ui,sans-serif;font-size:1.25rem;font-weight:700;margin:0 0 8px;letter-spacing:-.01em}
.dg-block p{margin:0;color:#3A465E}
.dg-ico{width:46px;height:46px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:22px;margin-bottom:14px;background:linear-gradient(135deg,#243B6B,#2BB3A3);box-shadow:0 12px 22px -10px rgba(36,59,107,.7);transform:rotate(-6deg)}
.dg-block:hover .dg-ico{transform:rotate(0) scale(1.06);transition:transform .3s ease}
.dg-about-hero{display:grid;grid-template-columns:1.15fr 1fr;gap:48px;align-items:center;padding:30px 0 50px}
.dg-about-hero .dg-lead{margin-bottom:0}
.dg-stats{display:grid;grid-template-columns:1fr 1fr;gap:16px;perspective:1200px}
.dg-stat{background:#fff;border:1px solid var(--line);border-radius:20px;padding:22px 22px 20px;box-shadow:0 22px 40px -30px rgba(24,35,58,.55);transform:rotateY(-8deg) rotateX(4deg);transition:transform .4s cubic-bezier(.2,.7,.2,1)}
.dg-stat:nth-child(2n){transform:rotateY(-8deg) rotateX(4deg) translateY(18px)}
.dg-stat:hover{transform:none}
.dg-stat b{display:block;font-family:var(--dg-display),system-ui,sans-serif;font-size:2.4rem;line-height:1;letter-spacing:-.03em;background:linear-gradient(90deg,#243B6B,#2BB3A3);-webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:8px}
.dg-stat span{color:#3A465E;font-size:.95rem}
.dg-values{display:grid;grid-template-columns:repeat(4,1fr);gap:0;background:#fff;border:1px solid var(--line);border-radius:22px;overflow:hidden;box-shadow:0 22px 44px -36px rgba(24,35,58,.55)}
.dg-value{padding:26px 24px;position:relative}
.dg-value+.dg-value{border-left:1px solid var(--line)}
.dg-value::before{content:"";position:absolute;left:24px;top:0;width:44px;height:4px;border-radius:0 0 4px 4px;background:linear-gradient(90deg,#243B6B,#2BB3A3)}
.dg-value h3{font-family:var(--dg-display),system-ui,sans-serif;font-size:1.15rem;font-weight:700;margin:6px 0 6px;color:var(--ink)}
.dg-value p{margin:0;color:#56617A;font-size:.95rem}
.dg-kick{display:block;font-size:.8rem;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:#1F8A80;margin-bottom:10px}
.dg-faq{max-width:820px}
.dg-faq-g{margin:0 0 36px;scroll-margin-top:24px}
.dg-faq-g h2{font-size:1.45rem;margin:0 0 14px}
.dg-faq-toc{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 30px}
.dg-faq-toc a{background:#fff;border:1px solid var(--line);border-radius:999px;padding:7px 14px;font-weight:600;font-size:.92rem;color:var(--ink);text-decoration:none}
.dg-faq-toc a:hover{border-color:#1F8A80;color:#1F8A80}
.dg-faq details{background:#fff;border:1px solid var(--line);border-radius:16px;margin:0 0 12px;box-shadow:0 12px 26px -24px rgba(24,35,58,.5)}
.dg-faq summary{cursor:pointer;list-style:none;padding:18px 54px 18px 22px;font-weight:700;font-size:1.06rem;position:relative}
.dg-faq summary::-webkit-details-marker{display:none}
.dg-faq summary::after{content:"+";position:absolute;right:20px;top:50%;width:28px;height:28px;margin-top:-14px;border-radius:50%;background:#EEF2F8;color:var(--navy);display:flex;align-items:center;justify-content:center;font-size:20px;transition:transform .25s ease}
.dg-faq details[open] summary::after{transform:rotate(45deg)}
.dg-faq details p{margin:0;padding:0 22px 20px;color:#3A465E}
.dg-faq details[open] p{animation:dg-pop .25s ease-out}
.dg-contact{display:grid;grid-template-columns:1fr 1.1fr;gap:28px;align-items:start}
.dg-mailcard{background:var(--navy);color:#fff;border-radius:24px;padding:32px;position:relative;overflow:hidden}
.dg-mailcard::after{content:"";position:absolute;width:260px;height:260px;right:-80px;bottom:-110px;border-radius:50%;background:rgba(43,179,163,.35);filter:blur(10px);animation:dg-drift 14s ease-in-out infinite}
.dg-mailcard h2{font-family:var(--dg-display),system-ui,sans-serif;font-weight:700;margin:0 0 8px;font-size:1.5rem;color:#fff}
.dg-mailcard p{margin:0 0 20px;color:#D5DDEE}
.dg-mailcard a.dg-big{display:inline-block;font-size:1.35rem;font-weight:800;color:#fff;text-decoration:none;border-bottom:2px solid rgba(255,255,255,.4);position:relative;z-index:1}
.dg-formcard{background:#fff;border:1px solid var(--line);border-radius:24px;padding:28px 24px;box-shadow:0 24px 44px -32px rgba(24,35,58,.55)}
@media (max-width:900px){.dg-about-hero{grid-template-columns:1fr;gap:30px}.dg-values{grid-template-columns:1fr 1fr}.dg-value:nth-child(3){border-left:0}.dg-value:nth-child(n+3){border-top:1px solid var(--line)}}
@media (max-width:820px){.dg-blocks,.dg-contact{grid-template-columns:1fr}}
@media (max-width:520px){.dg-values{grid-template-columns:1fr}.dg-value+.dg-value{border-left:0;border-top:1px solid var(--line)}.dg-stat,.dg-stat:nth-child(2n){transform:none}}
`;

const ABOUT = {
  de: {
    h1: "Über Dienstigo", lead: "Dienstigo ist eine Online-Software für Dienstplan, Zeiterfassung und Einsätze beim Kunden – entwickelt vom Team Dienstigo, aus dem Schichtdienst für den Schichtdienst.",
    kick: "Über uns", valuesH: "Wofür wir stehen",
    stats: [["5", "Produkte, einzeln oder zusammen"], ["2", "Sprachen: Deutsch und Englisch"], ["14", "Tage kostenlos testen"], ["1", "Anmeldung für alle Bereiche"]],
    values: [["Fair", "Schichten, Wochenenden und Nächte werden gerecht nach Vertrag und Wünschen verteilt."], ["Einfach", "Ohne Installation und ohne lange Schulung – im Browser und auf dem Handy."], ["Sicher", "Datenbank in Frankfurt am Main, die Daten jeder Firma strikt getrennt."], ["Zeitsparend", "Ein Klick statt Stunden mit Tabellen, Telefonaten und Zetteln."]],
    blocks: [
      ["🧪", "Entstanden im Schichtdienst", "Dienstigo wurde von jemandem entwickelt, der selbst im Labor Schichten arbeitet. Jede Funktion löst ein Problem, das im Alltag wirklich vorkommt – vom Nachtdienst bis zur kurzfristigen Krankmeldung."],
      ["🎯", "Unser Ziel", "Planung, die fair ist und Zeit spart: weniger Tabellen, weniger Telefonate und keine Diskussionen mehr darüber, wer schon wieder am Wochenende arbeitet."],
      ["✨", "Einfach statt kompliziert", "Dienstigo läuft im Browser und auf dem Handy, ohne Installation und ohne lange Schulung. Alles ist auf Deutsch und Englisch verfügbar."],
      ["🔒", "Ihre Daten sind sicher", "Die Datenbank liegt in Frankfurt am Main. Die Daten jeder Firma sind strikt getrennt, und jede Person sieht nur, was sie sehen darf."],
    ],
    teamH: "Das Team Dienstigo", teamP: "Wir sind ein kleines Team aus Entwicklung und Praxis. Rückmeldungen unserer Kunden fließen direkt in das Programm ein – schreiben Sie uns, was Ihnen fehlt.",
  },
  en: {
    h1: "About Dienstigo", lead: "Dienstigo is online software for shift planning, time tracking, and jobs at customers’ premises – developed by the Dienstigo team, from shift work for shift work.",
    kick: "About us", valuesH: "What we stand for",
    stats: [["5", "products, on their own or together"], ["2", "languages: German and English"], ["14", "days free of charge"], ["1", "sign-in for every area"]],
    values: [["Fair", "Shifts, weekends, and nights are distributed fairly according to contracts and wishes."], ["Simple", "No installation and no lengthy training – in the browser and on the phone."], ["Secure", "Database in Frankfurt am Main, with each company’s data kept strictly separate."], ["Time-saving", "One click instead of hours of spreadsheets, phone calls, and paperwork."]],
    blocks: [
      ["🧪", "Born in shift work", "Dienstigo was developed by someone who works shifts in a laboratory. Every feature solves a problem that genuinely arises in day-to-day work – from night shifts to last-minute sick calls."],
      ["🎯", "Our goal", "Planning that is fair and saves time: fewer spreadsheets, fewer phone calls, and no more arguments about who is working the weekend again."],
      ["✨", "Simple, not complicated", "Dienstigo runs in the browser and on the phone, with no installation and no lengthy training. Everything is available in German and English."],
      ["🔒", "Your data is secure", "The database is located in Frankfurt am Main, Germany. Each company’s data is kept strictly separate, and everyone sees only what they are permitted to see."],
    ],
    teamH: "The Dienstigo team", teamP: "We are a small team that combines software development with hands-on experience. Our customers’ feedback goes straight into the program – write to us and tell us what you are missing.",
  },
};

const FAQ = {
  de: {
    h1: "Häufige Fragen", lead: "Die wichtigsten Antworten auf einen Blick. Ihre Frage ist nicht dabei? Schreiben Sie uns an info@dienstigo.de",
    groups: [
      ["Allgemein", [
        ["Was kostet Dienstigo?", "Die ersten 14 Tage sind kostenlos und ohne Zahlungsdaten. Der Preis richtet sich danach, welche Produkte Sie nutzen. Schreiben Sie uns, und wir machen Ihnen ein Angebot."],
        ["Was passiert nach den 14 Tagen?", "Sie entscheiden, ob Sie weitermachen. Wenn Sie sich nicht melden, endet die Testphase einfach – es entstehen keine Kosten."],
        ["Muss ich etwas installieren?", "Nein. Dienstigo läuft im Browser auf Computer, Tablet und Handy. Die Mitarbeiter-App und der Lager-Scanner lassen sich wie eine App auf den Startbildschirm legen – ganz ohne App-Store."],
        ["Kann ich nur ein Produkt nutzen?", "Ja. Jedes Produkt funktioniert allein, zum Beispiel nur die Zeiterfassung, nur Touren oder nur die Lagerverwaltung. Weitere Produkte können Sie jederzeit dazunehmen."],
        ["Wie registriere ich meine Firma?", "Über „Jetzt registrieren“. Ihr Zugang wird sofort eingerichtet, und Sie erhalten gleich eine E-Mail mit dem Link und Ihrem Passwort."],
        ["Welche Sprachen gibt es?", "Deutsch und Englisch. Jede Person wählt ihre Sprache selbst."],
        ["Wer hilft mir am Anfang?", "Im Programm gibt es eine Schulung Schritt für Schritt. Für den Dienstplan, Touren und die Lagerverwaltung gibt es außerdem ausführliche Handbücher als PDF, die Sie auf der Startseite unter „Downloads“ finden. Bei Fragen erreichen Sie uns jederzeit per E-Mail."],
      ]],
      ["Dienstplan und Zeiterfassung", [
        ["Wie kommen meine Mitarbeitenden ins Programm?", "Sie legen jede Person einmal an und geben ihr einen Zugang. Die Anmeldung funktioniert mit E-Mail-Adresse oder Handynummer."],
        ["Eignet sich Dienstigo für mehrere Filialen?", "Ja. Im Dienstplan allgemein bekommt jede Filiale eigene Schichten und ein eigenes Team, alles in einem Plan. Mitarbeitende sehen in der App, in welcher Filiale sie arbeiten, und der Stundenzettel zeigt den Ort."],
        ["Werden Urlaub und Wünsche berücksichtigt?", "Ja. Genehmigter Urlaub steht automatisch im Plan, und Wünsche wie „an diesem Tag frei“ fließen in die Planung ein. Mitarbeitende stellen beides selbst in der App."],
        ["Was passiert, wenn jemand krank wird?", "Sie tragen die Krankmeldung ein, und Dienstigo schlägt passende Vertretungen vor – Personen, die frei sind und noch Stunden offen haben. Wer einspringt, wird auf dem Stundenzettel markiert."],
        ["Brauche ich ein Stempelgerät?", "Nicht unbedingt. Ein Tablet am Eingang genügt. Gestempelt wird per Handy mit QR-Code, mit Chip oder mit PIN. Wenn Sie möchten, können Mitarbeitende auch direkt mit dem Handy stempeln."],
        ["Kann jemand Stempelzeiten nachträglich ändern?", "Nicht unbemerkt. Die Uhrzeit kommt vom Server, und jede Korrektur braucht einen Grund und Ihre Zustimmung. Korrigierte Tage sind auf dem Stundenzettel markiert."],
        ["Was bekommt meine Lohnbuchhaltung?", "Am Monatsende drucken Sie die Stundenzettel für alle oder für eine Person als PDF – mit Zeitkonto, Urlaub, Krankheit sowie Nacht-, Sonntags- und Feiertagszuschlägen samt Lohnart-Code. Den Dienstplan gibt es zusätzlich als Excel-Datei."],
      ]],
      ["Touren", [
        ["Eignet sich Touren für einen ambulanten Pflegedienst?", "Ja. Mit der Branchenvorlage „Pflege & Betreuung“, die wir für Sie einstellen, heißen Kunden „Klienten“ und Aufträge „Einsätze“. Leistungen wie Grundpflege, Behandlungspflege, Hauswirtschaft und Betreuung legen Sie selbst an. Wer eine Leistung nur mit Qualifikation erbringen darf, legen Sie über Fähigkeiten fest."],
        ["Lassen sich feste Touren jede Woche wiederholen?", "Ja. Einsätze wiederholen sich jede Woche, alle zwei Wochen oder monatlich, an festen Wochentagen und auf Wunsch mit festem Team. Pausen, zum Beispiel bei einem Krankenhausaufenthalt, und Änderungen ab einem bestimmten Datum sind mit einem Klick erledigt."],
        ["Wie findet Touren das passende Personal?", "Dienstigo schlägt vor, wer passt: vom Klienten bevorzugt, in der Nähe des Startpunkts oder des vorherigen Einsatzes, fair nach Vertragsstunden und mit den nötigen Fähigkeiten. Die Entscheidung treffen immer Sie."],
        ["Was passiert, wenn eine Pflegekraft ausfällt?", "Der rote Kasten „Bitte prüfen“ zeigt sofort alle betroffenen Einsätze. Mit „Ersatz finden“ oder „Ersatz für alle Tage“ übernimmt eine Kollegin. Ist niemand frei, schlagen Sie einen neuen Termin vor und fragen den Klienten per WhatsApp."],
        ["Werden meine Mitarbeitenden geortet?", "Nein. Es gibt keine laufende Ortung. Das Team tippt vor Ort „Ich bin da“ und am Ende „Fertig“, und das Büro sieht diesen Stand live."],
      ]],
      ["Lagerverwaltung", [
        ["Welche Codes kann der Scanner lesen?", "Barcodes, QR-Codes und DataMatrix-Codes – mit der Handykamera oder mit einem Handscanner. Bei vielen Pharma-Codes übernimmt Dienstigo die Chargennummer und das Verfallsdatum direkt aus dem Code."],
        ["Was ist mit Artikeln ohne Barcode?", "Sie bekommen einen eigenen Code, den Sie als Etikett drucken, oder werden einfach in der Liste ausgewählt."],
        ["Kann ich Packungen und Einzelstücke getrennt zählen?", "Ja. Zum Beispiel „4 Box + 2 Vial“: Der Bestand zeigt beides, und Sie können auch einzelne Stücke entnehmen."],
        ["Wie werde ich an Nachbestellungen erinnert?", "Unter „Warnhinweise“ stehen alle Artikel unter der Mindestmenge, bald ablaufende und schon abgelaufene Ware. Bestellte Artikel sind markiert, damit niemand doppelt bestellt."],
        ["Gibt es Auswertungen zum Verbrauch?", "Ja. Die Statistik zeigt den Verbrauch für den ganzen Betrieb, je Untereinheit und je Artikel, mit der Reichweite in Tagen – als Excel-Datei oder als PDF mit Ihrem Briefkopf."],
      ]],
      ["Daten und Sicherheit", [
        ["Wo liegen meine Daten?", "In einer Datenbank in Frankfurt am Main. Die Daten werden verschlüsselt übertragen, und die Daten jeder Firma sind strikt voneinander getrennt."],
        ["Wer sieht was?", "Jede Person sieht nur, was zu ihrer Rolle gehört. Mitarbeitende sehen ihren eigenen Plan, ihre Einsätze und ihr Zeitkonto; Krankmeldungen sieht nur die Leitung."],
      ]],
    ],
  },
  en: {
    h1: "Frequently asked questions", lead: "The most important answers at a glance. Is your question missing? Write to us at info@dienstigo.de",
    groups: [
      ["General", [
        ["How much does Dienstigo cost?", "The first 14 days are free, with no payment details required. The price depends on which products you use. Write to us, and we will send you an offer."],
        ["What happens after the 14 days?", "You decide whether to continue. If you do not get in touch, the trial simply ends – there are no costs."],
        ["Do I need to install anything?", "No. Dienstigo runs in the browser on computers, tablets, and phones. The staff app and the inventory scanner can be added to the home screen like an app – no app store needed."],
        ["Can I use just one product?", "Yes. Each product works on its own – for example, only time tracking, only Dispatcher, or only Inventory. You can add more products at any time."],
        ["How do I register my company?", "Click “Register now”. Your account is set up immediately, and you will receive an email with the link and your password right away."],
        ["Which languages are available?", "German and English. Everyone chooses their own language."],
        ["Who helps me get started?", "The program includes step-by-step training. For the shift planner, Dispatcher, and Inventory, there are also detailed user guides as PDF files, which you will find under “Downloads” on the home page. If you have questions, you can reach us by email at any time."],
      ]],
      ["Shift planning and time tracking", [
        ["How do my employees get into the program?", "You add each person once and give them access. They sign in with their email address or mobile number."],
        ["Is Dienstigo suitable for several branches?", "Yes. In the General planner, each branch gets its own shifts and its own team, all in one schedule. Employees see in the app which branch they work at, and the timesheet shows the location."],
        ["Are leave and wishes taken into account?", "Yes. Approved leave appears in the schedule automatically, and wishes such as “day off on this date” are included in the planning. Employees submit both themselves in the app."],
        ["What happens if someone falls ill?", "You enter the sick note, and Dienstigo suggests suitable replacements – people who are free and still have hours available. Whoever steps in is marked on the timesheet."],
        ["Do I need a time clock?", "Not necessarily. A tablet at the entrance is enough. Employees clock in by phone with a QR code, with a chip card, or with a PIN. If you wish, employees can also clock in directly on their phones."],
        ["Can anyone change clock times afterwards?", "Not without it being noticed. The time comes from the server, and every correction needs a reason and your approval. Corrected days are marked on the timesheet."],
        ["What does my payroll office receive?", "At the end of the month, you print the timesheets for everyone or for one person as a PDF – with the time account, leave, sickness, and night, Sunday, and public-holiday premiums, including wage-type codes. The schedule is also available as an Excel file."],
      ]],
      ["Dispatcher", [
        ["Is Dispatcher suitable for a home care service?", "Yes. With the “Care & support” industry template, which we set up for you, customers are called “clients” and jobs are called “visits”. You set up services such as basic care, medical care, household help, and companionship yourself. Skills determine who may provide a service that requires a qualification."],
        ["Can fixed rounds repeat every week?", "Yes. Visits repeat every week, every two weeks, or every month, on fixed weekdays and, if you wish, with the same team. Pauses – for example during a hospital stay – and changes from a certain date take just one click."],
        ["How does Dispatcher find the right staff?", "Dienstigo suggests who fits best: preferred by the client, close to the starting point or the previous visit, fair according to contract hours, and with the necessary skills. You always make the final decision."],
        ["What happens if a carer is absent?", "The red “Please check” box immediately shows all affected visits. With “Find replacement” or “Replacement for all days”, a colleague takes over. If nobody is free, you suggest a new time and ask the client via WhatsApp."],
        ["Are my employees tracked?", "No. There is no continuous tracking. On site, the team taps “I’m here” and, at the end, “Finish”, and the office sees this status live."],
      ]],
      ["Inventory", [
        ["Which codes can the scanner read?", "Barcodes, QR codes, and DataMatrix codes – with the phone camera or with a hand scanner. For many pharma codes, Dienstigo takes the lot number and expiry date straight from the code."],
        ["What about items without a barcode?", "They get their own code, which you print as a label, or you simply pick them from the list."],
        ["Can I count packs and single pieces separately?", "Yes. For example, “4 Box + 2 Vial”: the stock shows both, and you can also withdraw single pieces."],
        ["How am I reminded to reorder?", "“Alerts” lists all items below the minimum stock, items that expire soon, and items that have already expired. Ordered items are marked so that nobody orders twice."],
        ["Are there usage reports?", "Yes. The statistics show usage for the whole business, per sub-unit, and per item, including how many days the stock will last – as an Excel file or as a PDF with your letterhead."],
      ]],
      ["Data and security", [
        ["Where is my data stored?", "In a database in Frankfurt am Main, Germany. Data is transmitted in encrypted form, and each company’s data is kept strictly separate."],
        ["Who can see what?", "Everyone sees only what belongs to their role. Employees see their own schedule, their visits, and their time account; only management sees sick notes."],
      ]],
    ],
  },
};

const CONTACT = {
  de: { h1: "Kontakt", lead: "Fragen, Wünsche oder eine persönliche Vorführung? Wir freuen uns auf Ihre Nachricht.", mailH: "Schreiben Sie uns", mailP: "Wir melden uns so bald wie möglich bei Ihnen.", formH: "Demo anfragen", regH: "Lieber gleich selbst ausprobieren?", reg: "Jetzt registrieren" },
  en: { h1: "Contact", lead: "Questions, requests, or a personal demonstration? We look forward to hearing from you.", mailH: "Write to us", mailP: "We will get back to you as soon as possible.", formH: "Request a demo", regH: "Prefer to try it yourself right away?", reg: "Register now" },
};

const END = {
  de: { h: "Überzeugen Sie sich selbst", p: "14 Tage kostenlos testen oder eine Vorführung anfragen.", reg: "Jetzt registrieren", demo: "Demo anfragen" },
  en: { h: "See it for yourself", p: "Try it free for 14 days or request a demonstration.", reg: "Register now", demo: "Request a demo" },
};

function End({ lang }) {
  const E = END[lang];
  return (
    <section className="dg-end" style={{ marginTop: 64 }}>
      <div><h2>{E.h}</h2><p>{E.p}</p></div>
      <div className="dg-cta"><a className="dg-btn dg-primary" href="/registrieren">{E.reg}</a><DemoButton className="dg-btn dg-ghost">{E.demo}</DemoButton></div>
    </section>
  );
}

export function AboutPage() {
  return (
    <SiteShell active="about">
      {(lang) => {
        const A = ABOUT[lang];
        return (
          <main>
            <style dangerouslySetInnerHTML={{ __html: ICSS }} />
            <section className="dg-about-hero">
              <div>
                <span className="dg-kick">{A.kick}</span>
                <h1 className="dg-h1">{A.h1}</h1>
                <p className="dg-lead">{A.lead}</p>
              </div>
              <div className="dg-stats">{A.stats.map(([n, t]) => <div key={t} className="dg-stat"><b>{n}</b><span>{t}</span></div>)}</div>
            </section>
            <div className="dg-blocks">
              {A.blocks.map(([i, t, p]) => <div key={t} className="dg-block"><div className="dg-ico" aria-hidden="true">{i}</div><h2>{t}</h2><p>{p}</p></div>)}
            </div>
            <section className="dg-sec" style={{ marginTop: 64 }}>
              <h2 className="dg-h2" style={{ marginBottom: 24 }}>{A.valuesH}</h2>
              <div className="dg-values">{A.values.map(([t, x]) => <div key={t} className="dg-value"><h3>{t}</h3><p>{x}</p></div>)}</div>
            </section>
            <section className="dg-sec">
              <div className="dg-origin" style={{ maxWidth: "44em" }}>
                <p>{A.teamH}</p>
                <p>{A.teamP} <a href="mailto:info@dienstigo.de" style={{ color: "#243B6B", fontWeight: 700 }}>info@dienstigo.de</a></p>
              </div>
            </section>
            <End lang={lang} />
          </main>
        );
      }}
    </SiteShell>
  );
}

export function FaqPage() {
  return (
    <SiteShell active="faq">
      {(lang) => {
        const F = FAQ[lang];
        return (
          <main>
            <style dangerouslySetInnerHTML={{ __html: ICSS }} />
            <section className="dg-page-h">
              <h1 className="dg-h1">{F.h1}</h1>
              <p className="dg-lead">{F.lead}</p>
            </section>
            <nav className="dg-faq-toc" aria-label={F.h1}>{F.groups.map(([g], i) => <a key={g} href={`#faq-${i}`}>{g}</a>)}</nav>
            <div className="dg-faq">
              {F.groups.map(([g, items], i) => (
                <section key={g} id={`faq-${i}`} className="dg-faq-g">
                  <h2 className="dg-h2">{g}</h2>
                  {items.map(([q, a], k) => <details key={q} open={i === 0 && k === 0 ? true : undefined}><summary>{q}</summary><p>{a}</p></details>)}
                </section>
              ))}
            </div>
            <End lang={lang} />
          </main>
        );
      }}
    </SiteShell>
  );
}

export function ContactPage() {
  return (
    <SiteShell active="contact">
      {(lang) => {
        const C = CONTACT[lang];
        return (
          <main>
            <style dangerouslySetInnerHTML={{ __html: ICSS }} />
            <section className="dg-page-h">
              <h1 className="dg-h1">{C.h1}</h1>
              <p className="dg-lead">{C.lead}</p>
            </section>
            <div className="dg-contact">
              <div>
                <div className="dg-mailcard">
                  <h2>{C.mailH}</h2>
                  <p>{C.mailP}</p>
                  <a className="dg-big" href="mailto:info@dienstigo.de">info@dienstigo.de</a>
                </div>
                <div className="dg-block" style={{ marginTop: 20 }}>
                  <h2>{C.regH}</h2>
                  <p style={{ marginBottom: 16 }}>{END[lang].p}</p>
                  <a className="dg-btn dg-primary" href="/registrieren">{C.reg}</a>
                </div>
              </div>
              <div className="dg-formcard">
                <DemoForm autoFocus={false} intro={<h2 style={{ fontFamily: "var(--dg-display),system-ui,sans-serif", fontSize: "1.4rem", fontWeight: 700, margin: "0 0 16px", color: "#243B6B" }}>{C.formH}</h2>} />
              </div>
            </div>
          </main>
        );
      }}
    </SiteShell>
  );
}
