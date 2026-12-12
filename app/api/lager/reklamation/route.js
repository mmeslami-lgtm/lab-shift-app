import { supabaseAdmin } from "../../../../lib/supabaseAdmin";
import { sendMail, smtpConfigured } from "../../../../lib/mailer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Reklamation per E-Mail an den Lieferanten (12.12.2026, Skript 87).
// POST { type?: "complaint" | "rfq" | "po", id, subject, text } – "po" (Skript 91) = Bestellung an den Lieferanten (id = inv_pos.id) – "rfq" (Skript 88) = Preisanfrage an einen Lieferanten (id = inv_rfq_offers.id) · Authorization: Bearer <login token>. Nur Inhaber, Leitung, Büro der Firma mit Lager.
// Empfänger ist immer die E-Mail-Adresse des Lieferanten aus der Datenbank (nicht aus dem Browser).
// Antworten gehen an die Person, die gesendet hat (Reply-To); sie bekommt eine Kopie.
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MANAGERS = ["owner", "supervisor", "office"];
const okMail = (s) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(String(s || "").trim());

export async function POST(request) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Server nicht eingerichtet" }, 500);
  if (!smtpConfigured()) return json({ error: "E-Mail-Versand ist nicht eingerichtet" }, 500);
  const m = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return json({ error: "Nicht angemeldet" }, 401);
  const u = await supabaseAdmin.auth.getUser(m[1].trim());
  if (u.error || !u.data || !u.data.user) return json({ error: "Nicht angemeldet" }, 401);
  const user = u.data.user;
  let body; try { body = await request.json(); } catch (e) { return json({ error: "Ungültige Anfrage" }, 400); }
  const id = String(body.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Ungültige Anfrage" }, 400);
  const isRfq = body.type === "rfq"; const isPo = body.type === "po"; const isFu = body.type === "followup"; // followup (Skript 93): id = Lieferant, pos = Bestellungen
  const table = isRfq ? "inv_rfq_offers" : isPo ? "inv_pos" : isFu ? "inv_suppliers" : "inv_complaints";
  const c = await supabaseAdmin.from(table).select(isRfq ? "id, org_id, supplier_id, rfq_id" : isPo ? "id, org_id, supplier_id, po_no, status" : isFu ? "id, org_id" : "id, org_id, supplier_id, ref_no, sent_at").eq("id", id).maybeSingle();
  if (!c.data) return json({ error: "Nicht gefunden" }, 404);
  if (isFu) { c.data.supplier_id = c.data.id; c.data.ref_no = ""; }
  const poIds = isFu ? (Array.isArray(body.pos) ? body.pos.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100) : []) : [];
  const mem = await supabaseAdmin.from("memberships").select("role").eq("user_id", user.id).eq("org_id", c.data.org_id).maybeSingle();
  if (!mem.data || !MANAGERS.includes(mem.data.role)) return json({ error: "Kein Zugriff" }, 403);
  const hp = await supabaseAdmin.rpc("has_product", { p_org: c.data.org_id, p_product: "inv_purchasing" });
  if (hp.error || hp.data !== true) return json({ error: "Einkauf ist in Ihrem Paket nicht enthalten" }, 403);
  const org = await supabaseAdmin.from("organizations").select("name, active").eq("id", c.data.org_id).maybeSingle();
  if (!org.data || !org.data.active) return json({ error: "Kein Zugriff" }, 403);
  const sup = await supabaseAdmin.from("inv_suppliers").select("name, email").eq("id", c.data.supplier_id).maybeSingle();
  if (!sup.data || !okMail(sup.data.email)) return json({ error: "Für diesen Lieferanten ist keine gültige E-Mail-Adresse eingetragen" }, 400);
  if (isRfq) { const q = await supabaseAdmin.from("inv_rfqs").select("ref_no").eq("id", c.data.rfq_id).maybeSingle(); c.data.ref_no = q.data ? q.data.ref_no : ""; }
  if (isPo) { if (c.data.status === "cancelled" || !c.data.supplier_id) return json({ error: "Diese Bestellung kann nicht gesendet werden" }, 400); c.data.ref_no = c.data.po_no; }
  const kindWord = isRfq ? "Preisanfrage" : isPo ? "Bestellung" : isFu ? "Nachfrage" : "Reklamation";
  const subject = String(body.subject || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200) || `${kindWord} ${c.data.ref_no}`;
  const text = String(body.text || "").trim().slice(0, 8000);
  if (!text) return json({ error: "Kein Text" }, 400);
  const replyTo = okMail(user.email) ? user.email : undefined;
  const fromName = `${org.data.name} (via Dienstigo)`.slice(0, 80);
  try {
    await sendMail({ to: sup.data.email.trim(), replyTo, subject, text, fromName });
  } catch (e) {
    console.error(isRfq ? "preisanfrage" : "reklamation", String(e && e.message || e).slice(0, 300));
    return json({ error: "E-Mail konnte nicht gesendet werden" }, 502);
  }
  if (replyTo) { // Kopie an die sendende Person
    try { await sendMail({ to: replyTo, subject: `Kopie: ${subject}`, text: `Diese ${kindWord} wurde an ${sup.data.name} <${sup.data.email.trim()}> gesendet.\n\n${text}`, fromName }); } catch (e) { /* Kopie ist nicht kritisch */ }
  }
  if (isFu) {
    if (poIds.length) { const ps = await supabaseAdmin.from("inv_pos").select("id, followup_count").in("id", poIds).eq("org_id", c.data.org_id); // ältere Köpfe haben den Lieferanten nur an der Position
      for (const p of ps.data || []) await supabaseAdmin.from("inv_pos").update({ followup_at: new Date().toISOString(), followup_count: (p.followup_count || 0) + 1 }).eq("id", p.id); }
    return json({ ok: true });
  }
  await supabaseAdmin.from(table).update({ sent_at: new Date().toISOString(), sent_to: sup.data.email.trim(), mail_subject: subject, mail_text: text }).eq("id", id);
  return json({ ok: true });
}
