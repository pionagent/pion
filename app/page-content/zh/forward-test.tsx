import { PageSection, StaticPage } from "../../static-page";

// The forward-test page in Chinese. The English version (../forward-test.tsx) is the source. No numbers.
export default function ForwardTestContent() {
  return (
    <StaticPage label="前瞻测试" title="前瞻测试" intro="对 Pion 发行行为规则的公开测试：先记录评估，之后再测量结果。">
      <PageSection title="为什么要做前瞻测试">
        <p>用已经看过的数据让规则显得很好是很容易的。前瞻测试避免了这一点：每个评估都在任何人知道代币会发生什么之前记录下来，因此规则无法被调整去迎合结果。</p>
      </PageSection>

      <PageSection title="如何进行">
        <ol>
          <li>
            <strong>记录。</strong>每次新发行满一小时后，就用当天的规则对它进行评估。
          </li>
          <li>
            <strong>冻结。</strong>每个评估在结果揭晓之前保存为一条记录。记录只能追加：从不修改或删除。
          </li>
          <li>
            <strong>测量。</strong>每次发行七天后，按事先选定并写下的指标（预先登记）测量其结果：前七天内价格从最高点下跌了多少，以及发行后一小时到七天之间价格如何变化。
          </li>
          <li>
            <strong>报告。</strong>在不同评估组之间比较结果。太小而无法得出结论的组会如实说明。
          </li>
        </ol>
      </PageSection>

      <PageSection title="无论结果如何都会报告">
        <p>无论结果是否支持这些规则，都会公布。不支持规则的结果和支持的结果一样有用。</p>
      </PageSection>

      <section className="panel page-section results-pending" aria-labelledby="forward-results">
        <h2 id="forward-results">结果</h2>
        <p>
          <strong>结果测量完成后将在这里公布。</strong>
        </p>
      </section>
    </StaticPage>
  );
}
