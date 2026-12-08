"use client";
/**
 * Trip recap card: a 1080 × 1920 story image (WhatsApp status, Instagram story) drawn on a
 * canvas in the browser from numbers the engine already computed. Nothing is sent anywhere.
 */
export interface RecapInput {
  tripName: string;
  dates: string;
  stops: string[];
  total: string;
  facts: string; // "6 days · 9 expenses · 4 people"
  people: { name: string; amount: number; label: string }[]; // spent (consumed), largest first
  topCategory: string | null; // "Stay · 71%"
  biggest: string | null; // "Jaipur hotel booking · ₹9,000"
  settled: string; // "Settled in 3 payments"
  final: boolean;
  site: string;
}

const W = 1080;
const H = 1920;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";
const BAR_COLORS = ["#a5b4fc", "#fdba74", "#6ee7b7", "#f9a8d4", "#93c5fd", "#fcd34d"];

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    cut[maxLines - 1] = cut[maxLines - 1].replace(/\s*\S*$/, "") + "…";
    return cut;
  }
  return lines;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawRecap(r: RecapInput): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const X = 90;

  // Background: the app's indigo, with a soft saffron glow.
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, "#4f46e5");
  bg.addColorStop(0.55, "#3730a3");
  bg.addColorStop(1, "#1e1b4b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W - 80, 260, 10, W - 80, 260, 520);
  glow.addColorStop(0, "rgba(247,134,27,0.45)");
  glow.addColorStop(1, "rgba(247,134,27,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.font = `600 36px ${FONT}`;
  ctx.fillText(r.final ? "TRIP RECAP" : "TRIP SO FAR", X, 170);

  ctx.fillStyle = "#ffffff";
  ctx.font = `800 96px ${FONT}`;
  let y = 280;
  for (const line of wrap(ctx, r.tripName, W - 2 * X, 2)) {
    ctx.fillText(line, X, y);
    y += 104;
  }
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.font = `500 38px ${FONT}`;
  ctx.fillText(r.dates, X, y);
  y += 90;

  // Route: dots joined by a line, names under them (up to 5 stops; the rest summarised).
  const shown = r.stops.length > 5 ? [...r.stops.slice(0, 4), r.stops[r.stops.length - 1]] : r.stops;
  if (shown.length >= 2) {
    const gap = (W - 2 * X - 60) / (shown.length - 1);
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 6;
    ctx.setLineDash([2, 18]);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(X + 30, y);
    ctx.lineTo(X + 30 + gap * (shown.length - 1), y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = `600 30px ${FONT}`;
    ctx.textAlign = "center";
    shown.forEach((name, i) => {
      const cx = X + 30 + gap * i;
      ctx.fillStyle = i === 0 || i === shown.length - 1 ? "#ffffff" : "#f7861b";
      ctx.beginPath();
      ctx.arc(cx, y, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      const label = wrap(ctx, name, gap - 8 || 300, 1)[0];
      ctx.fillText(label, Math.min(Math.max(cx, X + 60), W - X - 60), y + 62);
    });
    ctx.textAlign = "left";
    if (r.stops.length > 5) {
      ctx.fillStyle = "rgba(255,255,255,0.6)";
      ctx.font = `500 28px ${FONT}`;
      ctx.fillText(`${r.stops.length} stops in all`, X, y + 110);
    }
    y += 150;
  }

  // Total.
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.font = `600 34px ${FONT}`;
  ctx.fillText("Spent together", X, y + 40);
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 150px ${FONT}`;
  ctx.fillText(r.total, X - 6, y + 190);
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.font = `500 36px ${FONT}`;
  ctx.fillText(r.facts, X, y + 250);
  y += 300;

  // Per-person card.
  const people = r.people.slice(0, 6);
  const cardH = 90 + people.length * 80;
  ctx.fillStyle = "rgba(255,255,255,0.1)";
  roundRect(ctx, X - 30, y, W - 2 * X + 60, cardH, 40);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.font = `600 30px ${FONT}`;
  ctx.fillText("WHO SPENT WHAT", X + 10, y + 64);
  const max = Math.max(1, ...people.map((p) => p.amount));
  people.forEach((p, i) => {
    const py = y + 120 + i * 80;
    ctx.fillStyle = "#ffffff";
    ctx.font = `600 36px ${FONT}`;
    ctx.fillText(wrap(ctx, p.name, 230, 1)[0], X + 10, py + 12);
    const barX = X + 260;
    const barW = W - 2 * X - 260 - 210;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    roundRect(ctx, barX, py - 14, barW, 28, 14);
    ctx.fill();
    ctx.fillStyle = BAR_COLORS[i % BAR_COLORS.length];
    roundRect(ctx, barX, py - 14, Math.max(28, (barW * p.amount) / max), 28, 14);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 34px ${FONT}`;
    ctx.textAlign = "right";
    ctx.fillText(p.label, W - X - 10, py + 12);
    ctx.textAlign = "left";
  });
  y += cardH + 56;

  // Facts.
  const facts: [string, string][] = [];
  if (r.topCategory) facts.push(["Most went on", r.topCategory]);
  if (r.biggest) facts.push(["Biggest spend", r.biggest]);
  facts.push(["Settling up", r.settled]);
  for (const [k, v] of facts) {
    if (y > H - 280) break;
    ctx.fillStyle = "rgba(255,255,255,0.65)";
    ctx.font = `600 30px ${FONT}`;
    ctx.fillText(k.toUpperCase(), X, y);
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 42px ${FONT}`;
    ctx.fillText(wrap(ctx, v, W - 2 * X, 1)[0], X, y + 56);
    y += 112;
  }

  // Footer.
  ctx.fillStyle = "#f7861b";
  roundRect(ctx, X, H - 150, 64, 64, 18);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 40px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillText("₹", X + 32, H - 104);
  ctx.textAlign = "left";
  ctx.font = `700 38px ${FONT}`;
  ctx.fillText("TripSplit", X + 88, H - 120);
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText(`Split fairly · ${r.site}`, X + 88, H - 80);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the image."))), "image/png"));
}

/** Share the image (phone share sheet: WhatsApp, Instagram…) or, where that isn't offered, download it. */
export async function shareOrDownload(blob: Blob, fileName: string, text: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], fileName, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], text });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return "downloaded";
}
