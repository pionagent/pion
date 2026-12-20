import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/forward-test";
import Es from "@/app/page-content/es/forward-test";
import Zh from "@/app/page-content/zh/forward-test";

export const pageMetadata = { title: "Forward test", description: "How Pion tests its launch-behavior rules against outcomes that were not known when the rules were applied." };
export const generateMetadata = localizedMetadata(pageMetadata);

const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/forward-test">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
