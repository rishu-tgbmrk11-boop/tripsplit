"use client";
import { ArrowRight, Check, Copy, FileSpreadsheet, ImageIcon, Lock, LockOpen, MessageCircle, QrCode, Share2, Smartphone, Sparkles, Undo2 } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { CATEGORIES } from "@/lib/engine";
import { CATEGORY_LABEL } from "@/lib/labels";
import { daysBetween, formatDateTime, formatPlainDate } from "@/lib/time";
import { drawRecap, shareOrDownload } from "@/lib/client/recap";
import { clientId } from "@/lib/client/api";
import { downloadTripCsv } from "@/lib/client/download";
import { Avatar, Button, Card, cx, SectionTitle, Sheet } from "../ui";
import { useT } from "./context";
import { CATEGORY_COLOR } from "./meta";

function upiLink(pa: string, pn: string, paise: number, note: string) {
  const am = (paise / 100).toFixed(2);
  return `upi://pay?pa=${encodeURIComponent(pa)}&pn=${encodeURIComponent(pn)}&am=${am}&cu=INR&tn=${encodeURIComponent(note)}`;
}

export function SettleTab() {
  const t = useT();
  const a = t.analysis;
  const [pay, setPay] = useState<{ fromId: string; toId: string; amount: number } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const me = a.people.find((p) => p.memberId === t.me.id);
  const maxAbs = Math.max(1, ...a.people.map((p) => Math.abs(p.net)));
  const order = new Map(t.s.members.map((m) => [m.id, m.order]));

  function summaryText() {
    const lines = [`${t.s.trip.name}: settle-up (TripSplit)`, `Total spent ${t.money(a.total)}`, ""];
    for (const s of a.settlements) lines.push(`• ${t.name(s.fromId)} pays ${t.name(s.toId)} ${t.money(s.amount)}`);
    if (!a.settlements.length) lines.push("Everyone is settled up 🎉");
    return lines.join("\n");
  }

  return (
    <div className="pt-3">
      {me && (
        <Card className={cx("p-4", me.net > 0 ? "bg-emerald-50 ring-emerald-200" : me.net < 0 ? "bg-rose-50 ring-rose-200" : "")}>
          <p className="text-sm text-zinc-600">{t.closed ? "Final balance" : "Your balance right now"}</p>
          <p className={cx("text-3xl font-bold tabular", me.net > 0 ? "text-emerald-700" : me.net < 0 ? "text-rose-700" : "text-zinc-800")}>
            {me.net === 0 ? "All settled" : me.net > 0 ? `You get back ${t.money(me.net)}` : `You owe ${t.money(-me.net)}`}
          </p>
          <p className="mt-1 text-xs text-zinc-600 tabular">
            You paid {t.money(me.paid)} · your share {t.money(me.consumed)}
            {me.sent ? ` · sent ${t.money(me.sent)}` : ""}
            {me.received ? ` · received ${t.money(me.received)}` : ""}
          </p>
        </Card>
      )}

      <SectionTitle
        action={
          a.settlements.length > 0 && (
            <button
              onClick={() => navigator.clipboard?.writeText(summaryText()).then(() => toast.success("Settlement copied. Paste it in your group chat."), () => {})}
              className="hit-area inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50"
            >
              <Copy className="size-3.5" /> Copy for WhatsApp
            </button>
          )
        }
      >
        {t.closed ? "Final settlement" : "Settle up"}
      </SectionTitle>
      <Card>
        {a.settlements.length === 0 ? (
          <p className="flex items-center gap-2 px-4 py-5 text-sm text-zinc-600">
            <Check className="size-5 text-emerald-600" /> {a.expenseCount ? "Everyone is settled up." : "Nothing to settle yet."}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {a.settlements.map((s) => (
              <li key={`${s.fromId}-${s.toId}`} className="flex items-center gap-2 px-3.5 py-3">
                <Avatar name={t.name(s.fromId)} order={order.get(s.fromId)} size="sm" />
                <span className="min-w-0 flex-1 text-sm">
                  <b>{s.fromId === t.me.id ? "You" : t.name(s.fromId)}</b> <ArrowRight className="inline size-3.5 text-zinc-400" /> <b>{s.toId === t.me.id ? "you" : t.name(s.toId)}</b>
                  <span className="block text-base font-bold tabular">{t.money(s.amount)}</span>
                </span>
                {s.fromId === t.me.id ? (
                  <Button size="sm" variant="primary" onClick={() => setPay(s)}>
                    Pay
                  </Button>
                ) : s.toId === t.me.id ? (
                  <Button size="sm" variant="secondary" onClick={() => setPay(s)}>
                    Received?
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {a.settlements.length > 0 && (
          <p className="flex items-start gap-2 border-t border-zinc-100 px-3.5 py-2.5 text-xs text-zinc-500">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-saffron-500" />
            <span>
              {a.settlements.length} payment{a.settlements.length === 1 ? "" : "s"} settle everything
              {a.naiveTransactionCount > a.settlements.length ? `, instead of ${a.naiveTransactionCount} if everyone paid back each payer` : ""}.
              {a.optimal ? " This is the fewest possible." : ""}
            </span>
          </p>
        )}
      </Card>

      <SectionTitle>Balances</SectionTitle>
      <Card className="space-y-2.5 p-4">
        {a.people.map((p) => {
          const w = Math.round((Math.abs(p.net) / maxAbs) * 100);
          return (
            <div key={p.memberId} className="grid grid-cols-[72px_1fr_1fr] items-center gap-2 text-xs">
              <span className="truncate font-medium text-zinc-700">{t.name(p.memberId)}</span>
              <div className="flex justify-end">{p.net < 0 && <div className="h-5 rounded-l-md bg-rose-400" style={{ width: `${w}%` }} />}</div>
              <div className="flex items-center gap-1.5 border-l border-zinc-300">
                {p.net > 0 && <div className="h-5 rounded-r-md bg-emerald-400" style={{ width: `${w}%` }} />}
                <span className={cx("shrink-0 font-semibold tabular", p.net > 0 ? "text-emerald-700" : p.net < 0 ? "text-rose-700" : "text-zinc-400")}>
                  {p.net === 0 ? "0" : t.money(p.net, { signed: true })}
                </span>
              </div>
            </div>
          );
        })}
        <p className="pt-1 text-[11px] text-zinc-500">Green gets money back, red owes. Balances always add up to zero.</p>
      </Card>

      {t.s.transfers.length > 0 && (
        <>
          <SectionTitle>Payments made</SectionTitle>
          <Card className="divide-y divide-zinc-100">
            {t.s.transfers.map((x) => (
              <div key={x.id} className="flex items-center gap-2 px-3.5 py-2.5 text-sm">
                <span className="flex-1">
                  {t.name(x.fromId)} paid {t.name(x.toId)} <b className="tabular">{t.money(x.amount)}</b>
                  <span className="block text-[11px] text-zinc-500">
                    {x.method.toUpperCase()} · {formatDateTime(x.occurredAt, t.tz)}
                    {x.pending && " · saved on this phone, syncs when online"}
                  </span>
                </span>
                {!t.closed && !x.pending && (x.fromId === t.me.id || x.toId === t.me.id) && (
                  <button
                    className="rounded-full p-2 text-zinc-400 hover:bg-zinc-100"
                    aria-label="Undo payment"
                    onClick={() => t.run({ op: "transfer.delete", transferId: x.id }, { success: "Payment undone" }).catch(() => {})}
                  >
                    <Undo2 className="size-4" />
                  </button>
                )}
              </div>
            ))}
          </Card>
        </>
      )}

      <Analysis />

      {t.s.expenses.length > 0 && (
        <Button variant="secondary" className="mt-4 w-full" onClick={() => downloadTripCsv(t.s)}>
          <FileSpreadsheet className="size-4" /> Download as a spreadsheet (CSV)
        </Button>
      )}

      {t.isAdmin && (
        <div className="mt-6">
          {t.closed ? (
            <Button
              variant="secondary"
              className="w-full"
              loading={busy === "reopen"}
              onClick={async () => {
                setBusy("reopen");
                await t.run({ op: "trip.reopen" }, { success: "Trip reopened" }).catch(() => {});
                setBusy(null);
              }}
            >
              <LockOpen className="size-4" /> Reopen the trip
            </Button>
          ) : (
            <Button id="close-trip" variant="primary" size="lg" className="w-full scroll-mb-28" onClick={() => setConfirmClose(true)}>
              <Lock className="size-4" /> Close the trip & finalise
            </Button>
          )}
        </div>
      )}

      {pay && <PaySheet s={pay} onClose={() => setPay(null)} />}
      <Sheet
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        title="Close the trip?"
        footer={
          <Button
            size="lg"
            className="w-full"
            loading={busy === "close"}
            onClick={async () => {
              setBusy("close");
              try {
                await t.run({ op: "trip.close" }, { success: "Trip closed. Here's the final settlement." });
                setConfirmClose(false);
                window.scrollTo({ top: 0, behavior: "smooth" });
              } catch {
                /* toast shown */
              }
              setBusy(null);
            }}
          >
            Close & show final settlement
          </Button>
        }
      >
        <p className="pb-3 text-sm text-zinc-600">
          Expenses and the route get locked, and everyone sees the final analysis and who pays whom. Payments can still be marked as done. You can reopen it
          later if you missed something.
        </p>
      </Sheet>
    </div>
  );
}

function PaySheet({ s, onClose }: { s: { fromId: string; toId: string; amount: number }; onClose: () => void }) {
  const t = useT();
  const to = t.byId.get(s.toId)!;
  const payer = t.name(s.fromId);
  // Only the two people in a payment get this sheet (the server enforces the same rule).
  // The payer pays and says "I paid"; the receiver shows a QR, nudges, and says "I got it".
  const iPay = s.fromId === t.me.id;
  const [qr, setQr] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const inr = t.s.trip.currency === "INR";
  const link = to.upiId && inr ? upiLink(to.upiId, to.name, s.amount, `${t.s.trip.name} settle-up`) : null;
  // A friendly nudge in the group's usual chat app. UPI links aren't clickable inside WhatsApp,
  // so the UPI ID is spelled out.
  const reminder =
    `Hi ${payer}! TripSplit settle-up for "${t.s.trip.name}": you owe ${to.name} ${t.money(s.amount)}.` +
    (to.upiId ? ` UPI ID: ${to.upiId}.` : "") +
    ` Details: ${typeof window !== "undefined" ? window.location.origin : ""}/t/${t.s.trip.id}?tab=settle`;

  useEffect(() => {
    if (showQr && link) QRCode.toDataURL(link, { margin: 1, width: 260 }).then(setQr).catch(() => setQr(null));
  }, [showQr, link]);

  async function markPaid(method: string) {
    setBusy(method);
    try {
      await t.run(
        { op: "transfer.add", id: clientId(), fromId: s.fromId, toId: s.toId, amount: s.amount, method },
        { success: iPay ? `Recorded: you paid ${to.name} ${t.money(s.amount)}` : `Recorded: ${payer} paid you ${t.money(s.amount)}` },
      );
      onClose();
    } catch {
      setBusy(null);
    }
  }

  const qrBlock = (
    <>
      <Button variant="secondary" className="w-full" onClick={() => setShowQr((v) => !v)}>
        <QrCode className="size-4" /> {showQr ? "Hide" : "Show"} {iPay ? "QR to scan from another phone" : `your UPI QR for ${payer} to scan`}
      </Button>
      {showQr && qr && (
        <div className="flex justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="UPI payment QR code" className="size-56 rounded-xl ring-1 ring-zinc-200" />
        </div>
      )}
    </>
  );

  return (
    <Sheet open onClose={onClose} title={iPay ? `You → ${to.name}` : `${payer} → you`}>
      <div className="space-y-4 pb-3">
        <p className="text-center text-4xl font-bold tabular">{t.money(s.amount)}</p>
        {iPay ? (
          link ? (
            <>
              <a href={link} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-brand-600 font-semibold text-white shadow-sm">
                <Smartphone className="size-5" /> Pay with any UPI app
              </a>
              <p className="-mt-2 text-center text-xs text-zinc-500">
                Opens GPay, PhonePe, Paytm or BHIM with {to.name}&apos;s UPI ID ({to.upiId}) and the amount filled in.
              </p>
              {qrBlock}
            </>
          ) : (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {inr
                ? `${to.name} hasn't added a UPI ID yet. Pay however you like and mark it below.`
                : "UPI links work for INR trips. Pay however you like and mark it below."}
            </p>
          )
        ) : (
          <>
            {link ? (
              qrBlock
            ) : (
              inr && (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  Add your UPI ID on the People tab so {payer} can pay you in one tap.
                </p>
              )
            )}
            <a
              href={`https://wa.me/?text=${encodeURIComponent(reminder)}`}
              target="_blank"
              rel="noreferrer"
              className="flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-50 text-sm font-semibold text-emerald-800 ring-1 ring-emerald-200"
            >
              <MessageCircle className="size-4" /> Remind {payer} on WhatsApp
            </a>
          </>
        )}
        <div className="rounded-2xl bg-white p-3 ring-1 ring-zinc-200">
          <p className="text-sm font-semibold">{iPay ? "Already paid?" : `Got the money from ${payer}?`}</p>
          <p className="text-xs text-zinc-500">Recording it updates everyone&apos;s balances. Only you and {iPay ? to.name : payer} can record or undo it.</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Button variant="primary" loading={busy === "upi"} disabled={busy !== null} onClick={() => markPaid("upi")}>
              {iPay ? "Paid by UPI" : "Received by UPI"}
            </Button>
            <Button variant="secondary" loading={busy === "cash"} disabled={busy !== null} onClick={() => markPaid("cash")}>
              {iPay ? "Paid in cash" : "Received in cash"}
            </Button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function Analysis() {
  const t = useT();
  const a = t.analysis;
  if (a.expenseCount === 0) return null;
  const tick = (v: number) => t.money(v, { compact: true });
  const people = a.people.map((p) => ({ name: t.name(p.memberId), Paid: p.paid, Consumed: p.consumed }));
  const cats = a.byCategory.map((c) => ({ name: CATEGORY_LABEL[c.category], value: c.total, color: CATEGORY_COLOR[c.category], count: c.count }));
  const days = a.byDay.map((d) => ({ label: d.day >= 1 ? `D${d.day}` : "Pre", date: d.date, ...Object.fromEntries(CATEGORIES.map((c) => [c, d.byCategory[c]])) }));
  const usedCats = CATEGORIES.filter((c) => a.byDay.some((d) => d.byCategory[c] > 0));
  const days1 = a.byDay.filter((d) => d.day >= 1).length || 1;

  return (
    <>
      <SectionTitle>{t.closed ? "Final trip analysis" : "Trip analysis so far"}</SectionTitle>
      <RecapButton />
      <div className="grid grid-cols-3 gap-2">
        <Card className="p-3">
          <p className="text-[11px] text-zinc-500">Total</p>
          <p className="text-base font-bold tabular">{t.money(a.total)}</p>
        </Card>
        <Card className="p-3">
          <p className="text-[11px] text-zinc-500">Per day</p>
          <p className="text-base font-bold tabular">{t.money(Math.round(a.total / days1))}</p>
        </Card>
        <Card className="p-3">
          <p className="text-[11px] text-zinc-500">Avg per person</p>
          <p className="text-base font-bold tabular">{t.money(Math.round(a.total / Math.max(1, a.people.length)))}</p>
        </Card>
      </div>

      <Card className="mt-3 p-4">
        <p className="text-sm font-semibold">Paid vs. consumed</p>
        <p className="text-xs text-zinc-500">What each person paid, and their fair share of what they took part in.</p>
        <div className="mt-2 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={people} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#eee" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} interval={0} tickFormatter={(n: string) => String(n).split(" ")[0].slice(0, 9)} />
              <YAxis tickFormatter={tick} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} width={52} />
              <Tooltip formatter={(v) => t.money(Number(v))} cursor={{ fill: "#f4f4f5" }} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Paid" fill="#4b45e0" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Consumed" fill="#f7861b" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <table className="mt-2 w-full text-xs tabular">
          <thead className="text-zinc-500">
            <tr>
              <th className="py-1 text-left font-medium">Person</th>
              <th className="text-right font-medium">Paid</th>
              <th className="text-right font-medium">Share</th>
              <th className="text-right font-medium">Net</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {a.people.map((p) => (
              <tr key={p.memberId}>
                <td className="py-1.5 font-medium">{t.name(p.memberId)}</td>
                <td className="text-right">{t.money(p.paid)}</td>
                <td className="text-right">{t.money(p.consumed)}</td>
                <td className={cx("text-right font-semibold", p.net > 0 ? "text-emerald-600" : p.net < 0 ? "text-rose-600" : "")}>{t.money(p.net, { signed: true })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="mt-3 p-4">
        <p className="text-sm font-semibold">By category</p>
        <div className="flex items-center gap-2">
          <div className="size-32 shrink-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={cats} dataKey="value" nameKey="name" innerRadius={34} outerRadius={58} paddingAngle={2} stroke="none">
                  {cats.map((c) => (
                    <Cell key={c.name} fill={c.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(v) => t.money(Number(v))} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
            {cats.map((c) => (
              <li key={c.name} className="flex items-center gap-1.5">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                <span className="min-w-0 flex-1 truncate text-zinc-700">{c.name}</span>
                <span className="font-semibold tabular">{t.money(c.value)}</span>
                <span className="w-8 text-right text-zinc-400 tabular">{Math.round((c.value / a.total) * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card className="mt-3 p-4">
        <p className="text-sm font-semibold">Day by day</p>
        <p className="text-xs text-zinc-500">
          {formatPlainDate(t.s.trip.startDate)} – {formatPlainDate(t.s.trip.endDate)}
        </p>
        <div className="mt-2 h-52">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={days} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#eee" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={tick} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} width={52} />
              <Tooltip formatter={(v, n) => [t.money(Number(v)), CATEGORY_LABEL[n as keyof typeof CATEGORY_LABEL] ?? n]} cursor={{ fill: "#f4f4f5" }} />
              {usedCats.map((c, i) => (
                <Bar key={c} dataKey={c} stackId="d" fill={CATEGORY_COLOR[c]} radius={i === usedCats.length - 1 ? [4, 4, 0, 0] : undefined} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {a.biggestExpense && (
        <p className="mt-3 px-1 text-xs text-zinc-500">
          Biggest single expense: <b className="text-zinc-700">{a.biggestExpense.title}</b> at {t.money(a.biggestExpense.amount)}.
        </p>
      )}
    </>
  );
}

/** "Share trip recap": a story-sized image of the trip, made on the phone, for WhatsApp or Instagram. */
function RecapButton() {
  const t = useT();
  const a = t.analysis;
  const [img, setImg] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => {
    if (img) URL.revokeObjectURL(img.url);
  }, [img]);

  async function make() {
    setBusy(true);
    try {
      const trip = t.s.trip;
      const days = daysBetween(trip.startDate, trip.endDate) + 1;
      const top = [...a.byCategory].sort((x, y) => y.total - x.total)[0];
      const n = a.settlements.length;
      const blob = await drawRecap({
        tripName: trip.name,
        dates: `${formatPlainDate(trip.startDate)} – ${formatPlainDate(trip.endDate)}`,
        stops: t.s.stops.map((x) => x.name),
        total: t.money(a.total),
        facts: `${days} day${days === 1 ? "" : "s"} · ${a.expenseCount} expense${a.expenseCount === 1 ? "" : "s"} · ${t.s.members.length} people`,
        people: a.people
          .filter((p) => p.consumed > 0)
          .sort((x, y) => y.consumed - x.consumed)
          .map((p) => ({ name: t.name(p.memberId), amount: p.consumed, label: t.money(p.consumed) })),
        topCategory: top && a.total > 0 ? `${CATEGORY_LABEL[top.category]} · ${Math.round((top.total * 100) / a.total)}% of the money` : null,
        biggest: a.biggestExpense ? `${a.biggestExpense.title} · ${t.money(a.biggestExpense.amount)}` : null,
        settled:
          n === 0
            ? "Everyone is settled up"
            : `${n} payment${n === 1 ? "" : "s"} settle everything${a.naiveTransactionCount > n ? ` (not ${a.naiveTransactionCount})` : ""}`,
        final: t.closed,
        site: window.location.host,
      });
      setImg({ blob, url: URL.createObjectURL(blob) });
    } catch {
      toast.error("Couldn't make the recap image on this phone.");
    } finally {
      setBusy(false);
    }
  }

  const fileName = `${t.s.trip.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "trip"}-recap.png`;
  return (
    <>
      <button
        type="button"
        onClick={make}
        disabled={busy}
        className="mb-3 flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r from-brand-600 to-brand-800 px-4 py-3 text-left text-white shadow-md shadow-brand-600/20 disabled:opacity-80"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/15">
          <ImageIcon className="size-5" />
        </span>
        <span className="flex-1">
          <span className="block text-sm font-semibold">{busy ? "Making your recap…" : "Share the trip recap"}</span>
          <span className="block text-xs text-white/75">A story-sized card for WhatsApp or Instagram</span>
        </span>
        <Share2 className="size-4 opacity-80" />
      </button>
      <Sheet
        open={Boolean(img)}
        onClose={() => setImg(null)}
        title="Trip recap"
        footer={
          img && (
            <Button
              size="lg"
              className="w-full"
              onClick={async () => {
                const r = await shareOrDownload(img.blob, fileName, `${t.s.trip.name}: ${t.money(a.total)} together, split fairly with TripSplit`);
                if (r === "downloaded") toast.success("Recap image saved. Share it from your photos.");
              }}
            >
              <Share2 className="size-4" /> Share
            </Button>
          )
        }
      >
        {img && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img.url} alt={`Recap of ${t.s.trip.name}`} className="mx-auto w-full max-w-[300px] rounded-2xl shadow-lg ring-1 ring-zinc-200" />
        )}
      </Sheet>
    </>
  );
}
