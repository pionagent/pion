"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type MouseEvent } from "react";
import { activeBarItem, BAR_ITEMS, BAR_SHEETS, isRailLinkCurrent, type BarItemId, type BarSheetId } from "@/lib/rail";
import { LAYOUT, LOGIN } from "@/lib/ui/strings";
import { useT } from "../lang-provider";
import { applyTheme, useTheme } from "../theme-toggle";
import BottomSheet from "./bottom-sheet";
import { Icon, type IconName } from "./icons";
import { LOCATION_EVENT, readHomeSection, subscribeHomeSection } from "./home-section";
import { announceLocation, readHash, subscribeHash } from "./side-rail";

// The bottom icon bar on phones and tablets (below 1024px; CSS hides it on wider screens, where the left rail
// takes over). Five items from lib/rail.ts: Home, Check and Launches are links; Learn and More open a sheet
// (./bottom-sheet.tsx). Check on the home page focuses the address input instead of reloading the page.
// The bar hides while a text field has focus, so the on-screen keyboard never pushes it over the input.
//
// A sheet closes on a link tap, the backdrop, Escape, a route change, a second tap on its bar item and the
// window growing to 1024px or wider.

const ICONS: Record<BarItemId, IconName> = {
  home: "home",
  check: "search",
  launches: "rocket",
  learn: "book",
  more: "grid",
};

const sheetId = (id: BarSheetId) => `bar-sheet-${id}`;
/** The bar item that opens a sheet. */
const triggerOf = (id: BarSheetId) => document.querySelector<HTMLElement>(`.bottom-bar [aria-controls="${sheetId(id)}"]`);

const NOT_TEXT = ["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"];

/** True for an element the on-screen keyboard types into: a text-like input, a textarea or editable content. */
export function isTextEntry(el: Element | null): boolean {
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  return !NOT_TEXT.includes(((el as HTMLInputElement).type || "text").toLowerCase());
}

function subscribeFocus(onChange: () => void) {
  // On focusout the next element may not have focus yet: read again once it has.
  const later = () => setTimeout(onChange, 0);
  document.addEventListener("focusin", onChange);
  document.addEventListener("focusout", later);
  return () => {
    document.removeEventListener("focusin", onChange);
    document.removeEventListener("focusout", later);
  };
}
const typingNow = () => isTextEntry(document.activeElement);

export default function BottomBar({ showSignOut }: { showSignOut: boolean }) {
  return <BottomBarView showSignOut={showSignOut} pathname={usePathname()} />;
}

/** The bar itself. pathname "" (the Suspense fallback in the static shell) marks no item as active. */
export function BottomBarView({ showSignOut, pathname }: { showSignOut: boolean; pathname: string }) {
  const t = useT();
  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  const homeSection = useSyncExternalStore(subscribeHomeSection, readHomeSection, () => null);
  const typing = useSyncExternalStore(subscribeFocus, typingNow, () => false);
  const theme = useTheme();
  // The open sheet, tied to the page it was opened on, so a route change closes it without an effect.
  const [state, setState] = useState<{ sheet: BarSheetId; path: string } | null>(null);
  const openSheet = state && state.path === pathname ? state.sheet : null;
  const active = activeBarItem(pathname, hash, homeSection);

  // After a route change the URL (and its hash) is final by the time effects run: re-read the hash then.
  useEffect(() => {
    window.dispatchEvent(new Event(LOCATION_EVENT));
  }, [pathname]);

  // Stable callbacks per sheet, so an open sheet does not re-run its focus handling on every render.
  const handlers = useMemo(() => {
    const make = (id: BarSheetId) => ({
      onClose: (returnFocus: boolean) => {
        setState(null);
        if (returnFocus) triggerOf(id)?.focus();
      },
      trigger: () => triggerOf(id),
    });
    return { learn: make("learn"), more: make("more") };
  }, []);

  const closeAll = useCallback(() => setState(null), []);

  // Check on the home page: focus the address input (and drop a #launches hash) instead of navigating.
  const onCheck = (e: MouseEvent<HTMLAnchorElement>) => {
    closeAll();
    if (pathname !== "/") return;
    const input = document.querySelector<HTMLInputElement>('.address-form input[name="address"]');
    if (!input) return;
    e.preventDefault();
    if (window.location.hash) {
      window.history.replaceState(window.history.state, "", "/");
      window.dispatchEvent(new Event(LOCATION_EVENT));
    }
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center" });
  };

  const toDay = theme === "night";

  return (
    <>
      <nav className={typing ? "bottom-bar typing" : "bottom-bar"} aria-label={t(LAYOUT.nav.label)}>
        {BAR_ITEMS.map((item) => {
          const isActive = active === item.id;
          const content = (
            <>
              <Icon name={ICONS[item.id]} size={24} />
              <span className="bar-label">{t(item.label)}</span>
            </>
          );
          if (item.sheet) {
            const id = item.sheet;
            const open = openSheet === id;
            return (
              <button
                key={item.id}
                type="button"
                className={["bar-item", isActive ? "current" : "", open ? "showing" : ""].filter(Boolean).join(" ")}
                aria-label={t(item.label)}
                aria-current={isActive ? "true" : undefined}
                aria-expanded={open}
                aria-controls={sheetId(id)}
                data-item={item.id}
                onClick={() => (open ? handlers[id].onClose(false) : setState({ sheet: id, path: pathname }))}
              >
                {content}
              </button>
            );
          }
          return (
            <Link
              key={item.id}
              href={item.href}
              className={isActive ? "bar-item current" : "bar-item"}
              aria-label={t(item.label)}
              aria-current={isActive ? "page" : undefined}
              data-item={item.id}
              onClick={(e) => {
                if (item.id === "check") return onCheck(e);
                closeAll();
                announceLocation();
              }}
            >
              {content}
            </Link>
          );
        })}
      </nav>

      {(Object.keys(BAR_SHEETS) as BarSheetId[]).map((id) => {
        const sheet = BAR_SHEETS[id];
        return (
          <BottomSheet
            key={id}
            id={sheetId(id)}
            title={t(sheet.title)}
            showTitle={sheet.showTitle}
            open={openSheet === id}
            onClose={handlers[id].onClose}
            trigger={handlers[id].trigger}
          >
            {sheet.sections.map((section, i) => (
              <div className="sheet-section" key={section.title ?? i}>
                {section.title && <p className="sheet-label">{t(section.title)}</p>}
                <ul className="sheet-links">
                  {section.links.map((l) => {
                    const current = isRailLinkCurrent(l.href, pathname, hash, homeSection);
                    return (
                      <li key={l.href}>
                        <Link href={l.href} className={current ? "sheet-row current" : "sheet-row"} aria-current={current ? "page" : undefined} onClick={closeAll}>
                          {t(l.label)}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {id === "more" && (
              <div className="sheet-section sheet-actions">
                <button
                  type="button"
                  className="sheet-row"
                  aria-label={t(toDay ? LAYOUT.theme.toDayLabel : LAYOUT.theme.toNightLabel)}
                  onClick={() => applyTheme(toDay ? "day" : "night")}
                >
                  <Icon name={toDay ? "sun" : "moon"} />
                  {t(toDay ? LAYOUT.theme.toDay : LAYOUT.theme.toNight)}
                </button>
                {showSignOut && (
                  <form method="post" action="/api/logout">
                    <button type="submit" className="sheet-row">
                      <Icon name="exit" />
                      {t(LOGIN.signOut)}
                    </button>
                  </form>
                )}
              </div>
            )}
          </BottomSheet>
        );
      })}
    </>
  );
}
