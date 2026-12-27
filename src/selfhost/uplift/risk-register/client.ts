/**
 * Requests for the Risk Register lifecycle routes. Failures carry the message the
 * API wrote for people, so dialogs can show why a step is blocked.
 */
import { FormValidationError } from "@/components/ui/sheet";

const FALLBACK: Record<number, string> = {
  400: "Check the details and try again.",
  403: "Your role cannot make this change.",
  404: "This record no longer exists. Reload the register.",
  409: "This record changed. Reload and try again.",
};

export async function riskPost<T = unknown>(path: string, body: Record<string, unknown>): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/" + path, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new FormValidationError("Check your connection and try again.");
  }
  const payload = await response.json().catch(() => null) as { message?: unknown; blockers?: unknown } | null;
  if (!response.ok) {
    const blockers = Array.isArray(payload?.blockers) ? payload!.blockers.filter((b): b is string => typeof b === "string") : [];
    const message = blockers.length > 1 ? blockers.join(" ") : typeof payload?.message === "string" ? payload.message : "";
    throw new FormValidationError(message || FALLBACK[response.status] || "Could not save. Try again.");
  }
  return payload as T;
}

export async function riskGet<T = unknown>(path: string): Promise<T> {
  const response = await fetch("/api/" + path, { credentials: "same-origin" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

/** Reloads the page so every panel reads the saved state. Drawer state lives in the URL. */
export const reloadRegister = () => location.reload();
