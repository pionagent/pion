import type { Metadata } from "next";
import PrivacyContent from "@/app/page-content/privacy";

export const metadata: Metadata = {
  title: "Privacy",
  description: "A plain-language summary of what this site stores and sends.",
};

export default function Page() {
  return <PrivacyContent />;
}
