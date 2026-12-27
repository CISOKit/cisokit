/**
 * Fetch screened preview bytes and expose them as a typed object URL.
 *
 * The API decides what may render. The browser checks again that the type,
 * size and leading bytes agree before creating a Blob with a fixed type, so
 * a response can never be reinterpreted as a page or script. Callers must
 * revoke the returned URL when the viewer closes or changes file.
 */
export const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

export type PreviewKind = "image" | "pdf";
export type LoadedPreview = {
  kind: PreviewKind; url: string; mime: string; bytes: number;
  width?: number; height?: number; pages?: number;
};
export type PreviewFailure = "blocked" | "integrity" | "missing" | "denied" | "network" | "unsupported";

const allowed: Record<string, { kind: PreviewKind; magic: RegExp }> = {
  "image/png": { kind: "image", magic: /^89504e470d0a1a0a/ },
  "image/jpeg": { kind: "image", magic: /^ffd8ff/ },
  "image/gif": { kind: "image", magic: /^474946383[79]61/ },
  "image/webp": { kind: "image", magic: /^52494646.{8}57454250/ },
  "application/pdf": { kind: "pdf", magic: /^255044462d/ },
};

export class PreviewError extends Error {
  constructor(public failure: PreviewFailure, public reason = "") {
    super("Preview unavailable");
  }
}

const reasons: Record<string, string> = {
  "active-content": "This PDF contains scripts, embedded files or interactive actions, so it is not shown inline.",
  encrypted: "This PDF is encrypted, so its contents cannot be checked for inline display.",
  uninspectable: "This PDF uses a structure that cannot be fully checked, so it is not shown inline.",
  "too-complex": "This PDF is too complex to check for inline display.",
  dimensions: "This image is too large to display inline.",
  invalid: "The file is not a readable image or PDF.",
  unsupported: "Inline preview supports PNG, JPEG, GIF, WebP and PDF files.",
};

/** Plain language for a failed preview. Download remains available unless integrity failed. */
export function previewMessage(error: unknown): { message: string; download: boolean } {
  if (!(error instanceof PreviewError)) return { message: "Preview interrupted. Try again or download the file.", download: true };
  switch (error.failure) {
    case "integrity": return { message: "The stored file does not match its sealed fingerprint. Do not rely on it until an administrator checks the original.", download: false };
    case "blocked": return { message: (reasons[error.reason] ?? reasons.unsupported) + " Download it to inspect it in a protected viewer.", download: true };
    case "unsupported": return { message: reasons.unsupported + " Download the file instead.", download: true };
    case "denied": return { message: "Your role cannot preview this file.", download: false };
    case "missing": return { message: "This file is no longer available. Refresh the vault.", download: false };
    default: return { message: "Preview interrupted. Try again or download the file.", download: true };
  }
}

export function previewPath(id: string, version?: number) {
  return "/api/evidence/" + encodeURIComponent(id) + "/preview" + (version ? "?version=" + version : "");
}

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
const count = (value: string | null) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export async function loadPreview(id: string, { version, signal, fetcher = fetch, createUrl = (blob: Blob) => URL.createObjectURL(blob) }: {
  version?: number; signal?: AbortSignal; fetcher?: typeof fetch; createUrl?: (blob: Blob) => string;
} = {}): Promise<LoadedPreview> {
  let response: Response;
  try {
    response = await fetcher(previewPath(id, version), {
      credentials: "same-origin", redirect: "error", cache: "no-store", signal,
      headers: { "X-CISOKit-Preview": "1" },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new PreviewError("network");
  }
  if (response.status === 415) {
    const body = await response.json().catch(() => null) as { reason?: unknown } | null;
    throw new PreviewError("blocked", typeof body?.reason === "string" ? body.reason : "");
  }
  if (response.status === 409) throw new PreviewError("integrity");
  if (response.status === 403 || response.status === 401) throw new PreviewError("denied");
  if (response.status === 404) throw new PreviewError("missing");
  if (!response.ok) throw new PreviewError("network");
  const mime = (response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  const type = allowed[mime];
  if (!type || response.headers.get("X-Preview-Kind") !== type.kind) throw new PreviewError("unsupported");
  const buffer = await response.arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength > MAX_PREVIEW_BYTES) throw new PreviewError("unsupported");
  if (!type.magic.test(hex(new Uint8Array(buffer, 0, Math.min(12, buffer.byteLength))))) throw new PreviewError("unsupported");
  return {
    kind: type.kind, mime, bytes: buffer.byteLength,
    url: createUrl(new Blob([buffer], { type: mime })),
    width: count(response.headers.get("X-Preview-Width")),
    height: count(response.headers.get("X-Preview-Height")),
    pages: count(response.headers.get("X-Preview-Pages")),
  };
}

/** Next zoom step in a direction, clamped to the first and last steps. */
export function stepZoom(current: number, direction: 1 | -1) {
  const steps = [...ZOOM_STEPS];
  if (direction > 0) return steps.find(step => step > current + 1e-6) ?? steps.at(-1)!;
  return [...steps].reverse().find(step => step < current - 1e-6) ?? steps[0];
}

/** PDF viewers read the initial scale from the fragment of the document URL. */
export function pdfFragment(zoom: number | "fit") {
  return zoom === "fit" ? "#view=FitH" : "#zoom=" + Math.round(zoom * 100);
}

/**
 * Start one preview load and return its disposer. Disposing aborts a pending
 * request, revokes a URL that arrives later and revokes the URL in use.
 */
export function startPreview(id: string, { version, onReady, onError, fetcher, createUrl, revokeUrl = url => URL.revokeObjectURL(url) }: {
  version?: number; onReady: (loaded: LoadedPreview) => void; onError: (error: unknown) => void;
  fetcher?: typeof fetch; createUrl?: (blob: Blob) => string; revokeUrl?: (url: string) => void;
}) {
  const controller = new AbortController();
  let url: string | undefined;
  loadPreview(id, { version, signal: controller.signal, fetcher, createUrl }).then(loaded => {
    if (controller.signal.aborted) return revokeUrl(loaded.url);
    url = loaded.url;
    onReady(loaded);
  }, error => {
    if (!controller.signal.aborted) onError(error);
  });
  return () => {
    controller.abort();
    if (url) revokeUrl(url);
    url = undefined;
  };
}
