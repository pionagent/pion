import type { ReactNode } from "react";
import SettingsMenu from "./settings-menu";
import ThemeToggle from "./theme-toggle";

// The top header below 1024px (CSS hides it on wider screens, where the left rail takes over): the Pion logo and
// name on the left, the day/night toggle and the settings gear (app/settings-menu.tsx) on the right. Navigation lives in the bottom bar
// (app/explorer/bottom-bar.tsx); its More sheet has a second day/night toggle, and both read the same theme.
export default function SiteHeader({ brand }: { brand: ReactNode }) {
  return (
    <header className="site-header">
      <div className="wrap header-inner">
        {brand}
        <div className="header-actions">
          <ThemeToggle />
          <SettingsMenu place="header" buttonClassName="theme-toggle settings-button" />
        </div>
      </div>
    </header>
  );
}
