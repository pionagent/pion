import type { Metadata } from "next";
import FaqContent from "@/app/page-content/faq";

export const metadata: Metadata = {
  title: "FAQ",
  description: "Short answers to common questions about Pion.",
};

export default function Page() {
  return <FaqContent />;
}
