import Link from "next/link";
import { NOT_FOUND } from "@/lib/ui/strings";

export default function NotFound() {
  return (
    <main className="page">
      <section className="panel not-found">
        <h1>{NOT_FOUND.title}</h1>
        <p>{NOT_FOUND.body}</p>
        <Link href="/" className="btn">
          {NOT_FOUND.back}
        </Link>
      </section>
    </main>
  );
}
