import { supabaseAdmin } from "../../../../lib/supabaseAdmin";
import { MODEL } from "../../../../lib/assistant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Lieferschein lesen (12.12.2026, Skript 90).
// POST { id } (inv_delivery_docs.id) · Authorization: Bearer <login token>. Nur Inhaber, Leitung, Büro der Firma.
// Die Dateien liegen im privaten Bucket „lieferscheine“. Die KI liest Lieferant, Lieferschein-Nr., Datum, Bestell-Nr. und Positionen
// und ordnet die Positionen – wenn sicher – den Artikeln der Firma zu. Ergebnis wird in inv_delivery_docs.ai gespeichert;
// gebucht wird erst, wenn ein Mensch im Programm bestätigt.
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MANAGERS = ["owner", "supervisor", "office"];
const DAILY = Number(process.env.LIEFERSCHEIN_DAILY_LIMIT || 150);
const MAX_BYTES = 24 * 1024 * 1024;

const TOOL = {
  name: "lieferschein",
  description: "Gelesene Daten des Lieferscheins zurückgeben.",
  input_schema: {
    type: "object",
    properties: {
      is_delivery_note: { type: "boolean", description: "false, wenn das Dokument kein Lieferschein ist (z. B. Rechnung, Foto ohne Text)" },
      supplier_id: { type: ["string", "null"], description: "id aus der Lieferantenliste, nur wenn sicher" },
      supplier_name: { type: ["string", "null"] },
      delivery_note_no: { type: ["string", "null"], description: "Lieferschein-Nummer genau wie gedruckt" },
      date: { type: ["string", "null"], description: "Lieferdatum YYYY-MM-DD" },
      order_refs: { type: "array", items: { type: "string" }, description: "Bestell-/Auftragsnummern, die auf dem Lieferschein stehen" },
      lines: {
        type: "array",
        items: {
          type: "object",
          properties: {
            text: { type: "string", description: "Artikelbezeichnung wie gedruckt" },
            art_no: { type: ["string", "null"] },
            qty: { type: ["number", "null"], description: "gelieferte Menge" },
            unit_text: { type: ["string", "null"], description: "Einheit wie gedruckt" },
            unit_kind: { type: "string", enum: ["pack", "content", "unknown"], description: "pack = Packung/Karton des Artikels, content = Einzelstück/Inhalt" },
            lot: { type: ["string", "null"] },
            expiry: { type: ["string", "null"], description: "Verfallsdatum YYYY-MM-DD" },
            item_id: { type: ["string", "null"], description: "id aus der Artikelliste, nur wenn sicher" },
            sure: { type: "boolean", description: "true nur, wenn Artikel und Menge eindeutig lesbar und zugeordnet sind" },
          },
          required: ["text", "qty", "unit_kind", "item_id", "sure"],
        },
      },
      remarks: { type: ["string", "null"], description: "kurzer Hinweis auf Deutsch, z. B. unleserliche Stellen" },
    },
    required: ["is_delivery_note", "lines"],
  },
};

const b64 = (buf) => Buffer.from(buf).toString("base64");

export async function POST(request) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Server nicht eingerichtet" }, 500);
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: "Lesen ist nicht eingerichtet" }, 500);
  const m = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return json({ error: "Nicht angemeldet" }, 401);
  const u = await supabaseAdmin.auth.getUser(m[1].trim());
  if (u.error || !u.data || !u.data.user) return json({ error: "Nicht angemeldet" }, 401);
  let body; try { body = await request.json(); } catch (e) { return json({ error: "Ungültige Anfrage" }, 400); }
  const id = String(body.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Ungültige Anfrage" }, 400);
  const doc = await supabaseAdmin.from("inv_delivery_docs").select("id, org_id, files, status").eq("id", id).maybeSingle();
  if (!doc.data) return json({ error: "Nicht gefunden" }, 404);
  const orgId = doc.data.org_id;
  const mem = await supabaseAdmin.from("memberships").select("role").eq("user_id", u.data.user.id).eq("org_id", orgId).maybeSingle();
  if (!mem.data || !MANAGERS.includes(mem.data.role)) return json({ error: "Kein Zugriff" }, 403);
  const org = await supabaseAdmin.from("organizations").select("name, active").eq("id", orgId).maybeSingle();
  if (!org.data || !org.data.active) return json({ error: "Kein Zugriff" }, 403);
  if (doc.data.status !== "draft") return json({ error: "Schon bestätigt" }, 400);
  const hp = await supabaseAdmin.rpc("has_product", { p_org: orgId, p_product: "inv_docs_ai" });
  if (hp.error || hp.data !== true) return json({ error: "Lieferschein-Scan (KI) ist in Ihrem Paket nicht enthalten" }, 403);
  const files = (doc.data.files || []).filter((p) => String(p).startsWith(`${orgId}/${id}/`)).slice(0, 12);
  if (!files.length) return json({ error: "Keine Datei" }, 400);
  const since = new Date(Date.now() - 86400000).toISOString();
  const used = await supabaseAdmin.from("inv_delivery_docs").select("id", { count: "exact", head: true }).eq("org_id", orgId).gte("ai_at", since);
  if ((used.count || 0) >= DAILY) return json({ error: "Tageslimit für das Lesen erreicht – bitte morgen weiter oder manuell eintragen" }, 429);

  // Dateien laden
  const content = []; let total = 0;
  for (const p of files) {
    const dl = await supabaseAdmin.storage.from("lieferscheine").download(p);
    if (dl.error || !dl.data) return json({ error: "Datei konnte nicht geladen werden" }, 500);
    const buf = await dl.data.arrayBuffer(); total += buf.byteLength;
    if (total > MAX_BYTES) return json({ error: "Dateien zu groß" }, 400);
    const low = p.toLowerCase();
    if (low.endsWith(".pdf")) content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(buf) } });
    else content.push({ type: "image", source: { type: "base64", media_type: low.endsWith(".png") ? "image/png" : low.endsWith(".webp") ? "image/webp" : "image/jpeg", data: b64(buf) } });
  }

  // Stammdaten der Firma zum Zuordnen (nur das Nötige)
  const [sups, items, links, orders] = await Promise.all([
    supabaseAdmin.from("inv_suppliers").select("id, name, customer_no").eq("org_id", orgId).is("archived_at", null).limit(300),
    supabaseAdmin.from("inv_items").select("id, name, code, unit_mode, pack_name, content_name, pack_size").eq("org_id", orgId).eq("active", true).limit(800),
    supabaseAdmin.from("inv_item_suppliers").select("item_id, supplier_id, order_no").eq("org_id", orgId).limit(2000),
    supabaseAdmin.from("inv_orders").select("order_no, item_id, supplier_id, qty").eq("org_id", orgId).is("closed_at", null).limit(300),
  ]);
  const artNo = new Map(); for (const l of links.data || []) if (l.order_no) artNo.set(l.item_id, [...(artNo.get(l.item_id) || []), l.order_no]);
  const itemList = (items.data || []).map((x) => [x.id, x.name, x.code || "", (artNo.get(x.id) || []).join("/"),
    x.unit_mode === "both" ? `${x.pack_name} à ${x.pack_size} ${x.content_name}` : x.unit_mode === "content" ? x.content_name : x.pack_name].join(" | ")).join("\n");
  const supList = (sups.data || []).map((x) => `${x.id} | ${x.name}${x.customer_no ? ` | Kd-Nr ${x.customer_no}` : ""}`).join("\n");
  const ordList = (orders.data || []).map((x) => `${x.order_no || "-"} | item ${x.item_id} | ${x.qty ?? "-"}`).join("\n");
  const system = [
    "Du liest Lieferscheine für die Lagerverwaltung einer Firma. Lies nur, was auf dem Dokument steht – nichts erfinden.",
    "Ordne Lieferant und Artikel nur zu, wenn es eindeutig ist (Artikelnummer des Lieferanten passt, oder Name klar gleich). Sonst null und sure=false.",
    "Mengen: unit_kind=pack, wenn die gelieferte Einheit der Packung des Artikels entspricht (Karton, Packung, Box, VE), content bei Einzelstücken.",
    "Daten im Format YYYY-MM-DD. Leere oder unleserliche Felder: null.",
    `Lieferanten (id | Name | Kundennummer):\n${supList || "-"}`,
    `Artikel (id | Name | interner Code | Art.-Nr. beim Lieferanten | Einheit):\n${itemList || "-"}`,
    `Offene Bestellungen (Bestell-Nr. | Artikel | Menge):\n${ordList || "-"}`,
  ].join("\n\n");

  let out;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 4000, system, tools: [TOOL], tool_choice: { type: "tool", name: "lieferschein" },
        messages: [{ role: "user", content: [...content, { type: "text", text: "Bitte diesen Lieferschein lesen." }] }] }),
    });
    out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((out.error && out.error.message) || String(res.status));
  } catch (e) {
    console.error("lieferschein", String(e && e.message || e).slice(0, 300));
    return json({ error: "Der Lieferschein konnte gerade nicht gelesen werden. Bitte später erneut oder manuell eintragen." }, 502);
  }
  const use = (out.content || []).find((c) => c.type === "tool_use");
  const ai = use && use.input ? use.input : { is_delivery_note: false, lines: [] };
  // Nur echte IDs der Firma durchlassen
  const supIds = new Set((sups.data || []).map((x) => x.id)); const itemIds = new Set((items.data || []).map((x) => x.id));
  if (ai.supplier_id && !supIds.has(ai.supplier_id)) ai.supplier_id = null;
  ai.lines = (Array.isArray(ai.lines) ? ai.lines : []).slice(0, 200).map((l) => ({ ...l, item_id: l.item_id && itemIds.has(l.item_id) ? l.item_id : null, sure: !!(l.sure && l.item_id && itemIds.has(l.item_id)) }));
  const okDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? s : null);
  ai.date = okDate(ai.date); ai.lines.forEach((l) => { l.expiry = okDate(l.expiry); });
  await supabaseAdmin.from("inv_delivery_docs").update({ ai, ai_at: new Date().toISOString() }).eq("id", id);
  return json({ ok: true, ai });
}
