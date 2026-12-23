// 21.12.2026: Welche Version läuft gerade auf dem Server? Die App vergleicht das mit ihrer eigenen
// (NEXT_PUBLIC_BUILD_ID aus next.config.js) und zeigt „Neue Version – Aktualisieren“, wenn sie veraltet ist.
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(JSON.stringify({ v: process.env.VERCEL_GIT_COMMIT_SHA || "" }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store, max-age=0" },
  });
}
