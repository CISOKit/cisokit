export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ENCODED = Math.ceil(MAX_FILE_BYTES / 3) * 4;

// Browser checks provide feedback only. The API validates the decoded bytes independently.
export function attachmentProblem(name, size, mime = "") {
  if (!Number.isSafeInteger(size) || size <= 0) return "Empty file";
  if (size > MAX_FILE_BYTES) return "Too large (25 MiB limit)";
  if (typeof name !== "string" || !name.trim() || name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(name) || typeof mime !== "string" || mime.length > 255)
    return "Invalid file name or type";
  if (/\.(html?|svg|exe|dll|com|msi|bat|cmd|scr|ps1|vbs|jar|sh|bash|js|jse|mjs|cjs|hta|wsf|lnk|app|apk|dmg|class|py|pl|php|reg|pif|vbe|psm1)(?:[. ]*$|:)/i.test(name.trim()) ||
      /^(application\/(x-msdownload|x-dosexec|x-executable|x-msdos-program|x-sh|x-shellscript|java-archive|javascript)|text\/(javascript|html)|image\/svg\+xml)$/i.test(mime.split(";")[0].trim()))
    return "Executable file type";
  return "";
}

// Names and MIME types can be omitted or forged. Only accept recognized binary families or text.
function recognized(bytes) {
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

const families = [
  ["png", "image/png", "89504e470d0a1a0a"],
  ["jpg jpeg jfif", "image/jpeg", "ffd8ff"],
  ["gif", "image/gif", "47494638"],
  ["webp", "image/webp", "52494646"],
  ["tif tiff", "image/tiff", "49492a00|4d4d002a"],
  ["pdf", "application/pdf", "255044462d"],
  ["doc xls ppt", "application/msword application/vnd.ms-excel application/vnd.ms-powerpoint", "d0cf11e0a1b11ae1"],
  ["zip docx xlsx pptx odt ods odp", "application/zip application/x-zip-compressed", "504b"],
  ["gz tgz", "application/gzip application/x-gzip", "1f8b08"],
  ["txt csv tsv log json xml md yaml yml", "text/plain text/csv application/json text/xml application/xml", ""],
];

export function supportedContent(bytes, filename = "", mime = "") {
  if (!recognized(bytes)) return false;
  const prefix = bytes.subarray(0,12).toString("hex");
  const ext = filename.includes(".") ? filename.trim().toLowerCase().split(".").pop() : "";
  const type = mime.split(";")[0].trim().toLowerCase();
  const actual = families.find(([, , magic]) => magic.split("|").some(p => prefix.startsWith(p)));
  const named = families.find(([extensions]) => extensions.split(" ").includes(ext));
  const declared = families.find(([,types]) => types.split(" ").includes(type));
  if (named && named !== actual) return false;
  if (type === "application/vnd.ms-excel" && ext === "csv") return true;
  if (declared && declared !== actual) return false;
  if (/^(image|audio|video|font)\//.test(type) && !declared) return false;
  if (type.startsWith("application/") && !declared &&
      !/^application\/(octet-stream|x-zip|rtf|yaml|x-yaml|x-gzip|vnd\.(openxmlformats-officedocument|oasis)\..+)$/.test(type)) return false;
  if (type.startsWith("text/") && actual[2]) return false;
  if (/^application\/vnd\.(openxmlformats|oasis)/.test(type) && actual[2] !== "504b") return false;
  const office = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":"docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":"pptx",
  }[type];
  if (typeof office === "string" && ext && office !== ext) return false;
  const directory = {docx:"word/", xlsx:"xl/", pptx:"ppt/"}[office || ext];
  return typeof directory !== "string" || (bytes.includes("[Content_Types].xml") && bytes.includes(directory));
}
