import { RecordSheet, type SaveRecord } from "@/components/ui/sheet";

/** Starts an access review campaign from a side sheet. */
export function Access({onSave, onClose}:{onSave:SaveRecord; onClose:()=>void}) {
  return (
    <RecordSheet title="Start an access review" submitLabel="Start review" onClose={onClose}
      description={<p>Add active people with email addresses in People first. Accounts already pending for this system are skipped. Assign reviewers after creating the entries. A Rejected decision opens a remediation item.</p>}
      onSave={onSave}>
      <label>
        System to review
        <input name="System" required maxLength={200} />
      </label>
    </RecordSheet>
  );
}
