import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/terms";
import Es from "@/app/page-content/es/terms";
import Zh from "@/app/page-content/zh/terms";

export const pageMetadata = { title: "Terms", description: "The terms of use for Pion, in plain language." };
export const generateMetadata = localizedMetadata(pageMetadata);

// English is the version that applies; the translations say so under their title.
const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/terms">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
