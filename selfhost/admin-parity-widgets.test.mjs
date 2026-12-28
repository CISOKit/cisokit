import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AccessReview } from "../src/selfhost/pages/AccessReview";
import { Questionnaire } from "../src/selfhost/pages/Questionnaire";
import { ReassessmentQueue } from "../src/selfhost/uplift/supplier-questionnaires/Reassessment";

const render = (component, props) => renderToStaticMarkup(createElement(component, props));

it("exposes review counts as named drawer triggers and keeps the access gate", () => {
  const row = { id: "a", Account: "Operator", System: "Inventory", Decision: "Pending" };
  expect(render(AccessReview, { rows: [row] })).toBe("");
  const rows = [row, { ...row, id: "b", Decision: "Rejected", Account: "Reader" }];
  const html = render(AccessReview, { rows });
  expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(4);
  for (const count of ["0 of 2 accounts signed", "1 pending decisions", "1 removals awaiting verification", "0 verified"]) {
    expect(html).toContain('aria-label="' + count + '"');
  }
  expect(html).not.toContain("Import a CSV roster");
});

it("keeps read-only reassessments linked to vendor records without write actions", () => {
  const html = render(ReassessmentQueue, { vendors: [{ id: "a/b", title: "Supplier" }], writable: false });
  expect(html).toContain('href="/vendors?record=a%2Fb"');
  expect(html).not.toContain("Start review for");
});

it("marks only unresolved supplier answers as jump destinations", () => {
  const items = ["Accepted", "Follow up"].map((status, i) => ({
    status, question: "Item " + i, answer: "Response", comment: "Check", evidence: "",
  }));
  const view = () => render(Questionnaire, { rounds: [{ number: 1, items }], writable: false, evidence: [] });
  const html = view();
  expect(html.match(/data-awaiting="true"/g)).toHaveLength(1);
  expect(html).toContain("Answers awaiting acceptance: 1");
  expect(html).not.toContain("Save answers and review");
  items[1].status = "Accepted";
  expect(view()).not.toContain("Answers awaiting acceptance");
});
