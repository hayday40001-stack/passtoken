import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-sans-thai/400.css";
import "@fontsource/ibm-plex-sans-thai/500.css";
import "@fontsource/ibm-plex-sans-thai/600.css";
import "./globals.css";
import { AppRoot } from "@/components/app-root";
import { SwRegister } from "@/components/sw-register";

export const metadata: Metadata = {
  title: "ACCOUNT VAULT",
  description: "Encrypted ID & password vault",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Vault", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover",
  themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0d0e11" }, { media: "(prefers-color-scheme: light)", color: "#f6f7f9" }],
};

// Applies the saved theme before paint (non-secret preference only)
const themeScript = `try{var t=localStorage.getItem('av-theme')||'dark';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d)}catch(e){document.documentElement.classList.add('dark')}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="th" className="dark" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AppRoot>{children}</AppRoot>
        <SwRegister />
      </body>
    </html>
  );
}
