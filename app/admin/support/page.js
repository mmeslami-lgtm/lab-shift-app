"use client";

import dynamic from "next/dynamic";

// Support der Plattform (11.12.2026): Fragen aus dem KI-Assistenten beantworten. Gleiche Anmeldung wie /admin.
const AdminDashboard = dynamic(() => import("../../../components/AdminDashboard"), { ssr: false });

export default function Page() {
  return <AdminDashboard view="support" />;
}
