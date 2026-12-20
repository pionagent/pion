import { langOf } from "@/lib/i18n/config";
import { localizedMetadata } from "@/lib/i18n/metadata";
import En from "@/app/page-content/litepaper";
import Es from "@/app/page-content/es/litepaper";
import Zh from "@/app/page-content/zh/litepaper";

export const pageMetadata = { title: "Litepaper", description: "What Pion is, how it works, its principles and its limits." };
export const generateMetadata = localizedMetadata(pageMetadata);

const CONTENT = { en: En, zh: Zh, es: Es };

export default async function Page({ params }: PageProps<"/[lang]/litepaper">) {
  const Content = CONTENT[langOf((await params).lang)];
  return <Content />;
}
