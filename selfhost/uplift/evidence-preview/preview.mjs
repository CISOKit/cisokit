/**
 * Decide whether sealed evidence bytes are safe to render inline.
 *
 * Only raster images and PDFs without active content qualify. The decision is
 * made from the decrypted bytes, never from the stored name or MIME type.
 * Anything that cannot be inspected falls back to a controlled download.
 */
import { inflateSync } from "node:zlib";

export const MAX_PREVIEW_PIXELS = 50_000_000;
export const MAX_PREVIEW_SIDE = 16384;
const MAX_INFLATED = 64 * 1024 * 1024;

const be16 = (b, i) => b.readUInt16BE(i);
const le16 = (b, i) => b.readUInt16LE(i);
const le24 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

function jpegSize(bytes) {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) marker = bytes[++i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = be16(bytes, i + 2);
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: be16(bytes, i + 5), width: be16(bytes, i + 7) };
    i += 2 + length;
  }
  return null;
}

function webpSize(bytes) {
  if (bytes.length < 30) return null;
  const chunk = bytes.toString("latin1", 12, 16);
  if (chunk === "VP8 ") return { width: le16(bytes, 26) & 0x3fff, height: le16(bytes, 28) & 0x3fff };
  if (chunk === "VP8L") {
    const [b0, b1, b2, b3] = [bytes[21], bytes[22], bytes[23], bytes[24]];
    return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
  }
  if (chunk === "VP8X") return { width: 1 + le24(bytes, 24), height: 1 + le24(bytes, 27) };
  return null;
}

/** Identify a raster image by its signature and read its dimensions. */
export function imageInfo(bytes) {
  const hex = bytes.subarray(0, 12).toString("hex");
  let mime, size;
  try {
    if (hex.startsWith("89504e470d0a1a0a") && bytes.toString("latin1", 12, 16) === "IHDR") {
      mime = "image/png";
      size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    } else if (hex.startsWith("ffd8ff")) {
      mime = "image/jpeg";
      size = jpegSize(bytes);
    } else if (/^474946383[79]61/.test(hex) && bytes.length >= 10) {
      mime = "image/gif";
      size = { width: le16(bytes, 6), height: le16(bytes, 8) };
    } else if (/^52494646.{8}57454250/.test(hex)) {
      mime = "image/webp";
      size = webpSize(bytes);
    } else return null;
  } catch {
    size = null;
  }
  return { mime, ...(size ?? { width: 0, height: 0 }) };
}

// Name tokens that make a PDF interactive: scripts, launch and submit actions,
// embedded payloads, rich media and dynamic forms.
const ACTIVE = /\/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|AA|SubmitForm|ImportData|GoToE|GoToR|Sound|Movie|Rendition)(?![A-Za-z0-9#_.-])/;

// PDF names may hide letters behind #xx escapes, such as /J#61vaScript.
export function decodeNames(text) {
  return text.replace(/\/[^\s/[\]<>(){}%]+/g, name =>
    name.replace(/#([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
}

/**
 * Inspect a PDF for active content, including inside Flate compressed
 * streams. Object streams that cannot be decoded block inline rendering,
 * since they could carry hidden dictionaries.
 */
export function pdfInfo(bytes) {
  const text = bytes.toString("latin1");
  if (!/^%PDF-[12]\.\d/.test(text)) return { ok: false, reason: "invalid" };
  if (!text.slice(-2048).includes("%%EOF")) return { ok: false, reason: "invalid" };
  const scanned = [decodeNames(text)];
  let budget = MAX_INFLATED;
  const stream = /stream\r?\n/g;
  let match;
  while ((match = stream.exec(text))) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) break;
    // The stream dictionary runs from the object header to the stream keyword.
    const dict = decodeNames(text.slice(Math.max(0, text.lastIndexOf("obj", match.index)), match.index));
    const filters = dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/)?.[1] ?? "";
    const objectStream = /\/Type\s*\/ObjStm\b/.test(dict);
    stream.lastIndex = end + 9;
    if (!filters) continue;
    const names = filters.match(/\/[A-Za-z0-9]+/g) ?? [];
    if (names.length !== 1 || !/^\/(?:FlateDecode|Fl)$/.test(names[0])) {
      if (objectStream) return { ok: false, reason: "uninspectable" };
      continue;
    }
    try {
      const output = inflateSync(bytes.subarray(start, end), { maxOutputLength: budget, finishFlush: 2 });
      budget -= output.length;
      scanned.push(decodeNames(output.toString("latin1")));
    } catch (error) {
      if (error?.code === "ERR_BUFFER_TOO_LARGE" || budget <= 0) return { ok: false, reason: "too-complex" };
      if (objectStream) return { ok: false, reason: "uninspectable" };
    }
  }
  const all = scanned.join("\n");
  if (/\/Encrypt\b/.test(all)) return { ok: false, reason: "encrypted" };
  if (ACTIVE.test(all)) return { ok: false, reason: "active-content" };
  const pages = (all.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  return { ok: true, kind: "pdf", mime: "application/pdf", pages };
}

/**
 * Returns { ok:true, kind, mime, ... } for bytes that may render inline, or
 * { ok:false, reason } with one of unsupported, dimensions, invalid,
 * encrypted, active-content, uninspectable or too-complex.
 */
export function inspectPreview(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) return { ok: false, reason: "invalid" };
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return pdfInfo(bytes);
  const image = imageInfo(bytes);
  if (!image) return { ok: false, reason: "unsupported" };
  const { width, height } = image;
  if (!(width >= 1 && height >= 1 && width <= MAX_PREVIEW_SIDE && height <= MAX_PREVIEW_SIDE && width * height <= MAX_PREVIEW_PIXELS))
    return { ok: false, reason: "dimensions" };
  return { ok: true, kind: "image", mime: image.mime, width, height };
}

/**
 * Headers for preview bytes. The SPA reads them with fetch and renders a
 * typed Blob. Direct navigation downloads instead of rendering same-origin.
 */
export function previewHeaders(res, info) {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Disposition": "attachment; filename=\"preview." + (info.kind === "pdf" ? "pdf" : info.mime.split("/")[1]) + "\"",
    "X-Preview-Kind": info.kind,
    ...(info.kind === "image" ? { "X-Preview-Width": String(info.width), "X-Preview-Height": String(info.height) } : {}),
    ...(info.kind === "pdf" ? { "X-Preview-Pages": String(info.pages) } : {}),
  });
  res.type(info.mime);
}
