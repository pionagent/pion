import type { Metadata } from "next";
import { PageSection, StaticPage } from "@/app/static-page";

export const metadata: Metadata = {
  title: "Forward test",
  description: "How Pion tests its launch-behavior rules against outcomes that were not known when the rules were applied.",
};

// Static explanation only. The forward-test records and results live on the machine that runs the test, not in
// this deployment, so this page shows no numbers.
export default function ForwardTestPage() {
  return (
    <StaticPage
      label="Forward test"
      title="Forward test"
      intro="A public test of Pion's launch-behavior rules: assessments are recorded first, and outcomes are measured later."
    >
      <PageSection title="Why a forward test">
        <p>
          It is easy to make rules look good on data you have already seen. A forward test avoids that: each assessment is recorded before anyone knows
          what will happen to the token, so the rules cannot be tuned to fit the outcome.
        </p>
      </PageSection>

      <PageSection title="How it works">
        <ol>
          <li>
            <strong>Record.</strong> New launches are assessed with the rules as they stand that day, once each launch is at least one hour old.
          </li>
          <li>
            <strong>Freeze.</strong> Each assessment is saved as a record before its outcome is known. Records are append-only: they are never edited or
            removed.
          </li>
          <li>
            <strong>Measure.</strong> Seven days after each launch, its outcome is measured against metrics that were chosen and written down in advance
            (pre-registered): how far the price fell from its highest point in the first seven days, and how the price changed between one hour and seven
            days after launch.
          </li>
          <li>
            <strong>Report.</strong> Outcomes are compared between assessment groups. Groups too small to support a conclusion are reported as such.
          </li>
        </ol>
      </PageSection>

      <PageSection title="Reported either way">
        <p>Results will be reported whether or not they support the rules. A result that does not support them is as useful as one that does.</p>
      </PageSection>

      <section className="panel page-section results-pending" aria-labelledby="forward-results">
        <h2 id="forward-results">Results</h2>
        <p>
          <strong>Results will be published here once outcomes have been measured.</strong>
        </p>
      </section>
    </StaticPage>
  );
}
