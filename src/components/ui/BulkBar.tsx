import { BulkEditSheet, type BulkEdit } from "@/selfhost/components/BulkEditSheet";
import { useState } from "react";

export interface BulkAction { label: string; title?: string; edit?: BulkEdit; run: (ids: string[], clear: () => void, value: string) => unknown }

export function BulkBar({ ids, actions, onClear, names }: {
  ids: string[]; names: string[]; actions: BulkAction[]; onClear: () => void;
}) {
  const [pending, setPending] = useState<{ action: BulkAction; ids: string[]; names: string[] }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function run(action: BulkAction) {
    setBusy(true);
    setError(false);
    try {
      if (await action.run(ids, onClear, "") !== false) onClear();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  if (!ids.length) return null;
  return <div role="group" aria-label="Selected records" aria-busy={busy} className="bulk-bar sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-md">
    <strong aria-live="polite">{ids.length} selected</strong>
    {actions.map(action => <button key={action.label} title={action.title} type="button" disabled={busy || (!!action.edit && ids.length > 200)}
      onClick={() => action.edit ? setPending({action, ids, names}) : run(action)}>{action.label}</button>)}
    <button type="button" disabled={busy} onClick={onClear}>Clear selection</button>
    {ids.length > 200 && actions.some(a => a.edit) && <span role="alert">Select at most 200 records per edit.</span>}
    {pending?.action.edit && <BulkEditSheet title={pending.action.label} edit={pending.action.edit} ids={pending.ids} names={pending.names}
      onClose={() => setPending(undefined)} onApply={async value => {
        await pending.action.run(pending.ids, onClear, value);
        onClear();
      }}/>}
    {busy && <span role="status">Working...</span>}
    {error && <span role="alert">Could not complete the action. Try again.</span>}
  </div>;
}
