/**
 * Managed hosting prompt copy, trimmed to one practical step each.
 * Every prompt states what to do on this instance first; the link is the
 * optional second click. No workspace data is sent when a link opens.
 * Keys match the friction points used by the self-hosted HostingPrompt.
 *
 * License position: the self-hosted edition is source-available under the
 * PolyForm Shield License 1.0.0 and free to run on your own infrastructure.
 * Never call it OSI open source in product copy, and never narrow the
 * license summary to internal use. LICENSE controls.
 */
export interface HostingCopy {
  title: string;
  body: string;
  cta: string;
}

/** License line for footers, the hosting comparison and release notes. */
export const LICENSE_NOTE =
  "CISOKit Self-Hosted Edition is source-available under the PolyForm Shield License 1.0.0. You can run it on your own infrastructure at no charge.";

/** Shown in the app footer, the Trust Center, audit exports and inside every CSK1 archive notice. */
export const READINESS_DISCLAIMER =
  "CISOKit is a readiness and evidence workflow tool, not legal advice, an accredited audit, or a formal certification.";

export const HOSTING_COPY: Record<string, HostingCopy> = {
  sso: {
    title: "Identity setup",
    body: "Test one sign-in and one deactivation before inviting staff.",
    cta: "Get identity setup help",
  },
  health: {
    title: "Automated checks",
    body: "Fix the setting named in each failing check, then run the checks again.",
    cta: "Get monitoring help",
  },
  backups: {
    title: "Backups",
    body: "Download an encrypted export and store it away from this server.",
    cta: "Use managed backups",
  },
  keys: {
    title: "Wrapping key",
    body: "Move the wrapping key into your cloud key service when you deploy to AWS.",
    cta: "Use managed keys",
  },
  upgrade: {
    title: "Upgrades",
    body: "Save an encrypted export, then apply the new image with the upgrade guide.",
    cta: "Have upgrades applied for you",
  },
  support: {
    title: "Hosting and support",
    body: "Free to run under the PolyForm Shield License. Cloud adds backups, upgrades and support.",
    cta: "See CISOKit Cloud",
  },
  export: {
    title: "Move this instance",
    body: "Download the encrypted archive, then confirm with us that CISOKit Cloud can import it.",
    cta: "Migrate this instance",
  },
};

export const OFFLINE_HOSTING_NOTE = "Reconnect to open hosting options.";

/** Copy for a friction point, falling back to the general support prompt. */
export function hostingCopy(friction: string): HostingCopy {
  return HOSTING_COPY[friction] ?? HOSTING_COPY.support;
}
