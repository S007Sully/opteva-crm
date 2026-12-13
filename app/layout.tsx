import type { Metadata } from "next";
import { brand, brandVars } from "@/lib/brand";
import { Inter_Tight, Fraunces } from "next/font/google";
import "./globals.css";

const inter = Inter_Tight({ subsets: ["latin"], variable: "--font-inter-tight", display: "swap" });
const fraunces = Fraunces({ subsets: ["latin"], weight: ["500"], variable: "--font-fraunces", display: "swap" });

export const viewport = { themeColor: brand.navy, width: "device-width", initialScale: 1, viewportFit: "cover" as const };
export const metadata: Metadata = { title: `${brand.name} CRM`, description: "Pipeline, contacts and conversations.", manifest: "/manifest.webmanifest", appleWebApp: { capable: true, title: brand.name } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable}`} style={brandVars}>
      <body>{children}</body>
    </html>
  );
}
