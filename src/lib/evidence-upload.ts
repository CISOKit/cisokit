export type Upload = {file: File; status: "queued" | "uploading" | "saved" | "failed"; reason?: string};

export function checkFile(file: File) {
  if (!file.size) return "Empty file";
  if (file.size > 4000000) return "Too large (4 MB limit)";
  if (/\.(exe|dll|com|msi|bat|cmd|scr|ps1|vbs|jar)$/i.test(file.name.trim()) ||
      /^(application\/(x-msdownload|x-dosexec|x-executable|x-msdos-program))$/i.test(file.type)) return "Executable file type";
  return "";
}

export function queueFiles(files: File[]): Upload[] {
  return files.map(file => {
    const reason = checkFile(file);
    return {file, status:reason ? "failed" : "queued", reason};
  });
}

export async function saveQueue(items: Upload[], save: (file: File) => Promise<void>, update: (items: Upload[]) => void) {
  const next = [...items];
  for (const [index, item] of items.entries()) {
    if (item.status !== "queued") continue;
    next[index] = {...item, status:"uploading"};
    update([...next]);
    try {
      await save(item.file);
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
    reader.onerror = () => reject(Error("Could not read the file"));
    reader.readAsDataURL(file);
  });
}
