import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/docs";
import Es from "@/app/page-content/es/docs";
import Zh from "@/app/page-content/zh/docs";

export const pageMetadata = { title: "Docs", description: "A practical guide to checking a wallet and reading its report." };
export const generateMetadata = localizedMetadata(pageMetadata);

const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/docs">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
