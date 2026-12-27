export const supported = ["controls","risks","actions","policies","vendors","assets","people",
  "evidence-vault","evidence-mapping","audits","access","integrations","control-crosswalk"];

// Internal receipts travel with a local recovery backup only. The Cloud ZIP
// has its own source identity and must never receive local undo instructions.
export const ledgerKinds = ["cloud-import","cloud-undo",...supported.map(kind=>"cloud-map-"+kind)];
