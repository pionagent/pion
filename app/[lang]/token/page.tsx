import { localizedMetadata } from "@/lib/i18n/metadata";
import Link from "next/link";
import { HOME, TOKEN_HERO } from "@/lib/ui/strings";
import Hero from "@/app/hero";
import { langOf } from "@/lib/i18n/config";
import { makeT } from "@/lib/i18n/translate";

export const pageMetadata = { title: "Check a token", description: "Check a token launched on Pons: basic facts, transfer activity and holders. No price, not an assessment." };
export const generateMetadata = localizedMetadata(pageMetadata);

// Start page for token checks: the same search box (it takes a wallet or a token), an example token and a link
// to the Docs section that explains what a token report shows.
export default async function Page({ params }: PageProps<"/[lang]/token">) {
  const t = makeT(langOf((await params).lang));
  const examples = HOME.examples.filter((e) => e.kind === "token");
  return (
    <main className="page">
      <Hero text={TOKEN_HERO}>
        <div className="examples">
          <p>{t(HOME.examplesTitle)}</p>
          <ul>
            {examples.map((e) => (
              <li key={e.address}>
                <Link href={`/token/${e.address}`}>{e.address}</Link>
                <span> · {t(e.note)}</span>
              </li>
            ))}
          </ul>
          <p>
            <Link href="/docs#docs-token">{t("What a token report shows")}</Link>
          </p>
        </div>
      </Hero>
    </main>
  );
}
