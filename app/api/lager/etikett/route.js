import { supabaseAdmin } from "../../../../lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Lot und Verfallsdatum vom Etikett lesen (14.12.2026, Skript 94).
// POST { orgId, image: "data:image/jpeg;base64,…" } · Authorization: Bearer <login token>.
// Für alle Lager-Mitglieder der Firma mit Produkt „Lieferschein-Scan (KI)“. Kleines, günstiges Modell; Tageslimit je Firma.
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MODEL = process.env.LABEL_MODEL || "claude-haiku-5-5";
const DAILY = Number(process.env.LABEL_DAILY_LIMIT || 300);
const TOOL = {
  name: "etikett",
  description: "Gelesene Lot-Nummer und Verfallsdatum zurückgeben.",
  input_schema: {
    type: "object",
    properties: {
      lot: { type: ["string", "null"], description: "Lot/Charge/Batch genau wie gedruckt, ohne Vorsilbe wie 'L', 'LOT', 'Ch.-B.:' (z. B. 'L 592439' → '592439')" },
      expiry: { type: ["string", "null"], description: "Verfalls-/Mindesthaltbarkeitsdatum als YYYY-MM-DD. Nur Monat und Jahr → letzter Tag des Monats. Nicht das Herstelldatum." },
      sure: { type: "boolean", description: "true nur, wenn beides eindeutig lesbar war" },
    },
    required: ["lot", "expiry", "sure"],
  },
};

export async function POST(request) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.ANTHROPIC_API_KEY) return json({ error: "Nicht eingerichtet" }, 500);
  const m = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return json({ error: "Nicht angemeldet" }, 401);
  const u = await supabaseAdmin.auth.getUser(m[1].trim());
  if (u.error || !u.data || !u.data.user) return json({ error: "Nicht angemeldet" }, 401);
  let body; try { body = await request.json(); } catch (e) { return json({ error: "Ungültige Anfrage" }, 400); }
  const orgId = String(body.orgId || "");
  const img = String(body.image || "");
  const mm = img.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!/^[0-9a-f-]{36}$/i.test(orgId) || !mm) return json({ error: "Ungültige Anfrage" }, 400);
  if (mm[2].length > 2_000_000) return json({ error: "Bild zu groß" }, 400);
  const mem = await supabaseAdmin.from("memberships").select("role").eq("user_id", u.data.user.id).eq("org_id", orgId).maybeSingle();
  if (!mem.data) return json({ error: "Kein Zugriff" }, 403);
  for (const p of ["inventory", "inv_docs_ai"]) {
    const hp = await supabaseAdmin.rpc("has_product", { p_org: orgId, p_product: p });
    if (hp.error || hp.data !== true) return json({ error: "Etikett lesen ist in Ihrem Paket nicht enthalten" }, 403);
  }
  const left = await supabaseAdmin.rpc("inv_label_count", { p_org: orgId, p_limit: DAILY });
  if (left.error || left.data < 0) return json({ error: "Tageslimit für das Etikett-Lesen erreicht – bitte manuell eintragen" }, 429);
  let out;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 200, tools: [TOOL], tool_choice: { type: "tool", name: "etikett" },
        system: "Du liest auf einem Foto einer Packung (Etikett, Deckel, Boden) die Lot-/Chargennummer und das Verfalls- bzw. Mindesthaltbarkeitsdatum. Nichts erfinden: unlesbar → null. Uhrzeiten, Herstelldatum, Produktionscodes (z. B. 'HH4') und EAN-Nummern sind keine Lot.",
        messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: mm[1], data: mm[2] } }, { type: "text", text: "Lot und Verfallsdatum?" }] }] }),
    });
    out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((out.error && out.error.message) || String(res.status));
  } catch (e) {
    console.error("etikett", String(e && e.message || e).slice(0, 300));
    return json({ error: "Das Etikett konnte gerade nicht gelesen werden – bitte manuell eintragen" }, 502);
  }
  const use = (out.content || []).find((c) => c.type === "tool_use");
  const r = (use && use.input) || {};
  const lot = r.lot ? String(r.lot).replace(/^(lot|ch\.?-?b\.?|charge|batch)[\s:.-]+|^l\s+/i, "").trim().slice(0, 40) || null : null;
  const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(r.expiry || "")) ? r.expiry : null;
  return json({ ok: true, lot, expiry, sure: !!r.sure });
}
