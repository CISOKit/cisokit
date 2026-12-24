// The one guest confidentiality agreement for restricted Trust Center documents.
// The server records the version and a SHA-256 of this exact text with each
// acceptance, and the SPA renders the same paragraphs. Bump the version on any
// wording change so earlier acceptances stay tied to the text that was shown.
export const GUEST_AGREEMENT_VERSION = 2;
export const GUEST_AGREEMENT_FALLBACK_COMPANY = "This organization";

/** Paragraphs of the agreement for one organization, in display order. */
export function guestAgreement(company) {
  const name = typeof company === "string" && company.trim() ? company.trim() : GUEST_AGREEMENT_FALLBACK_COMPANY;
  return {
    version: GUEST_AGREEMENT_VERSION,
    title: "Confidentiality agreement (version " + GUEST_AGREEMENT_VERSION + ")",
    paragraphs: [
      "This agreement is between you (and the organization you represent) and " + name + ". CISOKit, the software provider, is not a party.",
      name + " shares these documents for your security review of " + name + " only. You may share them with people in your organization, and with your advisers, who need them for that review and who are bound to keep them confidential. Do not publish them or use them for any other purpose. Delete them when the review is complete, unless you must keep them by law.",
      name + " records your name, email address, the documents you open and when, as evidence of this agreement.",
      "If you have a signed agreement with " + name + " that covers these documents, that agreement controls.",
    ],
  };
}

/** Exact text that the server hashes with each acceptance. */
export function guestAgreementText(company) {
  const { title, paragraphs } = guestAgreement(company);
  return [title, ...paragraphs].join("\n\n");
}
