import Link from "next/link";
import { CHAIN_ID } from "@/lib/chain";
import { LOOKUP_RULE, REPORT_RULE, REQUESTS_PER_REPORT } from "@/lib/rate-limit";
import { OUTSIDE_POOL_MIN_PCT_OF_SUPPLY } from "@/lib/tools/token-check-parse";
import { LAUNCH_BEHAVIOR_CONFIG as LB, SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED } from "@/lib/tools/launchpads";
import { makeT } from "@/lib/i18n/translate";
import { StaticPage } from "../../static-page";
import { CollapsibleSection } from "../section";
import Toc, { ExpandAll } from "../toc";
import { DOCS_TOC as EN_TOC } from "../docs";

// Docs in Chinese. The English version (../docs.tsx) is the source; every number is imported from the config.

const t = makeT("zh");
const TOTAL_POINTS = SC.age.maxPoints + SC.activity.maxPoints + SC.balance.maxPoints;
const RULES = Object.values(LB.rules);
const CHECKED_PADS = LAUNCHPADS.map((p) => p.name).join("、");
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join("、")}和${items[items.length - 1]}`);

const TITLES: Record<(typeof EN_TOC)[number]["id"], string> = {
  "docs-start": "入门",
  "docs-reading": "阅读报告",
  "docs-factors": "评分因素",
  "docs-funding": "资金来源",
  "docs-launches": "发行",
  "docs-token": "查询代币",
  "docs-behavior": "发行行为",
  "docs-limits": "局限和缺失的信号",
  "docs-sources": "数据来源",
  "docs-glossary": "术语表",
};
const TOC = EN_TOC.map((i) => ({ id: i.id, title: TITLES[i.id] }));
const title = (id: keyof typeof TITLES) => TITLES[id];

export default function DocsContent() {
  return (
    <StaticPage
      label="文档"
      title="如何使用 Pion"
      intro="查询钱包和阅读报告的实用指南。"
      aside={<Toc items={TOC} label="文档目录" extra={<ExpandAll />} />}
    >
      <CollapsibleSection id="docs-start" title={title("docs-start")} open>
        <p>
          把钱包地址（0x 加 40 个十六进制字符）粘贴到首页的搜索框中，然后点击<strong>查询</strong>。报告会在单独的页面打开，并逐个部分加载，因为每个部分读取各自的数据。
        </p>
        <p>
          你会看到钱包评分及其因素、钱包的基本信息、它的第一笔 ETH 来自哪里、它发行的代币、这些发行与普通发行相比如何，以及局限和缺失信号的列表。标记为
          <strong>部分结果</strong>的部分无法在一次请求中完成；<strong>再次查询以继续</strong>会从中断的地方继续。
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-reading" title={title("docs-reading")}>
        <ul>
          <li>
            <strong>摘要：</strong>钱包评分和发行行为标签并排显示。
          </li>
          <li>
            <strong>评分环：</strong>满分 {TOTAL_POINTS} 的钱包评分，即下面各因素分数之和。
          </li>
          <li>
            <strong>等级：</strong>评分所在的范围，从高到低：{list(SC.bands.map((b) => `${t(b.band)}（${b.min} 分或以上）`))}。太新或发送交易太少的钱包保留其分数，但等级为“历史不足”；智能合约为“不是钱包”；无法读取年龄的钱包为“数据不足”。
          </li>
          <li>
            <strong>可信度：</strong>根据背后的数据，这个结果有多可靠。每个结果都会注明。
          </li>
          <li>
            <strong>标记：</strong>关于一个值得注意的模式的简短说明，例如“连续部署者”或“可能是自动化”，并附有原因。标记描述的是活动，不是评判。
          </li>
        </ul>
      </CollapsibleSection>

      <CollapsibleSection id="docs-factors" title={title("docs-factors")}>
        <div className="factor-table">
          <div>
            <p className="factor-name">钱包年龄</p>
            <p className="mono muted">最多 {SC.age.maxPoints} 分</p>
            <p>钱包发送第一笔交易以来的天数。第一周最重要；钱包越老，分数增长越平缓。年龄是最强的信号，因为钱包无法伪造已经存在了几周。</p>
          </div>
          <div>
            <p className="factor-name">活跃度（活跃天数）</p>
            <p className="mono muted">最多 {SC.activity.maxPoints} 分</p>
            <p>
              至少有一笔发送交易的不同 UTC 日数，而不是交易笔数，所以一个下午的密集活动仍只算一天。活跃度分数受年龄限制：钱包至少要有{" "}
              {SC.activity.fullActivityAgeDays} 天才能拿满分。
            </p>
          </div>
          <div>
            <p className="factor-name">ETH 余额</p>
            <p className="mono muted">最多 {SC.balance.maxPoints} 分</p>
            <p>原生代币的当前余额。权重很小：余额很难说明意图。接近零的余额不得分，但也不会扣分，因为长期使用的钱包用完后常常会被清空。</p>
          </div>
        </div>
        <p className="small muted">
          标记不加分。“可能是自动化”标记（大约每天 {SC.automation.likelyAutomatedPerDay} 笔或更多发送交易）会把分数限制在“{t(SC.automation.capAtBand)}”等级的最高分；“连续部署者”表示最近至少创建了{" "}
          {SC.deployments.serialMinCount} 个合约，且每天 {SC.deployments.serialMinPerDay} 个或更多。
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-funding" title={title("docs-funding")}>
        <p>
          钱包的第一笔 ETH 从哪里来：第一个资助者的地址、金额和时间、资助者是合约还是钱包，以及该资助者向多少个地址发送过 ETH。向非常多地址发送的资助者通常是交易所或跨链桥这类共享服务，很难说明谁控制这个钱包。报告还会再往前追溯一步：谁资助了这个资助者。
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-launches" title={title("docs-launches")}>
        <p>
          钱包在 Pion 检查的发行平台（{CHECKED_PADS}）上发行的代币。每次发行包括：发生时间、创建者在发行交易中买入了多少供应量、之后如何处理、持有者、首批买家及其与创建者的关联，以及发行后价格的变化。{list(LAUNCHPADS_NOT_CHECKED)}
          上的发行尚未检查。
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-token" title={title("docs-token")}>
        <p>
          在搜索框中输入代币地址（钱包和代币都可以），或打开<Link href="/token">查询代币</Link>。Pion 会检查该地址是否为合约，以及它的第一笔转账是否是在 {CHECKED_PADS}{" "}
          上的发行；如果不是，会说明这一点，并链接到该地址的钱包报告。
        </p>
        <ul>
          <li>
            <strong>代币信息：</strong>名称、符号、小数位数、总供应量、发行时间和区块、发行交易和创建者，并链接到创建者的钱包报告。
          </li>
          <li>
            <strong>转账活动：</strong>转账数量以及发送或接收该代币的不同地址数，发行后前 72 小时按小时统计，之后按天统计。
          </li>
          <li>
            <strong>持有者：</strong>最大的余额及其占供应量的比例、余额不为零的地址数，以及前 10 名持有者持有池外供应量的比例和占总供应量的比例。Uniswap v4 池、Pons 路由、Uniswap 路由以及零地址和销毁地址会被标记，并且不计入这些数据。当池外供应量少于{" "}
            {OUTSIDE_POOL_MIN_PCT_OF_SUPPLY}% 时，报告会说明池外有多少，而不是给出前 10 名的比例，因为极小数量的比例说明不了什么。
          </li>
        </ul>
        <p>
          余额根据自发行以来的每一笔转账重建，然后与代币合约在同一区块报告的余额核对。转账很多的代币会分步读取：报告会标记为<em>不完整</em>，说明数据截至哪个区块，并在读完所有转账之前不显示集中度数据。核对不一致时也是如此。
        </p>
        <p>代币报告不显示价格，也不是对该代币的评估。地址不等于人：一个人可以使用多个地址，一个地址也可以替许多人持有。</p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-behavior" title={title("docs-behavior")}>
        <p>
          发行行为把钱包最近的 {LB.creator.recentLaunches} 次发行（至少已发行一小时的）与普通发行进行比较。Pion 检查 {RULES.length} 种模式，每一种在普通发行中都很少见：
        </p>
        <ul>
          {RULES.map((r) => (
            <li key={r.label}>
              {t(r.label)}：超过供应量的 {r.thresholdPct}%。
            </li>
          ))}
        </ul>
        <p>当一个模式在至少 {LB.creator.repeatsWhenShareAtLeastPct}% 的已检查发行中重复出现时，它才算到钱包上。结果是以下标签之一：</p>
        <ul>
          <li>
            <strong>{t(LB.labels[2].label)}：</strong>没有模式重复到足以计入。这并不表示这些发行很好，只表示这些模式都不突出。
          </li>
          <li>
            <strong>{t(LB.labels[1].label)}：</strong>至少有一种模式在钱包的发行中重复出现。
          </li>
          <li>
            <strong>{t(LB.labels[0].label)}：</strong>不止一种模式在钱包的发行中重复出现。
          </li>
        </ul>
        <p className="small muted">“异常”是指与普通发行相比较少见。这不是对意图的判断。</p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-limits" title={title("docs-limits")}>
        <ul>
          <li>Pion 只能看到 Robinhood Chain：看不到其他链，看不到链下身份，也永远看不到任何人的意图。</li>
          <li>历史可能不完整：数据源有限制，非常繁忙的钱包或代币会分部分读取。</li>
          <li>
            可信度有上限。在信号缺失时，钱包评分的可信度最高为“{t(SC.maxConfidenceWhileMissing)}”；发行行为的可信度从不评为高，因为它的阈值来自一次小规模调查，而且还没有结果数据。
          </li>
          <li>每份报告都会列出每个部分的局限以及无法检查的信号。</li>
          <li>
            读取链上数据需要时间和成本，因此每位访客每 {Math.round(REPORT_RULE.windowMs / 60_000)} 分钟大约可以打开 {REPORT_RULE.perWindow / REQUESTS_PER_REPORT}{" "}
            份报告、进行 {LOOKUP_RULE.perWindow} 次搜索，并允许同时进行几次。超过后，Pion 会请你等一分钟。来自缓存的回答不计入。
          </li>
        </ul>
      </CollapsibleSection>

      <CollapsibleSection id="docs-sources" title={title("docs-sources")}>
        <p>
          所有内容都来自 Robinhood Chain（链 ID {CHAIN_ID}，原生代币 ETH）上的公开数据，通过 RPC 提供商及其转账索引读取。发行直接从 {CHECKED_PADS}{" "}
          上的发行交易中读取。配置后，一个可选的索引服务可以补充交易类型；没有它报告也能正常工作。详情见<Link href="/method">方法</Link>页面。
        </p>
      </CollapsibleSection>

      <CollapsibleSection id="docs-glossary" title={title("docs-glossary")}>
        <dl className="glossary">
          <div>
            <dt>等级</dt>
            <dd>钱包评分所在的范围，例如“中性”或“谨慎”。</dd>
          </div>
          <div>
            <dt>可信度</dt>
            <dd>根据背后的数据，一个结果有多可靠。从不表述为确定无疑。</dd>
          </div>
          <div>
            <dt>标记</dt>
            <dd>关于钱包活动中一个值得注意的模式的简短说明，并附有原因。</dd>
          </div>
          <div>
            <dt>活跃日</dt>
            <dd>钱包至少发送了一笔交易的 UTC 日历日。</dd>
          </div>
          <div>
            <dt>异常</dt>
            <dd>与普通发行相比较少见。不是对意图的判断。</dd>
          </div>
          <div>
            <dt>前瞻测试</dt>
            <dd>
              对发行行为规则的公开测试：评估在结果未知之前记录下来，之后再进行测量。参见<Link href="/forward-test">前瞻测试</Link>。
            </dd>
          </div>
        </dl>
      </CollapsibleSection>
    </StaticPage>
  );
}
