import Link from "next/link";
import { pionLaunched } from "@/lib/holder/launched";
import { CONTACT_EMAIL, LAST_UPDATED } from "@/lib/site";
import { LAUNCHPADS } from "@/lib/tools/launchpads";
import { LastUpdated, localDate } from "../section";
import Toc from "../toc";

// The litepaper in Chinese. The English version (../litepaper.tsx) is the source.

const launchpadNames = LAUNCHPADS.map((l) => l.name).join("、");

const SECTIONS = [
  { id: "summary", title: "概述" },
  { id: "problem", title: "问题" },
  { id: "what", title: "Pion 做什么" },
  { id: "how", title: "工作原理" },
  { id: "principles", title: "原则" },
  { id: "limits", title: "坦诚的局限" },
  { id: "testing", title: "公开测试" },
  { id: "not", title: "Pion 不是什么" },
  { id: "roadmap", title: "路线图" },
  ...(CONTACT_EMAIL ? [{ id: "contact", title: "联系方式" }] : []),
] as const;

function Part({ id, children }: { id: (typeof SECTIONS)[number]["id"]; children: React.ReactNode }) {
  const title = SECTIONS.find((s) => s.id === id)?.title ?? id;
  return (
    <section id={id} className="panel page-section litepaper-section" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  );
}

export default function LitepaperContent() {
  return (
    <main className="page">
      <header className="page-head">
        <p className="eyebrow">简要白皮书</p>
        <h1>Pion 简要白皮书</h1>
        <p className="page-intro">简要说明 Pion 是什么、如何工作，以及它不做什么。</p>
        <LastUpdated date={localDate(LAST_UPDATED, "zh-CN")} label="最后更新" />
      </header>

      <div className="toc-layout">
        <Toc items={SECTIONS} label="简要白皮书目录" />

        <div className="page-sections">
          <Part id="summary">
            <p>
              Pion 是一个只读工具，它查看 Robinhood Chain 上的一个钱包，并用简单的语言解释其公开历史显示了什么：它有多老、有多活跃、资金从哪里来，以及它发行的代币表现如何。每个结果都附有原因、可信度和局限。
            </p>
          </Part>

          <Part id="problem">
            <p>
              在一个新网络上，大多数钱包也是新的。在与一个代币或其创建者打交道之前，人们常常想知道钱包背后是谁，但原始链上数据很难读懂：长长的交易列表、陌生的合约，也没有关于什么是正常情况的背景。
            </p>
          </Part>

          <Part id="what">
            <ul>
              <li>一次读取一个钱包的公开历史。</li>
              <li>给出信誉评分，并简短说明每一分从何而来。</li>
              <li>描述钱包的资金来源，以及它在支持的发行平台（{launchpadNames}）上发行了哪些代币。</li>
              <li>指出与普通发行相比少见的发行模式，但不评判意图。</li>
              <li>说明它无法检查的内容，因此缺失的数据永远不会显示为干净的结果。</li>
            </ul>
          </Part>

          <Part id="how">
            <p>
              Pion 通过数据提供商直接从链上读取数据，应用固定且公开的规则，然后显示结果。相同的输入总是得到相同的输出；评分中没有隐藏的模型，也没有 AI。
              <Link href="/method">方法</Link>页面和<Link href="/docs">文档</Link>说明了每条规则和权重。
            </p>
          </Part>

          <Part id="principles">
            <ul>
              <li>
                <strong>只读。</strong>
                {pionLaunched() ? "Pion 从不要求你发送资金或授权任何操作。连接钱包是可选的：一条免费的签名消息，用于证明你持有 PION。" : "Pion 从不要求你连接钱包、签名任何内容或发送资金。"}
              </li>
              <li>
                <strong>解释一切。</strong>每个评分都会显示原因；没有任何黑箱。
              </li>
              <li>
                <strong>中立的语言。</strong>结果描述的是数据显示了什么，而不是任何人的意图。
              </li>
              <li>
                <strong>展示缺口。</strong>数据缺失时会降低可信度，报告也会说明缺少了什么。
              </li>
              <li>
                <strong>尽量少收集。</strong>没有账户，没有追踪，没有分析工具。参见<Link href="/privacy">隐私</Link>。
              </li>
            </ul>
          </Part>

          <Part id="limits">
            <ul>
              <li>这些规则尚未被验证能预测代币或钱包之后的表现。它们描述的是过去。</li>
              <li>“异常”是指与普通发行相比较少见。它不是对任何人意图的陈述。</li>
              <li>链上数据可能不完整或有延迟，有些发行平台和信号完全没有检查。</li>
              <li>高分不是保证，低分也不是指控。</li>
            </ul>
          </Part>

          <Part id="testing">
            <p>
              为了弄清这些规则是否有意义，Pion 进行前瞻测试：现在记录结果，之后测量实际发生了什么，期间不修改规则。结果测量完成后，将发布在
              <Link href="/forward-test">前瞻测试</Link>页面上。
            </p>
          </Part>

          <Part id="not">
            <ul>
              <li>不是交易工具，也不是信号服务。</li>
              <li>
                不是投资建议。参见<Link href="/disclaimer">免责声明</Link>。
              </li>
              <li>{pionLaunched() ? "分数不能付费获得。PION 代币只解锁更多报告，从不带来更好的分数。" : "没有代币。Pion 没有自己的代币。"}</li>
              <li>不托管资产。Pion 从不持有、转移或接触任何人的资金。</li>
            </ul>
          </Part>

          <Part id="roadmap">
            <p>用简单的话说明方向。没有日期，也没有承诺。</p>
            <ul>
              <li>支持更多发行平台。</li>
              <li>更清晰、一眼就能看懂的报告。</li>
              <li>发布前瞻测试结果，无论结果如何。</li>
            </ul>
          </Part>

          {CONTACT_EMAIL && (
            <Part id="contact">
              <p>
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              </p>
            </Part>
          )}
        </div>
      </div>
    </main>
  );
}
