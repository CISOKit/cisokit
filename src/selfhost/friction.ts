export function frictionFor(s: {
  route: string; staff: boolean; failing: boolean; exportAgeDays: number; keyProvider?: string | null; signInFailed?: boolean;
}) {
  if (!s.staff) return null;
  switch (s.route) {
    case "setup": return "sso";
    case "hosting#support": return "support";
    case "help/backup": return "backups";
    case "help/hardening": return "keys";
    case "help/runbook": return "health";
    case "help/upgrade": return "upgrade";
    case "hosting": return "export";
    case "system":
      if (s.failing) return "health";
      if (s.exportAgeDays > 1) return "backups";
      return s.keyProvider === "Local file" ? "keys" : "upgrade";
    default: return null;
  }
}
