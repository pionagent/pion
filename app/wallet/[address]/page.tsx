import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isValidAddressInput, normalizeAddress } from "@/lib/ui/format";
import Hero from "../../hero";
import WalletReport, { ReportSkeleton } from "./report";

export const metadata: Metadata = {
  title: "Wallet report",
  description: "Wallet score, funding, launches and launch behavior for an Elysium wallet, with every limitation shown.",
};

// Hosted time limit in seconds. The page itself is fast; its sections call the API routes, which have their own.
export const maxDuration = 60;

// The address is only known at request time, so it is read inside Suspense. Invalid addresses go back to the
// start page, which explains what a valid address looks like.
export default function Page({ params }: PageProps<"/wallet/[address]">) {
  return (
    <main className="page">
      <Hero />
      <Suspense fallback={<ReportSkeleton />}>
        <Report params={params} />
      </Suspense>
    </main>
  );
}

async function Report({ params }: { params: PageProps<"/wallet/[address]">["params"] }) {
  const { address } = await params;
  let input: string;
  try {
    input = decodeURIComponent(address);
  } catch {
    input = address;
  }
  if (!isValidAddressInput(input)) redirect("/?invalid=1");
  return <WalletReport address={normalizeAddress(input)} />;
}
