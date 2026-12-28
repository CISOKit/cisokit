import { ActionDialog, type ActionField } from "@/components/ui/ActionDialog";

export type BulkEdit = "Owner" | "Cadence days" | "Done" | "Approved" | "Rejected";

export function bulkField(edit: BulkEdit): ActionField | undefined {
  if (edit === "Owner") return { label: "Owner", limit: 200 };
  if (edit === "Cadence days") return {
    label: "Test interval in days", numeric: true, limit: 4,
    validate: value => /^[1-9]\d{0,3}$/.test(value) ? undefined : "Enter a whole number from 1 to 9999.",
  };
}

export function BulkEditSheet({ title, edit, ids, names, onApply, onClose }: {
  title: string; edit: BulkEdit; ids: string[]; names: string[];
  onApply: (value: string) => Promise<unknown>; onClose: () => void;
}) {
  const field = bulkField(edit);
  return <ActionDialog title={title} drawer={!!field} field={field} submit={field ? "Apply changes" : title}
    description={<div className="grid gap-3">
      <details open className="compliance-list"><summary>{ids.length} selected {ids.length === 1 ? "record" : "records"}</summary>
      <ul className="max-h-48 overflow-auto break-words" tabIndex={0} aria-label="Records to update">
        {names.map((name, index) => <li key={ids[index]}>{name}</li>)}
      </ul></details>
      {edit === "Owner" ? "This replaces the current owner on each record." :
        edit === "Cadence days" ? "Set the interval for each control to 1 through 9999 days." :
        edit === "Rejected" ? "Reject access for these accounts and initiate any required removal work?" :
        edit === "Approved" ? "Approve continued access for these accounts?" : "Mark all selected actions as done?"}
    </div>}
    onApply={onApply} onClose={onClose} failure="Could not apply changes. Check your access and selection, then try again."/>;
}
