export type TestOccurrence = {
  control?: string;
  result?: string;
  recordedAt?: string;
  at?: string;
};

function midnight(day: string) {
  const ms = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
}

/** Each recorded pass or failure counts once, including repeat tests on the same UTC day. */
export function auditPeriodCoverage(control: string, start: string, end: string, tests: TestOccurrence[]) {
  const from = midnight(start), through = midnight(end);
  if (!control || !(from <= through)) return null;
  const occurrences = tests.flatMap(test => {
    const at = test.recordedAt || test.at || "";
    const time = /(?:Z|[+-]\d\d:\d\d)$/.test(at) ? Date.parse(at) : midnight(at);
    if (test.control !== control || !Number.isFinite(midnight(at.slice(0, 10))) ||
      !(time >= from && time < through + 86400000) ||
      (test.result !== "Passed" && test.result !== "Failed")) return [];
    return [{ at: new Date(time).toISOString(), result: test.result }];
  }).sort((a, b) => a.at.localeCompare(b.at));
  const total = occurrences.length;
  const passed = occurrences.filter(o => o.result === "Passed").length;
  return { occurrences, passed, failed: total - passed, total, percent: total ? Math.round(100 * passed / total) : null };
}
export type PeriodCoverage = NonNullable<ReturnType<typeof auditPeriodCoverage>>;
