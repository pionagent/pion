import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/faq";
import Es from "@/app/page-content/es/faq";
import Zh from "@/app/page-content/zh/faq";

export const pageMetadata = { title: "FAQ", description: "Short answers to common questions about Pion." };
export const generateMetadata = localizedMetadata(pageMetadata);

const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/faq">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
