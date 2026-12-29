/**
 * Send browser requests and keep the last response ID for diagnostics.
 * Sample mode rejects calls with a body before sending. The generic result
 * type describes the expected response without validating it at runtime.
 */
export let lastRequestId: string | null = null;
export class RequestError extends Error {
  constructor(public status: number, public problem?: import("./components/ActionError").Problem) {
    super("Request failed");
  }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  if (sample && body !== undefined) throw new RequestError(405);
  const response = await fetch(
    (sample && path !== "config" ? "/api/sample/" : "/api/") + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  lastRequestId = response.headers.get("X-Request-Id") || lastRequestId;
  if (!response.ok) {
    if (response.status === 423 && typeof window !== "undefined") {
      const locked = await response.clone().json().catch(() => null) as { code?: string } | null;
      window.dispatchEvent(new CustomEvent("cisokit-key-locked", { detail: locked?.code === "evidence-key-locked" ? "evidence-key-locked" : "key-locked" }));
    }
    const problem = response.status === 409 || path === "questionnaires" ? await response.json().catch(()=>null) : null;
    throw new RequestError(response.status, problem?.fix?.href?.startsWith("/") && !problem.fix.href.startsWith("//") ? problem : undefined);
  }
  return response.json();
}
export const sample = typeof location !== "undefined" && /^\/sample(?:\/|$)/.test(location.pathname);
