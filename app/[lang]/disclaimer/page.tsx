import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/disclaimer";
import Es from "@/app/page-content/es/disclaimer";
import Zh from "@/app/page-content/zh/disclaimer";

export const pageMetadata = { title: "Disclaimer", description: "How to read Pion's reports, and what they are not." };
export const generateMetadata = localizedMetadata(pageMetadata);

// English is the version that applies; the translations say so under their title.
const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/disclaimer">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
