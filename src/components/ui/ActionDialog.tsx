import { useId, useRef, useState, type ReactNode } from "react";
import { Sheet } from "./sheet";

export interface ActionField {
  label: string;
  initial?: string;
  limit: number;
  numeric?: boolean;
  validate?: (value: string) => string | undefined;
}

export function ActionDialog({ title, description, field, submit, onApply, onClose, failure, drawer }: {
  title: string; description: ReactNode; field?: ActionField; submit: string;
  onApply: (value: string) => Promise<unknown> | unknown; onClose: () => void;
  failure: string; drawer?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(field?.initial ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const problem = field && (!value.trim() ? "Enter " + field.label.toLowerCase() + "."
    : value.trim().length > field.limit ? "Use at most " + field.limit + " characters."
    : field.validate?.(value.trim()));
  const cancel = () => { if (!busy) onClose(); };
  return <Sheet open variant={drawer ? "sheet" : "dialog"} title={title} onClose={cancel}>
    <form noValidate aria-busy={busy} onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      if (problem) {
        setError(problem);
        input.current?.focus();
        return;
      }
      setBusy(true);
      setError("");
      try {
        await onApply(value.trim());
        onClose();
      } catch {
        setError(failure);
        setBusy(false);
      }
    }}>
      <div id={id} className="text-sm text-muted-foreground">{description}</div>
      {field && <label className="grid gap-2 font-medium">{field.label}
        <input ref={input} required readOnly={busy} inputMode={field.numeric ? "numeric" : "text"}
          value={value} aria-invalid={!!error && !!problem} aria-describedby={id + (error ? " " + id + "-error" : "")}
          onChange={e => { setValue(e.target.value); setError(""); }}/>
      </label>}
      {error && <p role="alert" id={id + "-error"}>{error}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        <button type="button" className="btn-secondary !w-auto" disabled={busy} onClick={cancel}>Cancel</button>
        <button type="submit" aria-describedby={id} className="!w-auto" aria-disabled={busy}>
          {busy ? "Applying..." : submit}
        </button>
      </div>
    </form>
  </Sheet>;
}
