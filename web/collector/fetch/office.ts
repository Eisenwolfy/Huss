import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const OFFICE_KINDS = ["docx", "doc", "rtf", "odt", "xlsx", "xls", "ods"] as const;
export type OfficeKind = (typeof OFFICE_KINDS)[number];

export const OFFICE_NAMES: Record<OfficeKind, string> = {
  docx: "Word",
  doc: "Word",
  rtf: "Word",
  odt: "Word",
  xlsx: "Excel",
  xls: "Excel",
  ods: "Excel",
};

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const startsWith = (data: Uint8Array, bytes: readonly number[]) => bytes.every((byte, index) => data[index] === byte);

export const isArchive = (data: Uint8Array) => startsWith(data, ZIP) || startsWith(data, OLE);

function extensionOf(address: string) {
  try {
    return /\.([a-z0-9]{2,5})$/i.exec(new URL(address).pathname)?.[1].toLowerCase() ?? "";
  } catch {
    return "";
  }
}

export function officeKind(data: Uint8Array, address = "", contentType = ""): OfficeKind | null {
  const extension = extensionOf(address);
  const type = contentType.toLowerCase();
  const body = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (body.subarray(0, 5).toString("latin1") === "{\\rtf") return "rtf";
  if (startsWith(data, ZIP)) {
    if (body.includes("word/document.xml")) return "docx";
    if (body.includes("xl/workbook.xml")) return "xlsx";
    if (body.includes("opendocument.spreadsheet")) return "ods";
    if (body.includes("opendocument.text")) return "odt";
    return null;
  }
  if (startsWith(data, OLE)) {
    if (body.includes(Buffer.from("WordDocument", "utf16le"))) return "doc";
    if (body.includes(Buffer.from("Workbook", "utf16le"))) return "xls";
    if (extension === "xls" || /excel/.test(type)) return "xls";
    if (extension === "doc" || /msword/.test(type)) return "doc";
    return null;
  }
  return null;
}

export type Converter = (data: Uint8Array, extension: string) => Promise<Uint8Array | null>;

export async function officeToPdf(data: Uint8Array, extension: string, binary = "soffice"): Promise<Uint8Array | null> {
  const folder = mkdtempSync(join(tmpdir(), "hus-office-"));
  try {
    writeFileSync(join(folder, `file.${extension}`), data);
    const done = await new Promise<boolean>((resolve) => {
      const child = spawn(
        binary,
        [
          `-env:UserInstallation=${pathToFileURL(join(folder, "profile")).href}`,
          "--headless",
          "--convert-to",
          "pdf",
          "--outdir",
          folder,
          join(folder, `file.${extension}`),
        ],
        { stdio: "ignore" },
      );
      const timer = setTimeout(() => child.kill("SIGKILL"), 90_000);
      child.on("error", () => resolve(false));
      child.on("exit", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    });
    const out = join(folder, "file.pdf");
    return done && existsSync(out) ? new Uint8Array(readFileSync(out)) : null;
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}
