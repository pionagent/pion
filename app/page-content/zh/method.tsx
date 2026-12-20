import Link from "next/link";
import { LAUNCH_BEHAVIOR_CONFIG as LB, SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { makeT } from "@/lib/i18n/translate";
import { NEUTRAL_NOTE } from "@/lib/ui/strings";

// The Method page in Chinese. The English version (../method.tsx) is the source; numbers come from the config.

const t = makeT("zh");

export default function MethodContent() {
  const r = LB.rules;
  const bands = SC.bands.map((b) => `${t(b.band)}（${b.min} 分或以上）`).join("、");
  return (
    <main className="page">
      <article className="panel prose">
        <h1>Pion 如何工作</h1>
        <p className="neutral-note">{t(NEUTRAL_NOTE)}</p>

        <h2>数据来源</h2>
        <ul>
          <li>
            <strong>Robinhood Chain RPC</strong>（链 4663，原生代币 ETH）：余额、交易数、合约代码、发行交易回执以及每条 Pons 联合曲线的状态，直接从链上读取。
          </li>
          <li>
            <strong>Alchemy 的转账索引</strong>（Robinhood Chain，<code>alchemy_getAssetTransfers</code>）：ETH 和代币转账的完整历史列表。用于找到钱包的第一个资助者、它在 Pons 上的发行以及每个代币的首批买家。
          </li>
          <li>
            <strong>Robinhood Chain 浏览器</strong>（robinhoodchain.blockscout.com，Blockscout）：代币的源代码是否在那里公开，以及随源代码公开的合约名称，作为名称标签显示在资助者或持有者旁边。只发送报告中出现的地址；不消耗 Alchemy 额度；当浏览器没有响应时，报告会说明或不显示名称。
          </li>
          <li>
            代币的 <strong>Uniswap v2 和 v3 池</strong>通过官方 Uniswap 工厂合约自身的创建事件找到，经由浏览器的日志 API 读取。它们在代币报告中作为池子列出，不算作持有者。
          </li>
          <li>
            <strong>名称标签</strong>来自 Pion 自己维护的一份简短合约列表（Uniswap v4、Pons、Multicall3），或来自浏览器上公开的合约名称，这些名称由发布代码的人自行选择。没有名称的地址是普通地址。
          </li>
          <li>Bitquery 是可选的，目前处于关闭状态：它尚未覆盖 Robinhood Chain。报告中称其为“一个可选数据源”，没有它也能正常工作。</li>
          <li>没有任何猜测：报告上的每个数字都通过 Pion 自己的 API 从这些来源获得，并且是只读的。</li>
        </ul>

        <h2>钱包评分（0 到 100）</h2>
        <ul>
          <li>
            <strong>年龄</strong>（最多 {SC.age.maxPoints} 分）：第一笔发送交易以来的时间。Robinhood Chain 的公共主网于 2026 年 7 月开放，所以刻度特意设得较短；满 {SC.age.curve.at(-1)?.[0]}{" "}
            天即得满分。
          </li>
          <li>
            <strong>活跃度</strong>（最多 {SC.activity.maxPoints} 分）：有发送交易的不同天数，而不是交易笔数，因此一个下午刷出的交易量无法刷分。在钱包满{" "}
            {SC.activity.fullActivityAgeDays} 天之前受年龄限制。
          </li>
          <li>
            <strong>余额</strong>（最多 {SC.balance.maxPoints} 分）：权重很小，因为余额很难说明意图。
          </li>
          <li>
            <strong>标记</strong>不加分：“可能是自动化”（每天 {SC.automation.likelyAutomatedPerDay} 笔以上交易）和“连续部署者”（{SC.deployments.serialMinCount}{" "}
            个以上合约或发行，且每天 {SC.deployments.serialMinPerDay} 个以上）。
          </li>
          <li>
            等级：{bands}。年龄不到 {SC.insufficientHistory.minAgeDays} 天或发送交易少于 {SC.insufficientHistory.minTransactions}{" "}
            笔的钱包为“历史不足”：新钱包本身不能证明任何事情。
          </li>
          <li>在以下信号尚未计入钱包评分时，可信度最高为中等：{SC.missingSignals.map((s) => t(s)).join("；")}。</li>
        </ul>

        <h2>发行行为</h2>
        <p>
          对于在 Pons 上发行过代币的钱包，Pion 检查它最近的 {LB.creator.recentLaunches} 次超过一小时的发行，使用每次发行后一小时内的前 20 个买家，并与普通发行进行比较。规则（规则版本 {LB.version}）：
        </p>
        <ul>
          <li>
            <strong>{t(r.linkedToCreatorSupply.label)}</strong>：超过供应量的 {r.linkedToCreatorSupply.thresholdPct}%（{r.linkedToCreatorSupply.weight}{" "}
            分），达到 {r.linkedToCreatorSupply.strongThresholdPct}% 或以上再加 {r.linkedToCreatorSupply.strongWeight} 分，关联买入由创建者签名时再加{" "}
            {r.linkedToCreatorSupply.signedEvidence.weight} 分。当买家的第一笔资金来自创建者、与创建者有同一个第一资助者（排除繁忙的资助者），或在创建者签名的交易中买入时，该买家即为关联买家。
          </li>
          <li>
            <strong>{t(r.earlyBuyerSupply.label)}</strong>：超过供应量的 {r.earlyBuyerSupply.thresholdPct}%（{r.earlyBuyerSupply.weight} 分）。
          </li>
          <li>
            <strong>{t(r.creatorFirstBuy.label)}</strong>：超过供应量的 {r.creatorFirstBuy.thresholdPct}%（{r.creatorFirstBuy.weight} 分，较弱的信号）。
          </li>
          <li>发行区块买入（在发行区块或下一个区块买入的供应量）作为事实显示，不计分。</li>
          <li>
            当一个模式出现在至少 {LB.creator.repeatsWhenShareAtLeastPct}% 的已检查发行中时才计入。刚刚超过阈值的数值（在阈值的 {LB.soft.closeMarginOfThresholdPct}%{" "}
            以内）为“接近阈值”，获得 {LB.soft.closeCredit * 100}% 的分数。
          </li>
          <li>
            可能由同一批买入触发的规则会被分组，因此同一个行为不会得两次分：一个组取其最高的规则分，每多一条重复出现的规则再加 {LB.groups[0].bonusPerAdditionalRule} 分。
          </li>
          <li>
            标签：“{t("no unusual patterns observed")}”、“{t("some unusual patterns")}”（从{" "}
            {LB.labels.find((l) => l.label === "some unusual patterns")?.minPoints} 分起）和“{t("several unusual patterns")}”（从{" "}
            {LB.labels.find((l) => l.label === "several unusual patterns")?.minPoints} 分起）。测量的发行少于 {LB.creator.minMeasuredForMedium}{" "}
            次时，标签会改为“唯一检查的发行中存在异常模式”（或“已检查的 N 次发行中”），可信度为低。
          </li>
          <li>发行次数达到 {LB.creator.serialLauncherMinLaunches} 次或以上的钱包会得到一条说明：结果描述的是钱包的惯常做法，而不是某一个代币。</li>
        </ul>

        <h2>基准比例调查</h2>
        <p>
          阈值来自对 Robinhood Chain 上 100 次 Pons 发行的调查，这些发行从 2026 年 11 月 17 日至 12 月 16 日期间的 13,407 次发行中随机抽取。100 次中有 85 次有创建者以外的早期买家。每个阈值都接近该样本的第 95 百分位：
        </p>
        <ul>
          <li>创建者首次买入：中位数为供应量的 1.7%，第 95 百分位为 14.7%。</li>
          <li>所有早期买家：中位数为供应量的 12.9%，第 95 百分位为 40.7%。</li>
          <li>与创建者关联的供应量：100 次发行中有 93 次为 0%。</li>
          <li>创建者为其他钱包签名的买入：100 次发行中有 97 次没有。</li>
          <li>在发行区块或下一个区块买入：100 次发行中有 90 次为 0%，第 95 百分位为 9.0%。</li>
        </ul>
        <p>
          完整的表格在项目中的 <code>docs/base-rates.md</code>。样本很小：每个尾部大约只依据 5 次发行，权重和重复水平是判断，而不是测量结果。
        </p>

        <h2>已知局限</h2>
        <ul>
          <li>只检查 Pons。其他 Robinhood Chain 发行平台没有检查，因此钱包的发行列表从来都不是它的完整历史。</li>
          <li>没有结果数据：“异常”是指在普通发行中少见，而不是坏，这里没有任何内容能预测代币的表现。</li>
          <li>关联只通过第一笔 ETH 资助者、直接 ETH 转账和交易签名者来发现。以其他方式关联的钱包看不到。</li>
          <li>
            在 Pons 上，发行价是曲线允许的最低价格，因此自发行以来的价格变化按设计为 0 或正数，不计分。毕业后，Pons 会把池子仓位发送到它自己的锁仓合约；这个锁定能维持多久尚未检查，所以撤出流动性也不计分。
          </li>
          <li>资助者地址没有标签：不会标注交易所、跨链桥或所有者名称。</li>
          <li>大型钱包可能需要多次请求：标记为“部分结果”的结果可以通过“再次查询以继续”来继续。</li>
          <li>每份报告都会列出自己的局限和缺失的信号；它们从不被隐藏。</li>
        </ul>

        <p>
          <Link href="/">查询钱包</Link>
        </p>
      </article>
    </main>
  );
}
