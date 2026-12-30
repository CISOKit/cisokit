import { checkFile, encodeFile, type Upload } from "@/lib/evidence-upload";
import { RequestError, sample } from "../../api";

export type Item = Omit<Upload,"status"> & {
  status: Upload["status"] | "cancelled";
  progress?: number;
};

export async function sendFile(path:string, fields:object, file:File, signal:AbortSignal, progress:(percent:number)=>void) {
  if (sample) throw new RequestError(405);
  const error = checkFile(file);
  if (error) throw Error(error);
  signal.throwIfAborted();
  const meta = {...fields, filename:file.name, mimeType:file.type, size:file.size};
  // Older HTTP installations lack Web Crypto. The API also hashes legacy uploads.
  const hash = globalThis.crypto?.subtle && await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
  const sha256 = hash && Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,"0")).join("");
  const payload = sha256
    ? new Blob([JSON.stringify({...meta,sha256}),"\n",file],{type:"application/octet-stream"})
    : new Blob([JSON.stringify({...meta,file:await encodeFile(file)})],{type:"application/json"});
  signal.throwIfAborted();
  return new Promise<{version?:number; digest:string}>((resolve,reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open("POST","/api/"+path);
    xhr.responseType = "json";
    xhr.timeout = 10 * 60 * 1000;
    xhr.upload.onprogress = e => progress(Math.min(100,Math.floor(100 * e.loaded / payload.size)));
    xhr.upload.onload = () => progress(100);
    xhr.onload = () => {
      if (xhr.status !== 200) reject(new RequestError(xhr.status));
      else if (!xhr.response?.id || !xhr.response.digest || (sha256 && xhr.response.digest !== sha256))
        reject(Error("The saved fingerprint could not be confirmed. Check the vault before retrying."));
      else resolve(xhr.response);
    };
    xhr.onabort = () => reject(Error("Upload cancelled"));
    xhr.onerror = xhr.ontimeout = () => reject(Error("Save unconfirmed. Check the vault before retrying."));
    xhr.onloadend = () => signal.removeEventListener("abort",abort);
    signal.addEventListener("abort",abort,{once:true});
    xhr.send(payload);
  });
}

export function uploadError(error:unknown) {
  if (error instanceof RequestError) {
    if (error.status === 400) return "Check the file contents, type and selected control.";
    if (error.status === 413) return "File exceeds the upload limit.";
    if (error.status === 403) return "No permission to upload.";
    if (error.status === 401) return "Sign in again to upload.";
    return "Save unconfirmed. Check the vault before retrying.";
  }
  return error instanceof Error ? error.message : "Upload failed";
}

export async function runQueue(items:Item[], fields:FormData, pending:Map<number,AbortController>,
  update:(id:number,patch:Partial<Item>)=>void) {
  const queued = items.filter(item => item.status === "queued");
  for (const item of queued) pending.set(item.id,new AbortController());
  const failures = items.filter(item => item.status === "failed").map(item => item.reason || "Upload failed");
  let saved = 0, cancelled = 0;
  for (const [index,{id,file}] of items.entries()) {
    const controller = pending.get(id);
    if (!controller) continue;
    try {
      if (controller.signal.aborted) { cancelled++; continue; }
      update(id,{status:"uploading",progress:0});
      const Owner = String(fields.get("owner-"+index) || "").trim() || fields.get("Owner");
      const Control = fields.get("control-"+index) || fields.get("Control");
      await sendFile("data/evidence-vault",{Owner,Control,title:file.name},file,controller.signal,
        progress => update(id,{progress}));
      update(id,{status:"saved"});
      saved++;
    } catch (error) {
      if (controller.signal.aborted) { cancelled++; update(id,{status:"cancelled"}); }
      else {
        update(id,{status:"failed",reason:uploadError(error)});
        failures.push(uploadError(error));
      }
    } finally { pending.delete(id); }
  }
  return saved + (saved === 1 ? " file saved" : " files saved") +
    (failures.length ? ", " + failures.length + " failed: " + [...new Set(failures)].join(", ") : "") +
    (cancelled ? ", " + cancelled + " cancelled" : "");
}
