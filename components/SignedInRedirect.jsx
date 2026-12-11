"use client";

import { useEffect } from "react";
import { supabase, supabaseConfigured } from "../lib/supabaseClient";
import { myAreas } from "../lib/homeRoute";

// On the public start page: whoever is already signed in goes straight to their own area
// (planner, employee app or admin), so employees and managers never see the product page.
export default function SignedInRedirect() {
  useEffect(() => {
    if (!supabaseConfigured) return;
    // 11.12.2026 (Wunsch): „← www.dienstigo.de“ auf /login führt mit ?web=1 hierher – dann die Website zeigen
    // und in diesem Tab nicht mehr umleiten (sonst landet man sofort wieder auf der Bereichsauswahl).
    try {
      if (new URLSearchParams(window.location.search).get("web") === "1") {
        sessionStorage.setItem("dg-web", "1");
        const u = new URL(window.location.href); u.searchParams.delete("web"); window.history.replaceState(null, "", u);
      }
      if (sessionStorage.getItem("dg-web") === "1") return;
    } catch (e) { /* ohne sessionStorage: wie bisher */ }
    let cancelled = false;
    supabase.auth.getSession().then(async ({ data }) => {
      if (cancelled || !data.session) return;
      // 25.11.2026: mehrere Bereiche → immer die Auswahl auf /login; nur ein Bereich → direkt dorthin
      const list = await myAreas(supabase, data.session.user.id);
      const to = list.length > 1 ? "/login" : list[0] || "/profil";
      if (!cancelled) window.location.replace(to);
    });
    return () => { cancelled = true; };
  }, []);
  return null;
}
