import { useEffect, useState } from "react";
import Surface from "@/components/primitives/Surface";
import { api } from "../../api";

type Settings = { contentAccess: boolean; enabled: boolean; provider: string | null };

export function AISettings() {
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let active = true;
    api<Settings>("ai/settings").then(value => { if (active) setSettings(value); })
      .catch(() => { if (active) setMessage("Could not read AI settings. Reload to retry."); });
    return () => { active = false; };
  }, []);

  async function change(contentAccess: boolean) {
    if (!settings || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/ai/settings", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contentAccess }),
      });
      if (!response.ok) throw Error();
      const saved = await response.json();
      if (saved.contentAccess !== contentAccess) throw Error();
      setSettings({ ...settings, contentAccess });
      setMessage(contentAccess ? "Content access enabled." : "Content access disabled.");
    } catch {
      setSettings(undefined);
      setMessage("Could not confirm the setting. Reload to check content access.");
    } finally { setBusy(false); }
  }

  return <Surface as="section" className="grid gap-3" aria-labelledby="ai-content-heading">
    <h2 id="ai-content-heading" className="!m-0">AI content access</h2>
    <p className="!m-0 text-sm" id="ai-content-description">
      Off by default for this instance. When enabled, assurance checks can send redacted evidence text and policy passages
      along with metadata to your configured provider. Redaction can miss sensitive details. Check your provider's retention terms first.
      Turning this off still allows metadata checks.
    </p>
    {settings && <>
      <p className="!m-0 text-sm">{settings.enabled ? "Provider: " + settings.provider : "No AI provider configured."}</p>
      <label className="!flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" aria-describedby="ai-content-description" checked={settings.contentAccess}
          disabled={busy} onChange={event => void change(event.target.checked)}/>
        Allow AI to read file and policy content
      </label>
    </>}
    <span role="status" className="text-sm">{busy ? "Saving..." : message || (!settings && "Loading AI settings...")}</span>
  </Surface>;
}
