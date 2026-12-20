import { PageSection, StaticPage } from "../../static-page";
import { TranslationNote } from "../section";

// The Disclaimer in Chinese, for reference. The English version (../disclaimer.tsx) is the one that applies.
export default function DisclaimerContent() {
  return (
    <StaticPage
      label="免责声明"
      title="免责声明"
      intro="在依赖 Pion 显示的任何内容之前，请先阅读本页。"
      meta={<TranslationNote>本页为中文翻译，仅供参考。如有不一致，以英文版本为准。</TranslationNote>}
    >
      <PageSection title="不构成投资建议">
        <p>Pion 描述的是公开的链上数据。本网站上的任何内容都不是财务、投资、法律或税务建议，也不是买入、卖出或持有任何代币的推荐。</p>
      </PageSection>

      <PageSection title="“异常”是什么意思">
        <p>“异常”是指与普通发行相比较少见。它说明的是一个模式出现的频率，而不是对任何人意图的判断。</p>
      </PageSection>

      <PageSection title="可信度">
        <p>每个结果都会注明它的可信度。结果从不表述为确定无疑，高分或干净的发行历史也不能保证任何事情。</p>
      </PageSection>

      <PageSection title="数据可能不完整">
        <p>链上数据可能不完整或有延迟，数据源可能不可用，有些信号根本无法检查。每份报告都会列出它的局限以及无法检查的信号。</p>
      </PageSection>

      <PageSection title="评分可能出错">
        <p>评分和标签来自简单的规则，可能出错。它们绝不应该成为任何决定的唯一依据。</p>
      </PageSection>

      <PageSection title="独立性">
        <p>Pion 是独立的。它与其读取数据的网络或发行平台（例如 Robinhood Chain 或 Pons）均无关联，也未获得它们的认可或赞助。</p>
      </PageSection>
    </StaticPage>
  );
}
