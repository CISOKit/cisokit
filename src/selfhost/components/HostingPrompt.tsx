import Surface from "@/components/primitives/Surface";

/** License position for the self-hosted edition. Never describe it as OSI open source. */
export const LICENSE_NOTE = "CISOKit Self-Hosted Edition is source-available under the PolyForm Shield License 1.0.0. You can run it on your own infrastructure at no charge.";
/** Shown in the app footer, the Trust Center and exports. */
export const DISCLAIMER = "CISOKit is a readiness and evidence workflow tool, not legal advice, an accredited audit, or a formal certification.";

const promptCopy: Record<string, { title: string; body: string; cta: string }> = {
  sso: {
    title: "Plan identity support",
    body: "Check callback URLs and group assignments before inviting staff. Ask who will handle certificate renewals and directory sync on CISOKit Cloud.",
    cta: "Run on CISOKit Cloud",
  },
  health: {
    title: "Review automated checks",
    body: "Fix the setting named in each failing result, then run the checks again. Ask about managed monitoring and remediation support.",
    cta: "Run on CISOKit Cloud",
  },
  backups: {
    title: "Keep a recent encrypted export",
    body: "Download an encrypted export from System health and keep it away from this server. Ask about managed backups and restore testing.",
    cta: "Run on CISOKit Cloud",
  },
  keys: {
    title: "Review your wrapping key",
    body: "Move the wrapping key into your cloud key service when you deploy to AWS. The key rotation steps are in the runbook. Review managed key options with CISOKit Cloud.",
    cta: "Run on CISOKit Cloud",
  },
  upgrade: {
    title: "Stay on a supported release",
    body: "Save an encrypted export, then apply the new image with the upgrade guide. Ask about managed maintenance windows.",
    cta: "Have upgrades applied for you",
  },
  support: {
    title: "Prefer not to run it yourself?",
    body: "This edition is source-available and free to run under the PolyForm Shield License. CISOKit Cloud offers paid hosting and support. Confirm backup and upgrade responsibilities before migrating. No workspace data is sent when you open the link.",
    cta: "See CISOKit Cloud",
  },
  export: {
    title: "Move this instance",
    body: "Download the encrypted archive above. Before moving to CISOKit Cloud, check with us that your archive version can be imported and how to transfer it securely. No workspace data is sent when you open the link.",
    cta: "Migrate this instance",
  },
};
export function HostingPrompt({ config, friction, online, route, children }: { children?:React.ReactNode; route:string; config:{links?:Record<string,string>}; friction: string; online: boolean }) {
  const copy = promptCopy[friction];
  const href = (online && config.links?.[friction]) || "/hosting";
  return (
    <Surface data-hosting-prompt="" data-state={!online?"offline":href==="/hosting"?"unconfigured":"configured"} data-friction={friction}>
      <h2>{copy.title}</h2>
      {(friction !== "export" || href !== "/hosting") && <p>{copy.body}</p>}
      {children}
      {!online ? <p>Reconnect to open hosting options.</p> : href !== "/hosting" ? (
        <a data-action="migrate" href={href} rel="noreferrer">
          {["sso","support"].includes(friction) ? copy.cta : "Start a migration"}
        </a>
      ) : route === "hosting" ? (
        <p>Your encrypted migration file stays on this computer. {config.links?.export && config.links.export !== "/hosting"
            ? "Reconnect to continue on CISOKit Cloud."
            : "Managed hosting is not configured for this instance, so compare the options or ask your CISOKit contact for an intake link."}</p>
      ) : (
        <a href={"/hosting#" + friction}>Compare hosting options</a>
      )}
    </Surface>
  );
}
