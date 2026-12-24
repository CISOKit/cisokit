export const GUEST_AGREEMENT_VERSION: number;
export const GUEST_AGREEMENT_FALLBACK_COMPANY: string;
export function guestAgreement(company?: string): { version: number; title: string; paragraphs: string[] };
export function guestAgreementText(company?: string): string;
