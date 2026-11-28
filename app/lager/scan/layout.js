// Scanner-App (28.11.2026): eigenes „Zum Home-Bildschirm“ mit eigenem Symbol – öffnet direkt /lager/scan.
// Mitarbeitende können sie neben der Mitarbeiter-App auf dem Handy haben.
export const metadata = {
  title: "Lager scannen",
  description: "Entnahme und Wareneingang",
  manifest: "/manifest-scanner.webmanifest",
  appleWebApp: { capable: true, title: "Scanner", statusBarStyle: "default" },
  icons: { icon: "/icons/scan-192.png", apple: "/icons/scan-apple.png" },
};

export const viewport = { themeColor: "#0F716B", width: "device-width", initialScale: 1 };

export default function LagerScanLayout({ children }) {
  return children;
}
