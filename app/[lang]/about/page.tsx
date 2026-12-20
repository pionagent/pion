import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/about";
import Es from "@/app/page-content/es/about";
import Zh from "@/app/page-content/zh/about";

export const pageMetadata = { title: "About", description: "What Pion is, what it does and what it never does." };
export const generateMetadata = localizedMetadata(pageMetadata);

const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/about">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
