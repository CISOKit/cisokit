import { latestTests, needsReviewDate, testHealth } from "../../../../selfhost/coverage.mjs";
import type { OverviewLists } from "../../pages/Overview";

type Row = Record<string, string>;

export function controlDisplay(tests: Row[] = [], now = Date.now()) {
  const latest = latestTests(tests);
  return (row: Row) => {
    const test = testHealth(row, latest.get(row.id), now);
    const dated = test.result && test.result !== "Not run" && test.result !== "Skipped" &&
      Number.isFinite(test.time) && test.time <= now;
    return {
      date: dated ? new Date(test.time).toISOString() : "",
      status: !dated ? "Not tested" : test.result === "Passed" && !test.passed ? test.reason : test.result!,
    };
  };
}

export function dashboardLists(lists: OverviewLists, today: string, now = Date.now()): OverviewLists {
  // Supply resolved results once so the overview cannot reapply older history.
  const { "control-tests": tests, ...rest } = lists;
  const display = controlDisplay(tests, now);
  return {
    ...rest,
    controls: lists.controls?.map(row => ({ ...row, "Test result": display(row).status })),
    // The overview sorts review dates lexically. Keep undated records ahead
    // of dated reviews using a display label, without inventing a deadline.
    risks: lists.risks?.map(row => needsReviewDate(row, today) &&
      !(row["Review date"] && row["Review date"] < today)
      ? { ...row, "Review date": row["Review date"] ? "(Invalid)" : "(Missing)" } : row),
  };
}
