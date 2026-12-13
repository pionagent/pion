"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isCurrentPath, LINK_GROUPS, NAV, type NavLink } from "@/lib/site";
import { LAYOUT, LOGIN } from "@/lib/ui/strings";
import { applyTheme, useTheme } from "../theme-toggle";
import { Icon, type IconName } from "./icons";

// The icon rail on the left of every page, 1024px and wider (CSS hides it below; the Stage 17 header takes over
// there). Hovering the rail, focusing one of its links, or pressing the menu button opens a flyout next to it
// with every link, grouped like the footer. The flyout closes on Escape, a click outside, the pointer or the
// focus leaving the rail, and a route change.

const FLYOUT_ID = "rail-flyout";
const HOVER_OPEN_MS = 250;
const HOVER_CLOSE_MS = 200;

const RAIL_LINKS: { link: NavLink; icon: IconName }[] = [
  { link: NAV.check, icon: "search" },
  { link: NAV.launches, icon: "rocket" },
  { link: NAV.docs, icon: "book" },
  { link: NAV.method, icon: "list" },
  { link: NAV.forwardTest, icon: "flask" },
  { link: NAV.litepaper, icon: "document" },
  { link: NAV.faq, icon: "question" },
];

// The URL hash, so a home page section link ("/#launches") can be highlighted after it was followed.
function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = () => window.location.hash;

/** True when `href` is the page, or the home page section, being shown. */
function isCurrent(href: string, pathname: string, hash: string): boolean {
  const i = href.indexOf("#");
  if (i < 0) return isCurrentPath(href, pathname) && !(href === "/" && pathname === "/" && hash !== "");
  return pathname === href.slice(0, i) && hash === href.slice(i);
}

export default function SideRail({ showSignOut }: { showSignOut: boolean }) {
  return <SideRailView showSignOut={showSignOut} pathname={usePathname()} />;
}

export function SideRailView({ showSignOut, pathname }: { showSignOut: boolean; pathname: string }) {
  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  // Open for the page it was opened on, so a route change closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const theme = useTheme();

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const show = useCallback(() => setOpenOn(pathname), [pathname]);
  const hide = useCallback(() => setOpenOn(null), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const inside = rootRef.current?.contains(document.activeElement);
      hide();
      if (inside) buttonRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) hide();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, hide]);

  useEffect(() => clearTimer, []);

  const toDay = theme === "night";

  return (
    <div
      ref={rootRef}
      className={open ? "rail-root open" : "rail-root"}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        clearTimer();
        timer.current = setTimeout(show, HOVER_OPEN_MS);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        clearTimer();
        timer.current = setTimeout(hide, HOVER_CLOSE_MS);
      }}
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) hide();
      }}
    >
      <aside className="rail" aria-label="Site">
        <Link href="/" className="rail-logo" aria-label="Pion home">
          <Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />
        </Link>

        <button
          ref={buttonRef}
          type="button"
          className="rail-item rail-menu"
          aria-label={open ? LAYOUT.menu.close : LAYOUT.menu.open}
          aria-expanded={open}
          aria-controls={FLYOUT_ID}
          onClick={() => {
            clearTimer();
            if (open) hide();
            else show();
          }}
        >
          <span className="rail-chevron" aria-hidden="true" />
          <span className="rail-tip" aria-hidden="true">
            {open ? LAYOUT.menu.close : LAYOUT.menu.open}
          </span>
        </button>

        <nav className="rail-nav" aria-label={LAYOUT.nav.label}>
          {RAIL_LINKS.map(({ link, icon }) => {
            const current = isCurrent(link.href, pathname, hash);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={current ? "rail-item current" : "rail-item"}
                aria-label={link.label}
                aria-current={current ? "page" : undefined}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) show();
                }}
              >
                <Icon name={icon} />
                <span className="rail-tip" aria-hidden="true">
                  {link.label}
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="rail-bottom">
          <button
            type="button"
            className="rail-item"
            aria-label={toDay ? LAYOUT.theme.toDayLabel : LAYOUT.theme.toNightLabel}
            onClick={() => applyTheme(toDay ? "day" : "night")}
          >
            <Icon name={toDay ? "sun" : "moon"} />
            <span className="rail-tip" aria-hidden="true">
              {toDay ? LAYOUT.theme.toDay : LAYOUT.theme.toNight}
            </span>
          </button>
          {showSignOut && (
            <form method="post" action="/api/logout" className="rail-form">
              <button type="submit" className="rail-item" aria-label={LOGIN.signOut}>
                <Icon name="exit" />
                <span className="rail-tip" aria-hidden="true">
                  {LOGIN.signOut}
                </span>
              </button>
            </form>
          )}
        </div>
      </aside>

      <div id={FLYOUT_ID} className="rail-flyout" aria-hidden={!open}>
        <nav aria-label={LAYOUT.menu.label}>
          {LINK_GROUPS.map((group) => (
            <div className="flyout-group" key={group.title}>
              <p className="flyout-label">{group.title}</p>
              <ul>
                {group.links.map((l) => {
                  const current = isCurrent(l.href, pathname, hash);
                  return (
                    <li key={l.href}>
                      <Link
                        href={l.href}
                        className={current ? "current" : undefined}
                        aria-current={current ? "page" : undefined}
                        tabIndex={open ? undefined : -1}
                        onClick={hide}
                      >
                        {l.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>
    </div>
  );
}
