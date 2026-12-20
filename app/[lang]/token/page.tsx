import type { Metadata } from "next";
import Link from "next/link";
import { HOME, TOKEN_HERO } from "@/lib/ui/strings";
import Hero from "@/app/hero";

export const metadata: Metadata = {
  title: "Check a token",
  description: "Check a token launched on Pons: basic facts, transfer activity and holders. No price, not an assessment.",
};

// Start page for token checks: the same search box (it takes a wallet or a token), an example token and a link
// to the Docs section that explains what a token report shows.
export default function Page() {
  const examples = HOME.examples.filter((e) => e.kind === "token");
  return (
    <main className="page">
      <Hero text={TOKEN_HERO}>
        <div className="examples">
          <p>{HOME.examplesTitle}</p>
          <ul>
            {examples.map((e) => (
              <li key={e.address}>
                <Link href={`/token/${e.address}`}>{e.address}</Link>
                <span> · {e.note}</span>
              </li>
            ))}
          </ul>
          <p>
            <Link href="/docs#docs-token">What a token report shows</Link>
          </p>
        </div>
      </Hero>
    </main>
  );
}
