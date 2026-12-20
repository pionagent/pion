import { notFound } from "next/navigation";

// Any address with no page: shows app/[lang]/not-found.tsx inside the site layout, in the visitor's language.
export default function Missing() {
  notFound();
}
