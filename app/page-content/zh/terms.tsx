import Link from "next/link";
import { LAST_UPDATED } from "@/lib/site";
import { StaticPage } from "../../static-page";
import { LastUpdated, localDate, SubSection, TranslationNote } from "../section";

// Terms of use in Chinese, for reference. The English version (../terms.tsx) is the one that applies.
export default function TermsContent() {
  return (
    <StaticPage
      label="条款"
      title="使用条款"
      intro="这些条款用简单的语言写成。使用 Pion 即表示你同意这些条款。"
      meta={
        <>
          <LastUpdated date={localDate(LAST_UPDATED, "zh-CN")} label="最后更新" />
          <TranslationNote>本页为中文翻译，仅供参考。如有不一致，以英文版本为准。</TranslationNote>
        </>
      }
    >
      <SubSection title="服务是什么">
        <p>Pion 是一个只读的信息工具。它读取 Robinhood Chain 上的公开数据并加以解释。它不签名或发送交易，不持有资金，也不代表你行事。</p>
      </SubSection>

      <SubSection title="不构成投资建议">
        <p>Pion 显示的任何内容都不是财务、投资、法律或税务建议，也不是买入、卖出或持有任何代币的推荐。</p>
      </SubSection>

      <SubSection title="不提供担保">
        <p>Pion 按现状提供，不附带任何担保。不保证结果准确或完整，也不保证服务在任何时候都可用。结果可能不完整、有延迟或有错误。</p>
      </SubSection>

      <SubSection title="你的决定">
        <p>你要为自己的决定负责。不要把 Pion 的结果作为任何决定的唯一依据。</p>
      </SubSection>

      <SubSection title="可接受的使用">
        <ul>
          <li>不要对服务施加滥用性的自动化负载。</li>
          <li>不要试图绕过访问限制、登录限制或任何其他限制。</li>
          <li>不要利用本服务违反法律或伤害他人。</li>
        </ul>
      </SubSection>

      <SubSection title="服务的变更">
        <p>服务可能随时变更、暂停或停止，可能事先通知，也可能不通知。</p>
      </SubSection>

      <SubSection title="独立性">
        <p>Pion 是独立的。它与 Robinhood Chain、Pons 或任何发行平台、交易所均无关联，也未获得它们的认可或赞助。</p>
      </SubSection>

      <SubSection title="责任限制">
        <p>在法律允许的范围内，Pion 背后的人员不对因使用本服务或依赖其结果而产生的任何损失或损害负责。</p>
      </SubSection>

      <SubSection title="条款的变更">
        <p>这些条款可能会更新。上方的日期显示最新版本；变更后继续使用 Pion 即表示你接受更新后的条款。</p>
      </SubSection>

      <p className="small">
        另请参阅<Link href="/disclaimer">免责声明</Link>。
      </p>
    </StaticPage>
  );
}
