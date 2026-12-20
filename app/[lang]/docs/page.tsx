import type { Metadata } from "next";
import DocsContent from "@/app/page-content/docs";

export const metadata: Metadata = {
  title: "Docs",
  description: "A practical guide to checking a wallet and reading its report.",
};

export default function Page() {
  return <DocsContent />;
}
