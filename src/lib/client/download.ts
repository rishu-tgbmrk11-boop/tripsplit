import type { Snapshot } from "../dto";
import { csvFileName, tripCsv } from "../export";

/** Save the trip as a CSV file on this device (opens in Excel, Google Sheets or Numbers). */
export function downloadTripCsv(s: Snapshot) {
  const blob = new Blob([tripCsv(s)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = csvFileName(s);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
