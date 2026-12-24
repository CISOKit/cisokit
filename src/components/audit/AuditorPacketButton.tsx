import { auditorPacket, type PacketInput } from "@/lib/auditor-packet";
import { downloadCsv } from "@/lib/csv-cell";

export function downloadText(content: string, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type: type + ";charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AuditorPacketButton(props: PacketInput) {
  return <div className="flex flex-wrap gap-2" role="group" aria-label="Auditor packet">
    <button type="button" onClick={() => downloadText(auditorPacket(props).html, "text/html", "auditor-packet.html")}>Auditor packet HTML</button>
    <button type="button" onClick={() => downloadCsv(auditorPacket(props).csv, "auditor-packet.csv")}>Auditor packet CSV</button>
  </div>;
}
