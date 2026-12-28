import { useState, type ReactNode } from "react";
import { Drawer } from "@/components/ui/drawer";
import "./admin.css";

export function MetricDetails({ title, trigger, children, tile = false, accessibleName }: {
  title: string; trigger: ReactNode; children: ReactNode; tile?: boolean; accessibleName?: string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={tile ? "admin-tile" : "admin-detail"} aria-haspopup="dialog" aria-label={accessibleName}
      onClick={() => setOpen(true)}>{trigger}</button>
    <Drawer open={open} title={title} onClose={() => setOpen(false)} className="admin-drawer">
      <div className="grid gap-3 [overflow-wrap:anywhere]" onClick={event => {
        if (event.target instanceof Element && event.target.closest("a[href]")) setOpen(false);
      }}>{children}</div>
    </Drawer>
  </>;
}

export function MetricValue({ label, value }: { label: string; value: number | string }) {
  return <><span>{label}</span><strong>{value}</strong></>;
}
