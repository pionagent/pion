import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { NEUTRAL_NOTE, SITE } from "@/lib/ui/strings";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: `${SITE.name}: ${SITE.tagline}`, template: `%s · ${SITE.name}` },
  description: SITE.description,
};

export const viewport: Viewport = {
  themeColor: "#05090b",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        <header className="site-header">
          <Link href="/" className="brand" aria-label="Pion home">
            <Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />
            <span>{SITE.name}</span>
          </Link>
          <nav className="site-nav" aria-label="Main">
            <Link href="/">Check a wallet</Link>
            <Link href="/method">Method</Link>
          </nav>
        </header>
        {children}
        <footer className="site-footer">
          <p>{NEUTRAL_NOTE}</p>
          <p style={{ marginTop: 6 }}>Read-only. Every number comes from the Elysium chain through Pion&apos;s own API.</p>
        </footer>
      </body>
    </html>
  );
}
