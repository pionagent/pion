import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { SITE } from "@/lib/ui/strings";
import BottomBar, { BottomBarView } from "./explorer/bottom-bar";
import HashScroll from "./explorer/hash-scroll";
import Reveal from "./motion/reveal";
import ScrollEffects from "./motion/scroll-effects";
import SideRail, { SideRailView } from "./explorer/side-rail";
import StatusBar, { StatusBarView } from "./explorer/status-bar";
import SiteFooter from "./site-footer";
import SiteHeader from "./site-header";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "./globals.css";
import { isPublicSite } from "@/lib/public-site";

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
  // A private Pion asks search engines not to index or follow it (also sent as X-Robots-Tag and in robots.txt).
  // A public one (PION_PUBLIC, lib/public-site.ts) may be indexed.
  robots: isPublicSite() ? { index: true, follow: true } : { index: false, follow: false, googleBot: { index: false, follow: false } },
};

// The sign-out button only makes sense when the access gate can be on: in production, or locally with a
// password set (see lib/auth/gate.ts). Plain `npm run dev` without a password has no gate and no button, and
// neither has a public site (nobody signs in there).
const showSignOut = !isPublicSite() && (process.env.NODE_ENV === "production" || Boolean(process.env.PION_ACCESS_PASSWORD?.trim()));

export const viewport: Viewport = {
  themeColor: "#060b0a",
  colorScheme: "dark",
  // Lets the bottom bar pad itself clear of the phone gesture area (env(safe-area-inset-bottom)).
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  // The Pion logo and name, used unchanged in the header and the footer.
  const brand = (
    <Link href="/" className="brand" aria-label="Pion home">
      <Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />
      <span>{SITE.name}</span>
    </Link>
  );
  return (
    // suppressHydrationWarning: the head script may add data-theme="day" before React hydrates.
    // data-scroll-behavior="smooth": Next.js turns smooth scrolling off during route changes (Next 16 opt-in).
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`} data-scroll-behavior="smooth" suppressHydrationWarning>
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
        {/* Desktop (1024px and wider): the icon rail on the left; CSS hides it on smaller screens. */}
        <Suspense fallback={<SideRailView showSignOut={showSignOut} pathname="" />}>
          <SideRail showSignOut={showSignOut} />
        </Suspense>
        <div className="site">
          {/* The status bar and the phone header: pinned and compact while scrolling (app/motion/scroll-effects.tsx). */}
          <div className="top-chrome">
            {/* Network status on every page, from the shared 5-minute cache; streamed so nothing waits for it. */}
            <Suspense fallback={<StatusBarView state={{ kind: "loading" }} />}>
              <StatusBar />
            </Suspense>
            {/* Below 1024px: the logo and the day/night toggle (CSS hides it on wider screens, where the rail replaces it). */}
            <SiteHeader brand={brand} />
          </div>
          {children}
          <SiteFooter brand={brand} />
        </div>
        {/* Below 1024px: the bottom icon bar and its sheets (CSS hides them on wider screens). */}
        <Suspense fallback={<BottomBarView showSignOut={showSignOut} pathname="" />}>
          <BottomBar showSignOut={showSignOut} />
        </Suspense>
        {/* Lands same-site hash links (/#launches) on their target once the page has streamed in. */}
        <HashScroll />
        {/* Scroll animations: reveal on scroll, the compact header and the board's scroll drift (app/motion). */}
        <Reveal />
        <ScrollEffects />
      </body>
    </html>
  );
}
