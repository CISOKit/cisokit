// Browser checks provide feedback only. The API validates the decoded bytes independently.
export function attachmentProblem(name, size, mime = "") {
  if (!size) return "Empty file";
  if (size > 4000000) return "Too large (4 MB limit)";
  if (typeof name !== "string" || !name.trim() || /[\x00-\x1f]/.test(name) || typeof mime !== "string")
    return "Invalid file name or type";
  if (/\.(exe|dll|com|msi|bat|cmd|scr|ps1|vbs|jar|sh|bash|js|jse|mjs|cjs|hta|wsf|lnk|app|apk|dmg|class|py|pl|php|reg|pif|vbe|psm1)(?:[. ]*$|:)/i.test(name.trim()) ||
      /^(application\/(x-msdownload|x-dosexec|x-executable|x-msdos-program|x-sh|x-shellscript|java-archive|javascript)|text\/javascript)$/i.test(mime.split(";")[0].trim()))
    return "Executable file type";
  return "";
}

// Names and MIME types can be omitted or forged. Only accept recognized binary families or text.
export function supportedContent(bytes) {
  const prefix = bytes.subarray(0, 12).toString("hex");
  if (/^(4d5a|7f454c46|cafebabe|feedface|feedfacf|cefaedfe|cffaedfe)/i.test(prefix)) return false;
  if (/^(255044462d|89504e470d0a1a0a|ffd8ff|474946383[79]61|49492a00|4d4d002a|d0cf11e0a1b11ae1|1f8b08)/.test(prefix)) return true;
  if (/^504b(0304|0506)/.test(prefix)) return !bytes.includes("META-INF/MANIFEST.MF");
  if (prefix.startsWith("52494646") && prefix.endsWith("57454250")) return true;
  try {
    const encoding = prefix.startsWith("fffe") ? "utf-16le" : prefix.startsWith("feff") ? "utf-16be" : "utf-8";
    const text = new TextDecoder(encoding, {fatal:true}).decode(bytes);
    return !text.includes("\0") && !/^\s*(#!|@?echo\s+off\b|#requires\b|<\?php\b)/i.test(text);
  } catch {
    return false;
  }
}
