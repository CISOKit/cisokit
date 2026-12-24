import { guestAgreement } from "../../../selfhost/guest-agreement.mjs";

/**
 * Renders the single versioned guest confidentiality agreement. The guest
 * flow and the NDA gate both use this component, so the text a guest sees is
 * always the text the server hashes and records.
 */
export function GuestAgreement({ company, heading = true }: { company?: string | null; heading?: boolean }) {
  const agreement = guestAgreement(company ?? undefined);
  return (
    <div data-guest-agreement={agreement.version} className="grid gap-3">
      {heading && <h2 className="!m-0">{agreement.title}</h2>}
      {agreement.paragraphs.map((text) => (
        <p key={text} className="!m-0">{text}</p>
      ))}
    </div>
  );
}

export default GuestAgreement;
