"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HEADER_LINKS, isCurrentPath, LINK_GROUPS } from "@/lib/site";
import { LAYOUT, LOGIN } from "@/lib/ui/strings";
import ThemeToggle from "./theme-toggle";

// The site header. Above 820px: brand on the left, inline links, theme toggle and Sign out on the right.
// At 820px and below: [menu button] [brand] on the left, the theme toggle on the right, and every link in a
// panel that opens under the header.
//
// The menu closes on a link click, Escape, a tap outside, a route change and when the window grows past
// 820px. While open, the page does not scroll, the first link has focus and Tab stays inside the menu; on
// close, focus goes back to the menu button.

const MENU_ID = "site-menu";
const DESKTOP_QUERY = "(min-width: 821px)";

function SignOut({ className }: { className: string }) {
  return (
    <form className={className} method="post" action="/api/logout">
      <button type="submit">{LOGIN.signOut}</button>
    </form>
  );
}

type HeaderProps = { brand: ReactNode; showSignOut: boolean };

/** The header for the current route. usePathname() needs a Suspense boundary on dynamic routes (see layout). */
export default function SiteHeader(props: HeaderProps) {
  return <HeaderView {...props} pathname={usePathname()} />;
}

/**
 * The header itself. pathname "" (the Suspense fallback in the static shell) marks no link as current; the
 * real header replaces it as soon as the route is known.
 */
export function HeaderView({ brand, showSignOut, pathname }: HeaderProps & { pathname: string }) {
  // The menu is open for the page it was opened on, so any route change closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = useCallback((returnFocus: boolean) => {
    setOpenOn(null);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const button = buttonRef.current;

    // Lock page scroll and focus the first link.
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel?.querySelector<HTMLElement>("a, button")?.focus();

    const focusables = () => [button, ...(panel?.querySelectorAll<HTMLElement>("a, button") ?? [])].filter((el): el is HTMLElement => Boolean(el));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
        return;
      }
      if (e.key !== "Tab") return;
      // Light focus trap: Tab wraps between the menu button and the menu items.
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel?.contains(t) || button?.contains(t)) return;
      close(false);
      // The browser moves focus for this tap after this handler runs. Unless the tap landed on another control,
      // give focus back to the menu button once that has happened.
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) button?.focus();
      });
    };
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const onResize = () => {
      if (desktop.matches) close(false);
    };

    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    desktop.addEventListener("change", onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      desktop.removeEventListener("change", onResize);
    };
  }, [open, close]);

  return (
    <header className="site-header">
      <div className="wrap header-inner">
        <div className="header-left">
          <button
            ref={buttonRef}
            type="button"
            className="menu-button"
            aria-label={open ? LAYOUT.menu.close : LAYOUT.menu.open}
            aria-expanded={open}
            aria-controls={MENU_ID}
            onClick={() => (open ? close(true) : setOpenOn(pathname))}
          >
            <span className="menu-lines" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          </button>
          {brand}
        </div>

        <nav className="site-nav" aria-label={LAYOUT.nav.label}>
          {HEADER_LINKS.map((l) => {
            const current = isCurrentPath(l.href, pathname);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={[l.href === "/" ? "nav-pill" : "", current ? "current" : ""].filter(Boolean).join(" ") || undefined}
                aria-current={current ? "page" : undefined}
              >
                {l.label}
              </Link>
            );
          })}
          <ThemeToggle />
          {showSignOut && <SignOut className="sign-out" />}
        </nav>

        <div className="header-toggle">
          <ThemeToggle />
        </div>
      </div>

      <div id={MENU_ID} ref={panelRef} className="menu-panel" hidden={!open}>
        <nav className="wrap menu-inner" aria-label={LAYOUT.menu.label}>
          {LINK_GROUPS.map((group) => (
            <div className="menu-group" key={group.title}>
              <p className="menu-group-label">{group.title}</p>
              {group.links.map((l) => {
                const current = isCurrentPath(l.href, pathname);
                return (
                  <Link
                    key={l.href}
                    href={l.href}
                    className={current ? "menu-link current" : "menu-link"}
                    aria-current={current ? "page" : undefined}
                    onClick={() => close(false)}
                  >
                    {l.label}
                  </Link>
                );
              })}
            </div>
          ))}
          <div className="menu-row">
            <span className="muted">{LAYOUT.menu.theme}</span>
            <ThemeToggle />
          </div>
          {showSignOut && <SignOut className="sign-out menu-sign-out" />}
        </nav>
      </div>
    </header>
  );
}
