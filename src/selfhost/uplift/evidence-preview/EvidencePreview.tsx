import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Download, Eye, Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { RowButton } from "@/components/ui/empty-state";
import { startPreview, pdfFragment, previewMessage, stepZoom, ZOOM_STEPS, type LoadedPreview } from "./preview";

type Row = Record<string, string>;
type State = { status: "idle" | "loading" } | { status: "ready"; loaded: LoadedPreview } | { status: "error"; error: unknown };

const tool = "!inline-flex !w-auto items-center gap-1 !rounded-md !border !border-border-strong !bg-card !px-2 !py-1 !text-xs !font-semibold !text-foreground hover:!bg-surface disabled:!opacity-50";

/**
 * Inline preview of a sealed image or PDF. Bytes load only after the user
 * opens the viewer, and the object URL is revoked when it closes, the file
 * or version changes, or the component unmounts.
 */
export function EvidencePreview({ row, version, label, defaultOpen = false, compact = false, onClose }: {
  row: Row; version?: number; label?: string; defaultOpen?: boolean; compact?: boolean; onClose?: () => void;
}) {
  const kind = row.previewKind;
  const [open, setOpen] = useState(defaultOpen);
  const [state, setState] = useState<State>({ status: "idle" });
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const viewer = useId();
  const title = row.title || "evidence";

  useEffect(() => {
    if (!open) return;
    setState({ status: "loading" });
    setZoom("fit");
    return startPreview(row.id, {
      version,
      onReady: loaded => setState({ status: "ready", loaded }),
      onError: error => setState({ status: "error", error }),
    });
  }, [open, row.id, row.digest, version]);

  if (kind !== "image" && kind !== "pdf") return null;
  const close = () => { setOpen(false); setState({ status: "idle" }); onClose?.(); };
  if (!open) return <RowButton onClick={() => setOpen(true)}>
    {label ?? (kind === "pdf" ? "Preview PDF" : "Preview image")}
  </RowButton>;

  const scale = zoom === "fit" ? 1 : zoom;
  const zoomTo = (next: number | "fit") => setZoom(next);
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (state.status !== "ready") return;
    if (event.key === "+" || event.key === "=") zoomTo(stepZoom(scale, 1));
    else if (event.key === "-" || event.key === "_") zoomTo(stepZoom(scale, -1));
    else if (event.key === "0") zoomTo(1);
    else if (event.key.toLowerCase() === "f") zoomTo("fit");
    else return;
    event.preventDefault();
  };
  const failure = state.status === "error" ? previewMessage(state.error) : null;
  const download = !version && (failure ? failure.download : true);
  const loaded = state.status === "ready" ? state.loaded : undefined;
  const zoomLabel = zoom === "fit" ? "Fit to width" : Math.round(zoom * 100) + "%";

  return <section aria-label={"Preview of " + title + (version ? ", version " + version : "")} data-evidence-preview=""
    className="grid min-w-0 gap-2 rounded-lg border border-border bg-card p-2">
    <div role="toolbar" aria-label="Preview controls" aria-controls={viewer} className="flex flex-wrap items-center gap-1.5" onKeyDown={keys}>
      <Eye size={14} aria-hidden="true" className="text-muted-foreground"/>
      <span className="mr-auto min-w-0 truncate text-xs font-semibold">{version ? "Version " + version : "Current version"}{loaded?.pages ? " · " + loaded.pages + (loaded.pages === 1 ? " page" : " pages") : ""}{loaded?.width ? " · " + loaded.width + " x " + loaded.height + " px" : ""}</span>
      <button type="button" className={tool} aria-label="Zoom out" title="Zoom out (-)" disabled={!loaded || scale <= ZOOM_STEPS[0]}
        onClick={() => zoomTo(stepZoom(scale, -1))}><ZoomOut size={14} aria-hidden="true"/></button>
      <output aria-live="polite" className="min-w-16 text-center text-xs tabular-nums">{zoomLabel}</output>
      <button type="button" className={tool} aria-label="Zoom in" title="Zoom in (+)" disabled={!loaded || scale >= ZOOM_STEPS.at(-1)!}
        onClick={() => zoomTo(stepZoom(scale, 1))}><ZoomIn size={14} aria-hidden="true"/></button>
      <button type="button" className={tool} aria-pressed={zoom === "fit"} title="Fit to width (F)" disabled={!loaded}
        onClick={() => zoomTo("fit")}><Maximize2 size={14} aria-hidden="true"/>Fit</button>
      <button type="button" className={tool} aria-pressed={zoom === 1} title="Actual size (0)" disabled={!loaded}
        onClick={() => zoomTo(1)}>100%</button>
      {download && <a className={tool + " !no-underline"} href={"/api/file/" + encodeURIComponent(row.id)}>
        <Download size={14} aria-hidden="true"/>Download</a>}
      <button type="button" className={tool} onClick={close}><X size={14} aria-hidden="true"/>Close preview</button>
    </div>
    <div id={viewer} role="region" tabIndex={0} onKeyDown={keys}
      aria-label={(kind === "pdf" ? "PDF" : "Image") + " viewer. Plus and minus zoom, 0 shows actual size, F fits to width."}
      aria-busy={state.status === "loading"}
      className={"min-h-24 overflow-auto rounded-md bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary " + (compact ? "max-h-[50vh]" : "max-h-[70vh]")}>
      {state.status === "loading" && <p role="status" className="!m-0 p-4 text-sm">Checking and loading the sealed file...</p>}
      {failure && <p role="alert" className="!m-0 p-4 text-sm">{failure.message}</p>}
      {loaded?.kind === "image" && <img src={loaded.url} alt={"Preview of " + title}
        draggable={false} decoding="async" referrerPolicy="no-referrer"
        onError={() => setState({ status: "error", error: new Error("decode") })}
        style={zoom === "fit" ? { maxWidth: "100%", height: "auto" } : { width: Math.max(1, Math.round((loaded.width ?? 800) * zoom)), maxWidth: "none", height: "auto" }}
        className="mx-auto block"/>}
      {loaded?.kind === "pdf" && <iframe key={String(zoom)} title={"PDF preview of " + title}
        src={loaded.url + pdfFragment(zoom)} referrerPolicy="no-referrer"
        className={"block w-full border-0 bg-card " + (compact ? "h-[50vh]" : "h-[70vh]")}/>}
    </div>
    {loaded && <p className="!m-0 text-xs text-muted-foreground">Checked against the sealed SHA-256 fingerprint before display. Scripts, forms and embedded files are never shown inline.</p>}
  </section>;
}
