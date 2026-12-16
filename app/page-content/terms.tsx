import Link from "next/link";
import { LAST_UPDATED } from "@/lib/site";
import { StaticPage } from "../static-page";
import { LastUpdated, SubSection } from "./section";

// Terms of use, in plain language. No jurisdiction-specific claims.
export default function TermsContent() {
  return (
    <StaticPage
      label="Terms"
      title="Terms of use"
      intro="These terms are written in plain language. By using Pion, you agree to them."
      meta={<LastUpdated date={LAST_UPDATED} />}
    >
      <SubSection title="What the service is">
        <p>Pion is a read-only informational tool. It reads public data from Robinhood Chain and explains it. It does not sign or send transactions, hold funds or act for you.</p>
      </SubSection>

      <SubSection title="No financial advice">
        <p>Nothing Pion shows is financial, investment, legal or tax advice, or a recommendation to buy, sell or hold any token.</p>
      </SubSection>

      <SubSection title="No warranty">
        <p>
          Pion is provided as it is, without any warranty. There is no guarantee that results are accurate or complete, or that the service is available at
          any given time. Results can be incomplete, delayed or wrong.
        </p>
      </SubSection>

      <SubSection title="Your decisions">
        <p>You are responsible for your own decisions. Do not use a Pion result as the only input to any decision.</p>
      </SubSection>

      <SubSection title="Acceptable use">
        <ul>
          <li>Do not put abusive automated load on the service.</li>
          <li>Do not try to get around the access gate, the sign-in limits or any other limit.</li>
          <li>Do not use the service to break the law or to harm others.</li>
        </ul>
      </SubSection>

      <SubSection title="Changes to the service">
        <p>The service may change, pause or be withdrawn at any time, with or without notice.</p>
      </SubSection>

      <SubSection title="Independence">
        <p>Pion is independent. It is not affiliated with, endorsed by or sponsored by Robinhood Chain, Pons or any launchpad or exchange.</p>
      </SubSection>

      <SubSection title="Limitation of liability">
        <p>
          As far as the law allows, the people behind Pion are not responsible for any loss or damage that comes from using the service or relying on its
          results.
        </p>
      </SubSection>

      <SubSection title="Changes to these terms">
        <p>These terms may be updated. The date above shows the latest version; using Pion after a change means you accept the updated terms.</p>
      </SubSection>

      <p className="small">
        See also the <Link href="/disclaimer">Disclaimer</Link>.
      </p>
    </StaticPage>
  );
}
