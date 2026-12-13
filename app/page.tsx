import Link from "next/link";
import { HOME, NEUTRAL_NOTE } from "@/lib/ui/strings";
import AboutSection from "./home-sections/about";
import DocsSection from "./home-sections/docs";
import FaqSection from "./home-sections/faq";
import PrivacySection from "./home-sections/privacy";
import SectionNav from "./home-sections/section-nav";
import TermsSection from "./home-sections/terms";
import Hero from "./hero";
import StatusLine from "./status-line";

export default function Home() {
  return (
    <main className="page">
      <Hero>
        <div className="examples">
          <p>{HOME.examplesTitle}</p>
          <ul>
            {HOME.examples.map((e) => (
              <li key={e.address}>
                <Link href={`/wallet/${e.address}`}>{e.address}</Link>
                <span> · {e.note}</span>
              </li>
            ))}
          </ul>
          <p className="neutral-note">{NEUTRAL_NOTE}</p>
          <p>
            <Link href="/method">{HOME.methodLink}</Link>
          </p>
          <StatusLine />
        </div>
      </Hero>
      <SectionNav />
      <div className="home-sections">
        <AboutSection />
        <DocsSection />
        <FaqSection />
        <PrivacySection />
        <TermsSection />
      </div>
    </main>
  );
}
