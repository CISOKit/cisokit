export function validAssignment(owner, due) {
  if (typeof owner !== "string" || owner.length > 160 || /[\x00-\x1f\ud800-\udfff]/u.test(owner)) return false;
  return due === "" || (!!owner.trim() && typeof due === "string" && /^\d{4}-\d\d-\d\d$/.test(due) &&
    Number.isFinite(Date.parse(due)) && new Date(due).toISOString().startsWith(due));
}
