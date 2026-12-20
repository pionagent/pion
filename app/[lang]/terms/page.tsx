import type { Metadata } from "next";
import TermsContent from "@/app/page-content/terms";

export const metadata: Metadata = {
  title: "Terms",
  description: "The terms of use for Pion, in plain language.",
};

export default function Page() {
  return <TermsContent />;
}
