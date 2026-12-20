import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/privacy";
import Es from "@/app/page-content/es/privacy";
import Zh from "@/app/page-content/zh/privacy";

export const pageMetadata = { title: "Privacy", description: "A plain-language summary of what this site stores and sends." };
export const generateMetadata = localizedMetadata(pageMetadata);

// English is the version that applies; the translations say so under their title.
const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/privacy">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
