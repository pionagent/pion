import type { Metadata } from "next";
import AboutContent from "../page-content/about";

export const metadata: Metadata = {
  title: "About",
  description: "What Pion is, what it does and what it never does.",
};

export default function Page() {
  return <AboutContent />;
}
