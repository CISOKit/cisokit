import { sections, derived, adminKinds } from "./model.mjs";
export const staff = role => ["admin", "editor", "viewer"].includes(role);
export const outside = role => ["auditor", "guest"].includes(role);
export const readable = kind => Object.hasOwn(sections, kind) ||
  derived.includes(kind) || ["invites", "audit-samples"].includes(kind);

export function can(role, action, kind) {
  switch (action) {
    case "admin": return role === "admin";
    case "staff": return staff(role);
    case "read":
      if (!readable(kind)) return false;
      if (["invites", "events"].includes(kind)) return role === "admin";
      // Handlers project public trust fields and scope auditor rows to the session email.
      return staff(role) || (outside(role) && kind === "trust") || (role === "auditor" && kind === "auditor");
    case "write":
      return Object.hasOwn(sections, kind) &&
        (role === "admin" || (role === "editor" && !adminKinds.includes(kind)));
    default: return false;
  }
}
