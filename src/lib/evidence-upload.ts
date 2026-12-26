import { attachmentProblem } from "../../selfhost/attachment.mjs";

let nextUploadId = 0;
export type Upload = {id: number; file: File; status: "queued" | "uploading" | "saved" | "failed"; reason?: string};

export function checkFile(file: File) {
  return attachmentProblem(file.name, file.size, file.type);
}

export function queueFiles(files: File[]): Upload[] {
  return files.map(file => {
    const reason = checkFile(file);
    return {id:++nextUploadId, file, status:reason ? "failed" : "queued", reason};
  });
}

export async function saveQueue(items: Upload[], save: (file: File, index: number) => Promise<void>, update: (items: Upload[]) => void) {
  const next = [...items];
  for (const [index, item] of items.entries()) {
    if (item.status !== "queued") continue;
    next[index] = {...item, status:"uploading"};
    update([...next]);
    try {
      await save(item.file, index);
      next[index] = {...item, status:"saved"};
    } catch (error) {
      next[index] = {...item, status:"failed", reason:error instanceof Error ? error.message : "Upload failed"};
    }
    update([...next]);
  }
  const failed = next.filter(item => item.status === "failed");
  const count = next.length - failed.length;
  return count + (count === 1 ? " file saved" : " files saved") +
    (failed.length ? ", " + failed.length + " failed: " + [...new Set(failed.map(item => item.reason))].join(", ") : "");
}

export function encodeFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onabort = reader.onerror = () => reject(Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}
