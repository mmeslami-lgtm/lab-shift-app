import { supabaseAdmin } from "../../../../lib/supabaseAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Spesen: Beleg (Quittung, Rechnung) mit KI lesen (20.12.2026, Skript 95).
// POST { orgId, image: "data:image/jpeg;base64,…" } oder { orgId, images: [ … ] } (mehrere Seiten EINES Belegs:
// Vorder-/Rückseite, Formular über mehrere Blätter, langer Kassenbon in Teilen; höchstens 8) · Authorization: Bearer <login token>.
// Inhaber, Leitung, Büro (seit 21.12.2026 auch freigeschaltete Mitarbeitende, Skript 98) einer Firma mit „Spesen“ UND „KI-Belege“ (inv_docs_ai). Günstiges Modell; Tageslimit je Firma.
const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const MODEL = process.env.RECEIPT_MODEL || process.env.LABEL_MODEL || "claude-haiku-5-5";
const DAILY = Number(process.env.RECEIPT_DAILY_LIMIT || 200);
const KINDS = ["material", "food", "parking", "fuel", "travel", "other"];
const TOOL = {
  name: "beleg",
  description: "Gelesene Angaben des Belegs zurückgeben.",
  input_schema: {
    type: "object",
    properties: {
      amount: { type: ["number", "null"], description: "Gesamtbetrag (brutto, inkl. MwSt.), was bezahlt wurde, als Zahl (z. B. 23.9)" },
      currency: { type: ["string", "null"], description: "Währung als ISO-Code, z. B. EUR oder AED" },
      date: { type: ["string", "null"], description: "Datum des Belegs als YYYY-MM-DD" },
      merchant: { type: ["string", "null"], description: "Name des Geschäfts / Händlers, kurz" },
      kind: { type: "string", enum: KINDS, description: "Art des größten Teils: material = Material/Werkzeug/Büro, food = Essen/Getränke/Verpflegung (auch Frühstück im Hotel), parking = Parken, fuel = Tanken/Kraftstoff, travel = Bahn/Taxi/Hotelzimmer/Maut, other = sonst" },
      items: {
        type: "array",
        description: "Jede Position des Belegs einzeln, in der Reihenfolge wie gedruckt (Preis der Zeile inkl. MwSt.; Rabatte/Pfandrückgabe negativ). Leer, wenn keine Positionen lesbar sind.",
        items: {
          type: "object",
          properties: {
            text: { type: "string", description: "Text der Zeile, kurz (z. B. 'Super E10 32,5 l', 'Frühstück', 'Dübel 6mm')" },
            amount: { type: "number", description: "Betrag der Zeile" },
            kind: { type: "string", enum: KINDS },
          },
          required: ["text", "amount", "kind"],
        },
      },
      sure: { type: "boolean", description: "true nur, wenn Betrag und Datum eindeutig lesbar waren" },
    },
    required: ["amount", "currency", "date", "merchant", "kind", "items", "sure"],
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
  const list = Array.isArray(body.images) ? body.images.map(String) : [String(body.image || "")];
  const pics = list.map((img) => img.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/));
  if (!/^[0-9a-f-]{36}$/i.test(orgId) || !pics.length || pics.length > 8 || pics.some((x) => !x)) return json({ error: "Ungültige Anfrage" }, 400);
  if (pics.reduce((t, x) => t + x[2].length, 0) > 4_000_000) return json({ error: "Bilder zu groß – bitte weniger Seiten auf einmal" }, 400);
  const mem = await supabaseAdmin.from("memberships").select("role, staff_id").eq("user_id", u.data.user.id).eq("org_id", orgId).maybeSingle();
  if (!mem.data) return json({ error: "Kein Zugriff" }, 403);
  if (!["owner", "supervisor", "office"].includes(mem.data.role)) {
    // 21.12.2026 (Skript 98): Mitarbeitende, die Belege selbst einreichen dürfen (Funktion „spesen_mitarbeiter“ + in den Spesen-Einstellungen ausgewählt)
    const [feat, st] = await Promise.all([
      supabaseAdmin.from("org_features").select("enabled").eq("org_id", orgId).eq("feature", "spesen_mitarbeiter").maybeSingle(),
      supabaseAdmin.from("expense_settings").select("submitters").eq("org_id", orgId).maybeSingle(),
    ]);
    const ok = feat.data && feat.data.enabled && mem.data.staff_id && st.data && Array.isArray(st.data.submitters) && st.data.submitters.includes(mem.data.staff_id);
    if (!ok) return json({ error: "Kein Zugriff" }, 403);
  }
  for (const p of ["spesen", "inv_docs_ai"]) {
    const hp = await supabaseAdmin.rpc("has_product", { p_org: orgId, p_product: p });
    if (hp.error || hp.data !== true) return json({ error: "Beleg lesen ist in Ihrem Paket nicht enthalten" }, 403);
  }
  const left = await supabaseAdmin.rpc("expense_ai_count", { p_org: orgId, p_limit: DAILY });
  if (left.error || left.data < 0) return json({ error: "Tageslimit für das Beleg-Lesen erreicht – bitte manuell eintragen" }, 429);
  let out;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 2000, tools: [TOOL], tool_choice: { type: "tool", name: "beleg" },
        system: "Du liest auf dem Foto eines Kassenbons, einer Quittung, Rechnung oder eines Spesenformulars den bezahlten Gesamtbetrag, die Währung, das Datum und den Händler. Mehrere Bilder sind Seiten DESSELBEN Belegs (Vorder- und Rückseite, Fortsetzung, Teile eines langen Kassenbons) – zusammen lesen, nicht addieren. Nichts erfinden: unlesbar → null. Der Gesamtbetrag ist die Endsumme (SUMME, TOTAL, Gesamt, zu zahlen, Gesamtbetrag des Formulars), nicht eine einzelne Position, keine Zwischensumme und nicht das Rückgeld. Lies außerdem jede Position einzeln mit Betrag und ordne ihr eine Art zu (Summen, Zwischensummen, MwSt.-Zeilen, Zahlart und Rückgeld sind keine Positionen).",
        messages: [{ role: "user", content: [...pics.map((x) => ({ type: "image", source: { type: "base64", media_type: x[1], data: x[2] } })), { type: "text", text: pics.length > 1 ? `${pics.length} Seiten eines Belegs. Betrag, Datum, Händler?` : "Betrag, Datum, Händler?" }] }] }),
    });
    out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((out.error && out.error.message) || String(res.status));
  } catch (e) {
    console.error("spesen-beleg", String(e && e.message || e).slice(0, 300));
    return json({ error: "Der Beleg konnte gerade nicht gelesen werden – bitte manuell eintragen" }, 502);
  }
  const use = (out.content || []).find((c) => c.type === "tool_use");
  const r = (use && use.input) || {};
  const amount = typeof r.amount === "number" && isFinite(r.amount) && r.amount >= 0 && r.amount < 1000000 ? Math.round(r.amount * 100) / 100 : null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? r.date : null;
  const merchant = r.merchant ? String(r.merchant).trim().slice(0, 160) || null : null;
  const currency = /^[A-Z]{3}$/.test(String(r.currency || "")) ? r.currency : null;
  const kind = KINDS.includes(r.kind) ? r.kind : "other";
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, 80)
    .map((x) => ({ text: String((x && x.text) || "").trim().slice(0, 120), amount: Math.round(Number(x && x.amount) * 100) / 100, kind: KINDS.includes(x && x.kind) ? x.kind : "other" }))
    .filter((x) => x.text && Number.isFinite(x.amount) && Math.abs(x.amount) < 1000000);
  return json({ ok: true, amount, date, merchant, currency, kind, items, sure: !!r.sure });
}
