import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { LAYOUT, LOGIN, SITE } from "@/lib/ui/strings";
import ThemeToggle, { THEME_INIT_SCRIPT } from "./theme-toggle";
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
  themeColor: "#060b0a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the head script may add data-theme="day" before React hydrates.
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* Applies the saved day/night choice before the first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        {/* Decorative chessboard behind every page: CSS only, no images, ignored by pointers and screen readers. */}
        <div className="bg-layer" aria-hidden="true">
          <div className="bg-stage">
            <div className="board" />
          </div>
        </div>
        <div className="site">
          <header className="site-header">
            <div className="wrap header-inner">
              <Link href="/" className="brand" aria-label="Pion home">
                <Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />
                <span>{SITE.name}</span>
              </Link>
              <nav className="site-nav" aria-label="Main">
                <Link href="/" className="nav-pill">
                  {LAYOUT.nav.check}
                </Link>
                <Link href="/method">{LAYOUT.nav.method}</Link>
                <ThemeToggle />
                {showSignOut && (
                  <form className="sign-out" method="post" action="/api/logout">
                    <button type="submit">{LOGIN.signOut}</button>
                  </form>
                )}
              </nav>
            </div>
          </header>
          {children}
          <footer className="site-footer">
            <div className="wrap">
              <p>{LAYOUT.footerSource}</p>
              <p className="footer-note">{LAYOUT.footerNote}</p>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
