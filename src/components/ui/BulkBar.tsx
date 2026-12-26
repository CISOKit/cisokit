import { useState } from "react";

export interface BulkAction { label: string; title?: string; run: (ids: string[], clear: () => void) => unknown }

export function BulkBar({ ids, actions, onClear }: {
  ids: string[]; actions: BulkAction[]; onClear: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function run(action: BulkAction) {
    setBusy(true);
    setError(false);
    try {
      if (await action.run(ids, onClear) !== false) onClear();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if (!ids.length) return null;
  return <div role="group" aria-label="Selected records" aria-busy={busy} className="bulk-bar sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-md">
    <strong aria-live="polite">{ids.length} selected</strong>
    {actions.map(action => <button key={action.label} title={action.title} type="button" disabled={busy}
      onClick={() => run(action)}>{action.label}</button>)}
    <button type="button" disabled={busy} onClick={onClear}>Clear selection</button>
    {busy && <span role="status">Working...</span>}
    {error && <span role="alert">Could not complete the action. Try again.</span>}
  </div>;
}
