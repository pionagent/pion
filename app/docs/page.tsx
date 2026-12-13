import type { Metadata } from "next";
import DocsContent from "../page-content/docs";

export const metadata: Metadata = {
  title: "Docs",
  description: "A practical guide to checking a wallet and reading its report.",
};

export default function Page() {
  return <DocsContent />;
}
