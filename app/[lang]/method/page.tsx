import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/method";
import Es from "@/app/page-content/es/method";
import Zh from "@/app/page-content/zh/method";

export const pageMetadata = { title: "Method", description: "How Pion reads Robinhood Chain data, what the wallet score and the launch-behavior labels mean, and what they cannot show." };
export const generateMetadata = localizedMetadata(pageMetadata);

const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/method">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
