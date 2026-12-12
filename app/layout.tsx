import type { Metadata } from "next";
import { Inter_Tight, Fraunces } from "next/font/google";
import "./globals.css";
import { PwaRegister } from "@/components/PwaRegister";

const inter = Inter_Tight({ subsets: ["latin"], variable: "--font-inter-tight", display: "swap" });
const fraunces = Fraunces({ subsets: ["latin"], weight: ["500"], variable: "--font-fraunces", display: "swap" });

export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" as const, themeColor: "#182b63" };
export const metadata: Metadata = {
  title: "opteva CRM",
  description: "Pipeline, contacts and conversations.",
  manifest: "/manifest.webmanifest",
  applicationName: "opteva CRM",
  appleWebApp: { capable: true, title: "opteva", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable}`}>
      <body>{children}<PwaRegister /></body>
    </html>
  );
}
