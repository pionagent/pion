import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { LOGIN, SITE } from "@/lib/ui/strings";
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
  // Pion is private: no search engine should index or follow it (also sent as X-Robots-Tag and in robots.txt).
  robots: { index: false, follow: false, googleBot: { index: false, follow: false } },
};

// The sign-out button only makes sense when the access gate can be on: in production, or locally with a
// password set (see lib/auth/gate.ts). Plain `npm run dev` without a password has no gate and no button.
const showSignOut = process.env.NODE_ENV === "production" || Boolean(process.env.PION_ACCESS_PASSWORD?.trim());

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
            {showSignOut && (
              <form className="sign-out" method="post" action="/api/logout">
                <button type="submit">{LOGIN.signOut}</button>
              </form>
            )}
          </nav>
        </header>
        {children}
        <footer className="site-footer">
          <p>Read-only. Every number comes from the Elysium chain through Pion&apos;s own API.</p>
        </footer>
      </body>
    </html>
  );
}
