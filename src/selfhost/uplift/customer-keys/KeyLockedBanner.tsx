import { useEffect, useState } from "react";

/**
 * Shell banner for a customer key lock. The API answers 423 with a fixed body before any
 * session lookup can succeed, so the admin key panel may not load. This banner needs no
 * data and states only what the operator must do. The lock reason is in the service log.
 */
export const KEY_LOCKED_EVENT = "cisokit-key-locked";

export function KeyLockedBanner() {
  const [scope, setScope] = useState<string | null>(null);
  useEffect(() => {
    const on = (event: Event) => setScope((event as CustomEvent<string>).detail || "key-locked");
    window.addEventListener(KEY_LOCKED_EVENT, on);
    return () => window.removeEventListener(KEY_LOCKED_EVENT, on);
  }, []);
  if (!scope) return null;
  return <p role="alert" className="font-semibold" data-testid="key-locked-banner">
    {scope === "evidence-key-locked"
      ? "Evidence files are locked because the evidence key is unavailable. Restore access to the key, then restart the API and worker."
      : "Protected data is locked because the customer key is unavailable. Restore access to the key, then restart the API and worker. The service log names the reason."}
  </p>;
}