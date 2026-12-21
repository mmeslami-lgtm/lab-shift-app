import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { assistantConfigured, callClaude, DAILY_LIMIT, runTool, searchKb, systemPrompt, TOOLS } from "../../../lib/assistant";
import { sendMail, smtpConfigured } from "../../../lib/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Dienstigo-Assistent (11.12.2026). Authorization: Bearer <login token>. Nur Inhaber, Leitung, Planer und Büro.
//   POST { action: "ask", orgId, area, lang, messages: [{ role: "user"|"assistant", content }] } → { text, support }
//   POST { action: "support", orgId, area, question, transcript } → Frage an die Plattform-Verwaltung („Support“)
//   POST { action: "seen", orgId }                                  → Antworten als gelesen markieren
//   GET  ?orgId=…                                                   → eigene Support-Fragen mit Antworten
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const LEADERS = ["owner", "supervisor", "planner", "office"];
const ROLE = { owner: "Inhaber", supervisor: "Leitung", planner: "Schichtplaner", office: "Büro" };
const SUPPORT_TO = process.env.CONTACT_TO || "info@dienstigo.de";

async function who(request, orgId) {
  const m = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return { err: json({ error: "Nicht angemeldet" }, 401) };
  const { data, error } = await supabaseAdmin.auth.getUser(m[1].trim());
  if (error || !data || !data.user) return { err: json({ error: "Nicht angemeldet" }, 401) };
  if (!/^[0-9a-f-]{36}$/i.test(String(orgId || ""))) return { err: json({ error: "Ungültige Firma" }, 400) };
  const mem = await supabaseAdmin.from("memberships").select("role, staff_id").eq("user_id", data.user.id).eq("org_id", orgId).maybeSingle();
  if (mem.error || !mem.data || !LEADERS.includes(mem.data.role)) return { err: json({ error: "Kein Zugriff" }, 403) };
  const org = await supabaseAdmin.from("organizations").select("name, active").eq("id", orgId).maybeSingle();
  if (!org.data || !org.data.active) return { err: json({ error: "Kein Zugriff" }, 403) };
  let name = null;
  if (mem.data.staff_id) { const s = await supabaseAdmin.from("staff").select("name").eq("id", mem.data.staff_id).maybeSingle(); name = s.data ? s.data.name : null; }
  return { user: data.user, role: mem.data.role, orgName: org.data.name, name };
}

const cleanMsgs = (list) => (Array.isArray(list) ? list : []).slice(-12)
  .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
  .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));

export async function GET(request) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Server nicht eingerichtet" }, 500);
  const orgId = new URL(request.url).searchParams.get("orgId");
  const w = await who(request, orgId); if (w.err) return w.err;
  const r = await supabaseAdmin.from("support_tickets").select("id, question, status, answer, answered_at, seen_at, created_at").eq("org_id", orgId).eq("user_id", w.user.id).order("created_at", { ascending: false }).limit(30);
  return json({ ready: assistantConfigured(), tickets: r.error ? [] : r.data });
}

export async function POST(request) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Server nicht eingerichtet" }, 500);
  let b; try { b = await request.json(); } catch (e) { return json({ error: "Ungültige Anfrage" }, 400); }
  const w = await who(request, b.orgId); if (w.err) return w.err;
  const lang = b.lang === "en" ? "en" : "de";
  const area = String(b.area || "").slice(0, 40);

  if (b.action === "seen") {
    await supabaseAdmin.from("support_tickets").update({ seen_at: new Date().toISOString() }).eq("org_id", b.orgId).eq("user_id", w.user.id).eq("status", "answered").is("seen_at", null);
    return json({ ok: true });
  }

  if (b.action === "support") {
    const question = String(b.question || "").trim().slice(0, 4000);
    if (!question) return json({ error: lang === "en" ? "Please enter a question." : "Bitte eine Frage eingeben." }, 400);
    const open = await supabaseAdmin.from("support_tickets").select("id", { count: "exact", head: true }).eq("org_id", b.orgId).eq("status", "open");
    if ((open.count || 0) >= 20) return json({ error: lang === "en" ? "There are already many open questions – please wait for an answer." : "Es sind schon viele Fragen offen – bitte auf eine Antwort warten." }, 429);
    const ins = await supabaseAdmin.from("support_tickets").insert({ org_id: b.orgId, user_id: w.user.id, user_email: w.user.email, user_name: w.name, area, question, transcript: cleanMsgs(b.transcript) }).select("id, created_at").single();
    if (ins.error) return json({ error: "Konnte nicht gespeichert werden." }, 500);
    if (smtpConfigured()) {
      try { await sendMail({ to: SUPPORT_TO, replyTo: w.user.email, subject: `Support-Frage: ${w.orgName}`, fromName: "Dienstigo Assistent",
        text: [`Firma:   ${w.orgName}`, `Person:  ${w.name || "–"} (${ROLE[w.role] || w.role}) · ${w.user.email}`, `Bereich: ${area || "–"}`, "", question, "", "Beantworten: Plattform-Verwaltung → Support"].join("\n") }); } catch (e) { /* Frage ist gespeichert */ }
    }
    return json({ ok: true, id: ins.data.id, created_at: ins.data.created_at });
  }

  if (b.action !== "ask") return json({ error: "Unbekannte Aktion" }, 400);
  const msgs = cleanMsgs(b.messages);
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") return json({ error: "Keine Frage" }, 400);
  if (!assistantConfigured()) return json({ text: lang === "en" ? "The assistant is not available yet. I can send your question to our support team." : "Der Assistent ist noch nicht verfügbar. Ich kann Ihre Frage an unseren Support senden.", support: true, offline: true });
  // Produkt „KI-Assistent“ (SQL 92); ohne Produkt bleibt nur der Support
  const hp = await supabaseAdmin.rpc("has_product", { p_org: b.orgId, p_product: "ai_assistant" });
  if (hp.error || hp.data !== true) return json({ text: lang === "en" ? "The assistant is not part of your plan. I can send your question to our support team." : "Der Assistent ist in Ihrem Paket nicht enthalten. Ich kann Ihre Frage an unseren Support senden.", support: true });
  // höchstens DAILY_LIMIT Fragen pro Person und Tag (Support zählt nicht)
  const okLimit = await supabaseAdmin.rpc("assistant_count_user", { p_user: w.user.id, p_org: b.orgId, p_limit: DAILY_LIMIT });
  if (okLimit.error || okLimit.data < 0) return json({ text: lang === "en" ? `You have reached today's limit of ${DAILY_LIMIT} questions. Questions to our support team are still possible – shall I send it?` : `Ihr Tageslimit von ${DAILY_LIMIT} Fragen ist erreicht. Fragen an unseren Support sind weiterhin möglich – soll ich sie senden?`, support: true, limit: true });

  const lastQ = msgs[msgs.length - 1].content;
  const system = systemPrompt({ orgName: w.orgName, role: ROLE[w.role] || w.role, area, lang, today: new Date().toISOString().slice(0, 10), kb: searchKb(lastQ + " " + area, lang) });
  const convo = msgs.map((m) => ({ role: m.role, content: m.content }));
  try {
    for (let step = 0; step < 5; step++) {
      const out = await callClaude({ system, messages: convo, tools: TOOLS });
      const uses = (out.content || []).filter((c) => c.type === "tool_use");
      if (out.stop_reason !== "tool_use" || !uses.length) {
        let text = (out.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
        const support = /\[SUPPORT\]\s*$/.test(text);
        text = text.replace(/\s*\[SUPPORT\]\s*$/, "").trim();
        return json({ text: text || (lang === "en" ? "Sorry, I have no answer." : "Dazu habe ich leider keine Antwort."), support });
      }
      convo.push({ role: "assistant", content: out.content });
      const results = [];
      for (const u of uses) {
        let r; try { r = await runTool(u.name, u.input, b.orgId, w.role); } catch (e) { r = { fehler: "Abfrage fehlgeschlagen" }; }
        results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(r).slice(0, 30000) });
      }
      convo.push({ role: "user", content: results });
    }
    return json({ text: lang === "en" ? "That took too many steps. Shall I send the question to support?" : "Das war zu aufwendig. Soll ich die Frage an den Support senden?", support: true });
  } catch (e) {
    console.error("assistant", String(e.message || e).slice(0, 300));
    return json({ text: lang === "en" ? "The assistant is not reachable right now. I can send your question to our support team." : "Der Assistent ist gerade nicht erreichbar. Ich kann Ihre Frage an unseren Support senden.", support: true }); /* Fehler nur im Server-Log */
  }
}
