import { trapDialogFocus } from "./drawer";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

export interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  variant?: "sheet" | "dialog";
  children: ReactNode;
  footer?: ReactNode;
}

export function Sheet({ open, title, onClose, variant = "sheet", children, footer }: SheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const outside = useRef(false);
  useEffect(() => {
    const node = ref.current;
    if (!open || !node) return;
    const trigger = document.activeElement;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    // Native modal dialogs isolate the background and contain keyboard focus.
    node.showModal();
    (node.querySelector<HTMLElement>("input:not([disabled],[type=hidden]),textarea,select") ??
      node.querySelector("button"))?.focus();
    return () => {
      node.close();
      document.documentElement.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} onKeyDown={trapDialogFocus} aria-modal="true" aria-labelledby={heading}
      className={"fixed max-h-[100dvh] max-w-full overflow-hidden bg-card p-0 text-card-foreground backdrop:bg-foreground/40 " +
        (variant === "dialog" ? "!m-auto w-[480px] rounded-xl" : "inset-y-0 !my-0 !ml-auto !mr-0 h-dvh w-[540px] motion-safe:animate-in motion-safe:slide-in-from-right")}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onPointerDown={event => { outside.current = event.target === event.currentTarget; }}
      onClick={event => { if (outside.current && event.target === event.currentTarget) onClose(); }}>
      <div className="flex h-full max-h-[100dvh] flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-4">
          <h2 id={heading} className="text-lg font-semibold">{title}</h2>
          <button type="button" title="Close" aria-label="Close" onClick={onClose}
            className="!w-auto !rounded-lg !border-0 !bg-transparent !p-2 !text-muted-foreground hover:!bg-muted hover:!text-foreground">
            <X size={18} aria-hidden="true"/>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 [&_form]:grid [&_form]:gap-4 [&_input:not([type=checkbox])]:w-full [&_select]:w-full [&_textarea]:w-full [&_textarea]:min-h-28">
          {children}
        </div>
        {footer && <footer className="sticky bottom-0 flex flex-wrap justify-end gap-3 border-t border-border bg-card p-4">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** Only display validation text authored by the form. */
export class FormValidationError extends Error {}

export type SaveRecord = (data: FormData) => Promise<void> | void;

export function RecordSheet({ title, onClose, onSave, children, description, submitLabel = "Save record" }: {
  title: string; onClose: () => void; onSave: SaveRecord; children: ReactNode; description?: ReactNode; submitLabel?: string;
}) {
  const id = useId();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return <Sheet open title={title} onClose={onClose} footer={<>
    <button type="button" onClick={onClose} disabled={saving}
      className="!w-auto !rounded-lg !border !border-border-strong !bg-card !px-4 !py-2 !font-semibold !text-foreground hover:!bg-surface">Cancel</button>
    <button type="submit" form={id} disabled={saving} className="!w-auto !rounded-lg !border !border-primary !bg-primary !px-4 !py-2 !font-semibold !text-primary-foreground">
      {saving ? "Saving..." : submitLabel}
    </button>
  </>}>
    {description && <div className="mb-4 rounded-lg bg-surface p-3 text-sm text-muted-foreground [&_p]:!m-0">{description}</div>}
    <form id={id} className="[&_label]:grid [&_label]:gap-1.5 [&_label]:text-sm [&_label]:font-medium [&_input]:rounded-md [&_input]:border [&_input]:border-input [&_input]:p-2 [&_select]:border [&_select]:p-2 [&_textarea]:border [&_textarea]:p-2"
      onSubmit={async event => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError("");
        try {
          await onSave(new FormData(event.currentTarget));
          if (mounted.current) onClose();
        } catch (cause) {
          setError(cause instanceof FormValidationError ? cause.message : "Could not save the record. Check the fields and try again.");
          setSaving(false);
        }
      }}>
      {children}
      {error && <p role="alert">{error}</p>}
    </form>
  </Sheet>;
}
