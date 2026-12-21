import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import { StaticPage } from "../../static-page";
import { SubSection } from "../section";

// The About page (/about), in Chinese. The English version (../about.tsx) is the source.
export default function AboutContent() {
  return (
    <StaticPage
      label="关于"
      title="关于 Pion"
      intro="Pion 是一个独立的只读工具，读取 Robinhood Chain 上的公开链上数据，并解释它对一个钱包及其发行的代币的发现。"
    >
      <div className="section-grid">
        <SubSection title="Pion 是什么">
          <p>
            Pion 在 Robinhood Chain 上查询一个钱包，把公开的链上数据整理成易读的报告。它用简单的语言解释钱包信号和发行信号，并附上每一项背后的数字，方便你自己核对。
          </p>
        </SubSection>

        <SubSection title="它做什么">
          <ul>
            <li>
              <strong>钱包年龄：</strong>钱包发送第一笔交易距今多久。
            </li>
            <li>
              <strong>活跃度：</strong>钱包在多少天里有活动。
            </li>
            <li>
              <strong>ETH 余额：</strong>钱包当前持有的原生代币余额。
            </li>
            <li>
              <strong>资金来源：</strong>钱包的第一笔 ETH 从哪里来，并再往前追溯一步。
            </li>
            <li>
              <strong>发行行为：</strong>钱包在 Pons 上发行的代币，与普通发行相比如何。
            </li>
          </ul>
        </SubSection>

        <SubSection title="它从不做什么">
          <ul>
            <li>从不签名或发送交易。</li>
            <li>从不持有资金。</li>
            <li>{pionLaunched() ? "从不索要私钥、助记词、交易或授权。连接钱包是可选的，只用于证明你持有 PION。" : "从不索要私钥、助记词或钱包连接。"}</li>
          </ul>
          <p>Pion 只读取公开数据，自始至终都是只读的。</p>
        </SubSection>

        <SubSection title="结果是怎么得出的">
          <p>
            每个结果都来自对链上数据应用的固定规则，而不是 AI 模型。评分中的每一分、每个发行模式都来自一条有名称、有明确阈值的规则，每个结果都会列出它的可信度、局限以及无法检查的信号。
            <Link href="/method">方法</Link>页面说明了数据来源、规则及其已知局限。
          </p>
        </SubSection>
      </div>
    </StaticPage>
  );
}
