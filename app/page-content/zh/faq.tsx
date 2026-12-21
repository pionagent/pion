import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import type { ReactNode } from "react";
import { CHAIN_ID } from "@/lib/chain";
import { SCORING_CONFIG as SC } from "@/lib/scoring/config";
import { LOOKUP_RULE, REPORT_RULE, REQUESTS_PER_REPORT } from "@/lib/rate-limit";
import { LAUNCHPADS, LAUNCHPADS_NOT_CHECKED } from "@/lib/tools/launchpads";
import { makeT } from "@/lib/i18n/translate";
import { StaticPage } from "../../static-page";
import { FaqGroups } from "../faq";

// FAQ in Chinese. The English version (../faq.tsx) is the source; numbers come from the config.

const t = makeT("zh");
const pads = LAUNCHPADS.map((p) => p.name).join("、");

const GROUPS: { title: string; items: { q: string; a: ReactNode }[] }[] = [
  {
    title: "基础",
    items: [
      {
        q: "Pion 是什么？",
        a: (
          <>
            一个独立的只读工具，读取 Robinhood Chain 上的公开数据，并解释它对一个钱包及其发行的代币的发现。参见<Link href="/about">关于</Link>和
            <Link href="/docs">文档</Link>。
          </>
        ),
      },
      { q: "Pion 会签名或发送交易吗？", a: "不会。Pion 只读取公开的链上数据，从不签名或发送交易，也从不持有资金。" },
      { q: "Pion 需要我的私钥或连接钱包吗？", a: pionLaunched()
          ? "不需要。你只需粘贴一个公开的钱包地址。连接钱包是可选的：PION 持有者可以签名一条免费消息来获得更多报告。Pion 从不索要私钥、助记词、交易或授权。"
          : "不需要。你只需粘贴一个公开的钱包地址。Pion 从不索要私钥、助记词或钱包连接。" },
      { q: "有代币或账户吗？", a: pionLaunched() ? (
          <>
            有一个代币：PION。它唯一的官方地址在 <Link href="/pion">PION 代币</Link> 页面上。没有用户账户。
          </>
        ) : (
          "没有。Pion 没有代币，也没有用户账户。"
        ) },
    ],
  },
  {
    title: "阅读结果",
    items: [
      {
        q: "评分是什么意思？",
        a: (
          <>
            它把几个简单因素相加：钱包年龄（最多 {SC.age.maxPoints} 分）、以活跃天数计的活跃度（最多 {SC.activity.maxPoints} 分）和 ETH 余额（最多{" "}
            {SC.balance.maxPoints} 分）。它描述的是钱包的历史，而不是背后的人。<Link href="/docs#docs-factors">评分因素</Link>逐一解释了每一项。
          </>
        ),
      },
      {
        q: "为什么可信度经常很低？",
        a: (
          <>
            Robinhood Chain 是一个年轻的网络，很多钱包历史很短，有些信号也还无法获取。在信号缺失时，钱包评分的可信度最高为“{t(SC.maxConfidenceWhileMissing)}”，数据少或不完整时会更低。
          </>
        ),
      },
      {
        q: "“异常”是什么意思？",
        a: (
          <>
            与普通发行相比较少见。它描述的是一个模式出现的频率，而不是任何人的意图。参见<Link href="/disclaimer">免责声明</Link>。
          </>
        ),
      },
      {
        q: "“未发现异常模式”是否表示某次发行是安全的？",
        a: "不是。它只表示在 Pion 能测量的发行中，所检查的模式都不突出。它不能说明之后会发生什么，也不是建议。",
      },
      {
        q: "什么是标记，比如“连续部署者”？",
        a: (
          <>
            关于钱包活动中一个值得注意的模式的简短说明，并附有原因。“连续部署者”表示最近至少创建了 {SC.deployments.serialMinCount} 个合约，且每天{" "}
            {SC.deployments.serialMinPerDay} 个或更多。标记描述的是活动，不是评判。
          </>
        ),
      },
    ],
  },
  {
    title: "代币",
    items: [
      {
        q: "代币报告显示什么？",
        a: (
          <>
            对于在 {pads} 上发行的代币：它的基本信息和创建者、随时间变化的转账和不同地址数，以及最大的持有者，包括前 10 名持有池外供应量的比例和占总供应量的比例。当几乎全部供应量仍在池中时，它会改为说明池外有多少。详情参见
            <Link href="/docs#docs-token">文档</Link>。
          </>
        ),
      },
      { q: "代币报告会显示价格或评级吗？", a: "不会。它列出根据代币转账重建的事实，不显示价格，也不是对该代币的评估。" },
      {
        q: "为什么代币报告被标记为不完整？",
        a: "转账很多的代币会分步读取，因此数据截至报告中注明的区块；再次查询会从那里继续。当从代币合约读取的余额与重建的余额不一致时，报告也会标记为不完整。集中度数据只在完整的报告中显示。",
      },
    ],
  },
  {
    title: "数据和隐私",
    items: [
      {
        q: "覆盖哪些网络和发行平台？",
        a: `只有 Robinhood Chain（链 ID ${CHAIN_ID}）。发行在 ${pads} 上检查；${LAUNCHPADS_NOT_CHECKED.join("、")} 尚未检查。`,
      },
      {
        q: "数据有多新？",
        a: "数据在你打开报告时从链上读取。不会改变的事实（例如钱包的第一笔交易）会被缓存；少数结果会在几分钟内重复使用；当数据源较慢或不可用时，某个部分可能会滞后。",
      },
      {
        q: "为什么 Pion 让我等一分钟？",
        a: `每份报告都要读取链上数据，因此每位访客每 ${Math.round(REPORT_RULE.windowMs / 60_000)} 分钟大约可以打开 ${REPORT_RULE.perWindow / REQUESTS_PER_REPORT} 份报告、进行 ${LOOKUP_RULE.perWindow} 次搜索。超过后，Pion 会请你等一分钟再试。这个计数器存在时间很短，只保存在内存中，并以哈希值为键；参见隐私政策。`,
      },
      {
        q: "Pion 会保存我查询的地址吗？",
        a: (
          <>
            Pion 不保存谁查询了什么的列表，也没有账户。为了节省工作量，服务器会缓存它读取到的关于钱包和代币的公开事实，并以这些地址为键。详情见
            <Link href="/privacy">隐私政策</Link>。
          </>
        ),
      },
    ],
  },
  {
    title: "局限",
    items: [
      {
        q: "为什么钱包可能显示“历史不足”？",
        a: `年龄不到 ${SC.insufficientHistory.minAgeDays} 天、或一生中发送交易少于 ${SC.insufficientHistory.minTransactions} 笔的钱包，历史太少，无法判断。它保留自己的分数，但等级会说明这一点。新钱包本身并不是负面信号。`,
      },
      {
        q: "什么是前瞻测试？",
        a: (
          <>
            对发行行为规则的公开测试：评估在结果未知之前记录下来，之后再按事先选定的指标进行测量。参见<Link href="/forward-test">前瞻测试</Link>。
          </>
        ),
      },
    ],
  },
];

export default function FaqContent() {
  return (
    <StaticPage label="常见问题" title="常见问题" intro="简短的回答。文档和方法页面有详细说明。">
      <FaqGroups groups={GROUPS} />
    </StaticPage>
  );
}
