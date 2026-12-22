import type { Metadata, Viewport } from "next";
import { SITE_URL } from "@/lib/site";
import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { SITE } from "@/lib/ui/strings";
import BottomBar, { BottomBarView } from "@/app/explorer/bottom-bar";
import HashScroll from "@/app/explorer/hash-scroll";
import Reveal from "@/app/motion/reveal";
import ScrollEffects from "@/app/motion/scroll-effects";
import SideRail, { SideRailView } from "@/app/explorer/side-rail";
import StatusBar, { StatusBarView } from "@/app/explorer/status-bar";
import SiteFooter from "@/app/site-footer";
import SiteHeader from "@/app/site-header";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "@/app/globals.css";
import { isPublicSite } from "@/lib/public-site";
import { HTML_LANG, langOf, LANGS } from "@/lib/i18n/config";
import { makeT } from "@/lib/i18n/translate";
import { LangProvider } from "@/app/lang-provider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// One prerendered copy of every page per language; proxy.ts picks the copy from the language cookie.
export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const lang = langOf((await params).lang);
  const t = makeT(lang);
  const title = `${SITE.name}: ${t(SITE.tagline)}`;
  // The card shown when a link to Pion is shared (X, Telegram, Discord): public/og/<lang>.jpg, 1200 x 630.
  const image = { url: `/og/${lang}.jpg`, width: 1200, height: 630, alt: title };
  return {
    ...baseMetadata,
    title: { default: title, template: `%s · ${SITE.name}` },
    description: t(SITE.description),
    openGraph: { type: "website", siteName: SITE.name, title, description: t(SITE.description), images: [image] },
    twitter: { card: "summary_large_image", title, description: t(SITE.description), images: [image] },
  };
}

const baseMetadata: Metadata = {
  // Absolute addresses for the share card and other metadata links.
  metadataBase: new URL(SITE_URL),
  icons: { icon: "/icon.svg" },
  // A private Pion asks search engines not to index or follow it (also sent as X-Robots-Tag and in robots.txt).
  // A public one (PION_PUBLIC, lib/public-site.ts) may be indexed.
  robots: isPublicSite() ? { index: true, follow: true } : { index: false, follow: false, googleBot: { index: false, follow: false } },
};

// The sign-out button only makes sense when the access gate can be on: in production, or locally with a
// password set (see lib/auth/gate.ts). Plain `npm run dev` without a password has no gate and no button, and
// neither has a public site (nobody signs in there).
const showSignOut = !isPublicSite() && (process.env.NODE_ENV === "production" || Boolean(process.env.PION_ACCESS_PASSWORD?.trim()));

export const viewport: Viewport = {
  themeColor: "#0e0e0e",
  colorScheme: "dark",
  // Lets the bottom bar pad itself clear of the phone gesture area (env(safe-area-inset-bottom)).
  viewportFit: "cover",
};

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const lang = langOf((await params).lang);
  // The Pion logo and name, used unchanged in the header and the footer.
  const brand = (
    <Link href="/" className="brand" aria-label="Pion home">
      <Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />
      <Image src="/pion-logo-day.svg" alt="" width={22} height={32} unoptimized />
      <span>{SITE.name}</span>
    </Link>
  );
  return (
    // suppressHydrationWarning: the head script may add data-theme="day" before React hydrates.
    // data-scroll-behavior="smooth": Next.js turns smooth scrolling off during route changes (Next 16 opt-in).
    <html lang={HTML_LANG[lang]} className={`${geistSans.variable} ${geistMono.variable}`} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        {/* Applies the saved day/night choice before the first paint (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <LangProvider lang={lang}>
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
            <Suspense fallback={<StatusBarView state={{ kind: "loading" }} lang={lang} />}>
              <StatusBar lang={lang} />
            </Suspense>
            {/* Below 1024px: the logo and the day/night toggle (CSS hides it on wider screens, where the rail replaces it). */}
            <SiteHeader brand={brand} />
          </div>
          {children}
          <SiteFooter brand={brand} lang={lang} />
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
        </LangProvider>
      </body>
    </html>
  );
}
