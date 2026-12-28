import type { RecordOrder } from "@/components/ui/RecordOrder";
import type { FrameworkControl } from "./framework-state";

const domains: Record<string, string> = {
  aws: "Cloud security", github: "Application security", idp: "Access",
  ACC: "Access", DAT: "Data", RES: "Resilience", SUP: "Suppliers", OPS: "Operations",
  GOV: "Governance", AST: "Assets", INC: "Operations", PHY: "Physical", PPL: "People",
  CLD: "Suppliers", APP: "Application security", PRV: "Privacy", AIG: "AI governance",
};

type Control = Partial<FrameworkControl>;
export function controlDomain(c: Control) {
  const prefix = /^(?:CTL-([A-Z]+)|aws|github|idp)-/.exec(c.key ?? "");
  return c.domain?.trim() || (prefix && domains[prefix[1] ?? prefix[0].slice(0, -1)]) || "Other";
}

const readiness = ["Ready", "Needs attention", "Failed", "Test required", "Not applicable"] as const;
export function controlReadiness(c: Control) {
  if (c.status === "Not applicable" || c.testResult === "Not applicable") return "Not applicable";
  if (c.ready) return "Ready";
  if (c.testResult === "Failed" || c.testResult === "Error") return "Failed";
  if (!c.testResult || ["Not run", "Not tested", "Skipped"].includes(c.testResult)) return "Test required";
  return "Needs attention";
}

export function controlOrder<T>(control: (row: T) => Control): RecordOrder<T> {
  return {
    groups: [
      { label: "Domain / Category", name: row => controlDomain(control(row)), last: "Other" },
      { label: "Readiness status", name: row => controlReadiness(control(row)), order: readiness },
    ],
    sorts: [
      { key: "Control ID", label: "Control ID (A-Z)", value: row => control(row).key || control(row).id },
      { key: "Title", label: "Title (A-Z)", value: row => control(row).title },
      { key: "Frameworks", label: "Most frameworks mapped", value: row => control(row).frameworks?.length ?? 0, dir: "desc" },
      { key: "Readiness", label: "Readiness status", value: row => readiness.indexOf(controlReadiness(control(row))) },
    ],
  };
}
