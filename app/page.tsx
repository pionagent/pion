import Link from "next/link";
import { HOME, NEUTRAL_NOTE } from "@/lib/ui/strings";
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
    </main>
  );
}
