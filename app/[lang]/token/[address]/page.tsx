import { localizedMetadata } from "@/lib/i18n/metadata";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";
import { TOKEN_HERO } from "@/lib/ui/strings";
import Hero from "@/app/hero";
import ScrollToReport from "../../wallet/[address]/scroll-to-report";
import TokenReport, { TokenReportSkeleton } from "./token-report";
import { officialToken } from "@/lib/holder/official";

export const pageMetadata = { title: "Token report", description: "Basic facts, transfer activity and holders of a token launched on Pons, with every limitation shown. No price, not an assessment." };
export const generateMetadata = localizedMetadata(pageMetadata);

// Hosted time limit in seconds. The page itself is fast; its data comes from /api/token, which has its own.
export const maxDuration = 60;

// The address is only known at request time, so it is read inside Suspense. Invalid addresses go back to the
// start page, which explains what a valid address looks like.
export default function Page({ params }: PageProps<"/[lang]/token/[address]">) {
  return (
    <main className="page">
      <Hero text={TOKEN_HERO} />
      {/* At least one screen tall, so the report heading can reach the top while the sections are still loading. */}
      <div className="report-area">
        {/* Scrolls the report heading into view after an address is submitted or a token link is opened. */}
        <ScrollToReport />
        <Suspense fallback={<TokenReportSkeleton />}>
          <Report params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Report({ params }: { params: PageProps<"/[lang]/token/[address]">["params"] }) {
  const { address } = await params;
  let input: string;
  try {
    input = decodeURIComponent(address);
  } catch {
    input = address;
  }
  if (!isValidAddressInput(input)) redirect("/?invalid=1");
  // The official PION address (null before launch): a look-alike token gets a warning, the real one a note.
  return <TokenReport address={normalizeAddress(input)} official={officialToken()?.address ?? null} />;
}
