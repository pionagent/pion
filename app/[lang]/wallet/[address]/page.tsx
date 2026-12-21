import { localizedMetadata } from "@/lib/i18n/metadata";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";
import Hero from "@/app/hero";
import { watchlistEnabled } from "@/lib/holder/watchlist";
import WalletReport, { ReportSkeleton } from "./report";
import ScrollToReport from "./scroll-to-report";

export const pageMetadata = { title: "Wallet report", description: "Wallet score, funding, launches and launch behavior for a Robinhood Chain wallet, with every limitation shown." };
export const generateMetadata = localizedMetadata(pageMetadata);

// Hosted time limit in seconds. The page itself is fast; its sections call the API routes, which have their own.
export const maxDuration = 60;

// The address is only known at request time, so it is read inside Suspense. Invalid addresses go back to the
// start page, which explains what a valid address looks like.
export default function Page({ params }: PageProps<"/[lang]/wallet/[address]">) {
  return (
    <main className="page">
      <Hero />
      {/* At least one screen tall, so the report heading can reach the top while the sections are still loading. */}
      <div className="report-area">
        {/* Scrolls the report heading into view after a wallet is submitted or a report link is opened. */}
        <ScrollToReport />
        <Suspense fallback={<ReportSkeleton />}>
          <Report params={params} />
        </Suspense>
      </div>
    </main>
  );
}

async function Report({ params }: { params: PageProps<"/[lang]/wallet/[address]">["params"] }) {
  const { address } = await params;
  let input: string;
  try {
    input = decodeURIComponent(address);
  } catch {
    input = address;
  }
  if (!isValidAddressInput(input)) redirect("/?invalid=1");
  return <WalletReport address={normalizeAddress(input)} follow={watchlistEnabled()} />;
}
