"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { activeRailItem, groupHref, isRailLinkCurrent, RAIL_GROUPS, RAIL_HOME, type HomeSection, type RailGroup, type RailGroupId } from "@/lib/rail";
import { LAYOUT, LOGIN, SITE } from "@/lib/ui/strings";
import { applyTheme, useTheme } from "../theme-toggle";
import SettingsMenu from "../settings-menu";
import { useT } from "../lang-provider";
import { LOCATION_EVENT, readHomeSection, subscribeHomeSection } from "./home-section";
import { Icon, type IconName } from "./icons";

// The icon rail on the left of every page, 1024px and wider (CSS hides it below; the Stage 17 header takes over
// there). Under the logo: a Home link, then five group icons (lib/rail.ts). Hovering or keyboard-focusing a
// group icon opens a flyout with only that group's links; moving to another icon switches it. Clicking an icon
// goes to its group's first link and keeps its flyout open; Space opens it from the keyboard; the chevron
// button opens and closes it for touch and keyboard. The flyout closes on Escape (focus goes back to the icon),
// a click outside, the pointer or the focus leaving the rail, and a route change.

const FLYOUT_ID = "rail-flyout";
const HOVER_OPEN_MS = 250;
const HOVER_CLOSE_MS = 200;
/** Fired after an in-page link (/#launches) is followed: Next.js changes the hash without a hashchange event. */
export { LOCATION_EVENT };

const GROUP_ICONS: Record<RailGroupId, IconName> = {
  check: "search",
  launches: "rocket",
  learn: "book",
  research: "flask",
  company: "info",
};

export function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener(LOCATION_EVENT, onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener(LOCATION_EVENT, onChange);
  };
}
export const readHash = () => window.location.hash;
export const announceLocation = () => setTimeout(() => window.dispatchEvent(new Event(LOCATION_EVENT)), 60);

/** The links of one group: only this group's links are ever rendered in the flyout. */
export function FlyoutContent({
  group,
  pathname,
  hash,
  section = null,
  open,
  onFollow,
}: {
  group: RailGroup;
  pathname: string;
  hash: string;
  section?: HomeSection | null;
  open: boolean;
  onFollow?: (href: string) => void;
}) {
  const t = useT();
  const row = (href: string, label: string, mono = false) => {
    const current = isRailLinkCurrent(href, pathname, hash, section);
    return (
      <li key={href}>
        <Link
          href={href}
          className={[mono ? "mono" : "", current ? "current" : ""].filter(Boolean).join(" ") || undefined}
          aria-current={current ? "page" : undefined}
          tabIndex={open ? undefined : -1}
          onClick={() => onFollow?.(href)}
        >
          {t(label)}
        </Link>
      </li>
    );
  };
  return (
    <nav aria-label={t(group.title)} data-group={group.id}>
      <p className="flyout-label">{t(group.title)}</p>
      <ul className="flyout-links">{group.links.map((l) => row(l.href, l.label))}</ul>
      {group.sub && (
        <>
          <p className="flyout-sublabel">{t(group.sub.title)}</p>
          <ul className="flyout-links">{group.sub.links.map((l) => row(l.href, l.label, true))}</ul>
        </>
      )}
    </nav>
  );
}

export default function SideRail({ showSignOut }: { showSignOut: boolean }) {
  return <SideRailView showSignOut={showSignOut} pathname={usePathname()} />;
}

export function SideRailView({ showSignOut, pathname }: { showSignOut: boolean; pathname: string }) {
  const t = useT();
  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  const section = useSyncExternalStore(subscribeHomeSection, readHomeSection, () => null);
  // The open group, tied to the page it was opened for, so a route change closes it without an effect.
  const [state, setState] = useState<{ group: RailGroupId; path: string } | null>(null);
  const openGroup = state && state.path === pathname ? state.group : null;
  // The group the panel shows; it stays while the panel fades out.
  const [shown, setShown] = useState<RailGroupId>("check");
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quietFocus = useRef(false);
  const theme = useTheme();
  const active = activeRailItem(pathname, hash, section);

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const show = useCallback(
    (group: RailGroupId, path: string = pathname) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setState({ group, path });
      setShown(group);
    },
    [pathname],
  );
  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setState(null);
  }, []);
  const later = (fn: () => void, ms: number) => {
    clearTimer();
    timer.current = setTimeout(fn, ms);
  };

  useEffect(() => {
    if (!openGroup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const inside = rootRef.current?.contains(document.activeElement);
      hide();
      if (!inside) return;
      // Back to the icon of the group that was open (the chevron if that is where focus started).
      const icon = rootRef.current?.querySelector<HTMLElement>(`.rail-nav [data-group="${openGroup}"]`);
      const target = document.activeElement === buttonRef.current ? buttonRef.current : icon;
      quietFocus.current = true;
      target?.focus();
      quietFocus.current = false;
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
  }, [openGroup, hide]);

  useEffect(() => clearTimer, []);

  // After a route change the URL (and its hash) is final by the time effects run: re-read the hash then.
  useEffect(() => {
    window.dispatchEvent(new Event(LOCATION_EVENT));
  }, [pathname]);

  const isMouse = (e: ReactPointerEvent) => e.pointerType === "mouse";

  // Hover: the first icon opens after a short pause; once open, moving to another icon switches at once.
  const onIconEnter = (id: RailGroupId) => (e: ReactPointerEvent) => {
    if (!isMouse(e)) return;
    if (openGroup) show(id);
    else later(() => show(id), HOVER_OPEN_MS);
  };
  // Hover on Home or the bottom buttons (no flyout): close what is open, cancel a pending open.
  const onPlainEnter = (e: ReactPointerEvent) => {
    if (!isMouse(e)) return;
    if (openGroup) later(hide, HOVER_CLOSE_MS);
    else clearTimer();
  };
  const onIconKey = (id: RailGroupId) => (e: ReactKeyboardEvent) => {
    if (e.key === " ") {
      e.preventDefault();
      show(id);
    }
  };
  const followed = (href: string) => {
    if (href.includes("#")) announceLocation();
  };

  const toDay = theme === "night";
  const shownGroup = RAIL_GROUPS.find((g) => g.id === shown) ?? RAIL_GROUPS[0];

  return (
    <div
      ref={rootRef}
      className={openGroup ? "rail-root open" : "rail-root"}
      onPointerEnter={(e) => {
        if (isMouse(e) && openGroup) clearTimer();
      }}
      onPointerLeave={(e) => {
        if (isMouse(e)) later(hide, HOVER_CLOSE_MS);
      }}
      onBlur={(e) => {
        if (!rootRef.current?.contains(e.relatedTarget as Node | null)) hide();
      }}
    >
      <aside className="rail" aria-label={t("Site")}>
        <Link href="/" className="rail-logo" aria-label={t("Pion home")} onPointerEnter={onPlainEnter}>
          <Image src="/pion-logo.svg" alt="" width={22} height={32} unoptimized />
          <Image src="/pion-logo-day.svg" alt="" width={22} height={32} unoptimized />
          <span className="rail-logo-name">{SITE.name}</span>
        </Link>

        <button
          ref={buttonRef}
          type="button"
          className="rail-item rail-menu"
          aria-label={t(openGroup ? LAYOUT.menu.close : LAYOUT.menu.open)}
          aria-expanded={Boolean(openGroup)}
          aria-controls={FLYOUT_ID}
          onPointerEnter={onPlainEnter}
          onClick={() => {
            if (openGroup) hide();
            else show(active && active !== "home" ? active : shown);
          }}
        >
          <span className="rail-chevron" aria-hidden="true" />
          <span className="rail-tip" aria-hidden="true">
            {t(openGroup ? LAYOUT.menu.close : LAYOUT.menu.open)}
          </span>
        </button>

        <nav className="rail-nav" aria-label={t(LAYOUT.nav.label)}>
          <Link
            href={RAIL_HOME.href}
            className={active === "home" ? "rail-item current" : "rail-item"}
            aria-label={t(RAIL_HOME.label)}
            aria-current={active === "home" ? "page" : undefined}
            data-home=""
            onPointerEnter={onPlainEnter}
            onFocus={() => hide()}
            onClick={() => {
              hide();
              announceLocation();
            }}
          >
            <Icon name="home" />
            <span className="rail-tip" aria-hidden="true">
              {t(RAIL_HOME.label)}
            </span>
          </Link>
          {RAIL_GROUPS.map((g) => {
            const href = groupHref(g);
            const isActive = active === g.id;
            return (
              <Link
                key={g.id}
                href={href}
                className={[isActive ? "current" : "", openGroup === g.id ? "showing" : "", "rail-item"].filter(Boolean).join(" ")}
                aria-label={t(g.title)}
                aria-current={isActive ? "true" : undefined}
                data-group={g.id}
                onPointerEnter={onIconEnter(g.id)}
                onFocus={(e) => {
                  if (!quietFocus.current && e.currentTarget.matches(":focus-visible")) show(g.id);
                }}
                onKeyDown={onIconKey(g.id)}
                onClick={() => {
                  // Following the icon's link closes its flyout, like every flyout link, so it never covers the page.
                  hide();
                  followed(href);
                }}
              >
                <Icon name={GROUP_ICONS[g.id]} />
                <span className="rail-tip" aria-hidden="true">
                  {t(g.title)}
                </span>
              </Link>
            );
          })}
        </nav>

        <div className="rail-bottom">
          <button
            type="button"
            className="rail-item"
            aria-label={t(toDay ? LAYOUT.theme.toDayLabel : LAYOUT.theme.toNightLabel)}
            onPointerEnter={onPlainEnter}
            onClick={() => applyTheme(toDay ? "day" : "night")}
          >
            <Icon name={toDay ? "sun" : "moon"} />
            <span className="rail-tip" aria-hidden="true">
              {t(toDay ? LAYOUT.theme.toDay : LAYOUT.theme.toNight)}
            </span>
          </button>
          <SettingsMenu place="rail" buttonClassName="rail-item" tip />
          {showSignOut && (
            <form method="post" action="/api/logout" className="rail-form">
              <button type="submit" className="rail-item" aria-label={t(LOGIN.signOut)} onPointerEnter={onPlainEnter}>
                <Icon name="exit" />
                <span className="rail-tip" aria-hidden="true">
                  {t(LOGIN.signOut)}
                </span>
              </button>
            </form>
          )}
        </div>
      </aside>

      <div id={FLYOUT_ID} className="rail-flyout" aria-hidden={!openGroup} onPointerEnter={() => clearTimer()}>
        <FlyoutContent
          group={shownGroup}
          pathname={pathname}
          hash={hash}
          section={section}
          open={Boolean(openGroup)}
          onFollow={(href) => {
            followed(href);
            hide();
          }}
        />
      </div>
    </div>
  );
}
