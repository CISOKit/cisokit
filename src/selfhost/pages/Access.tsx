import { RecordSheet } from "@/components/ui/sheet";

/** Starts an access review campaign from a side sheet. */
export function Access({action, onClose}:{action:(path:string,body:unknown,done:string,reload?:boolean)=>void; onClose:()=>void}) {
  return (
    <RecordSheet title="Start an access review" submitLabel="Start review" onClose={onClose}
      description={<p>Creates one entry per active person. A Rejected decision opens a remediation item.</p>}
      onSave={data => action("access/campaign", { System: data.get("System") }, "{n} review entries created.")}>
      <label>
        System to review
        <input name="System" required maxLength={200} />
      </label>
    </RecordSheet>
  );
}
