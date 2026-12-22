import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Krikbuzz Live · Real-Time Cricket Match Centre",
  description:
    "Sub-second live cricket scoreboard, sequence-replay ball commentary, over predictions, fan chat, and grounded AI Q&A.",
};

export const viewport: Viewport = {
  themeColor: "#090C10",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-stadium-bg font-sans text-slate-100">
        {children}
      </body>
    </html>
  );
}