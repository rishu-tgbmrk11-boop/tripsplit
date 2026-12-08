"use client";
import { Copy, Crown, LogOut, MessageCircle, QrCode, RefreshCw, Settings, Share2, Smartphone, UserPlus } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { MemberDTO } from "@/lib/dto";
import { parseAmountToPaise, paiseToInput, personLedger } from "@/lib/engine";
import { formatDateTime, utcToWall, wallToUtcIso } from "@/lib/time";
import { engineInputs } from "@/lib/to-engine";
import { Avatar, Button, Card, cx, Field, inputCls, Pill, SectionTitle, Sheet } from "../ui";
import { useT } from "./context";

export function PeopleTab() {
  const t = useT();
  const [memberSheet, setMemberSheet] = useState<MemberDTO | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const members = [...t.s.members].sort((a, b) => a.order - b.order);
  const net = (id: string) => t.analysis.people.find((p) => p.memberId === id)?.net ?? 0;
  const welcome = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("welcome") === "1";

  return (
    <div className="pt-1">
      {welcome && (
        <div className="mt-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <b>Trip created!</b> Share the invite below with your group. Then add stops on the Route tab.
        </div>
      )}
      <InviteCard />

      <SectionTitle
        action={
          t.isAdmin && !t.closed ? (
            <button onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-600">
              <UserPlus className="size-4" /> Add
            </button>
          ) : null
        }
      >
        {members.length} {members.length === 1 ? "person" : "people"}
      </SectionTitle>
      <Card className="divide-y divide-zinc-100">
        {members.map((m) => {
          const n = net(m.id);
          const left = Boolean(m.leftAt && new Date(m.leftAt) <= new Date(t.s.serverTime));
          return (
            <button key={m.id} onClick={() => setMemberSheet(m)} className="flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-zinc-50">
              <Avatar name={m.name} order={m.order} dim={left} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate font-medium">
                    {m.name}
                    {m.id === t.me.id && <span className="font-normal text-zinc-400"> (you)</span>}
                  </span>
                  {m.role === "admin" && <Pill tone="brand">Admin</Pill>}
                  {!m.claimed && <Pill>Invite not opened</Pill>}
                </span>
                <span className="block truncate text-xs text-zinc-500">
                  {m.joinedAt ? `Joined ${formatDateTime(m.joinedAt, t.tz)}` : "On the trip from the start"}
                  {m.leftAt && ` · ${left ? "left" : "leaves"} ${formatDateTime(m.leftAt, t.tz)}`}
                </span>
              </span>
              <span className={cx("shrink-0 text-right text-sm font-semibold tabular", n > 0 ? "text-emerald-600" : n < 0 ? "text-rose-600" : "text-zinc-400")}>
                {/* Crore-sized balances are shortened here (exact on the person's page). */}
                {n === 0 ? "settled" : t.money(n, { signed: true }).length > 12 ? t.money(n, { signed: true, compact: true }) : t.money(n, { signed: true })}
                <span className="block text-[10px] font-medium text-zinc-400">{n > 0 ? "gets back" : n < 0 ? "owes" : ""}</span>
              </span>
            </button>
          );
        })}
      </Card>
      <p className="px-1 pt-2 text-xs text-zinc-500">
        People are only charged for expenses from when they joined until they left. Tap someone to see exactly why their balance is what it is.
      </p>

      {t.isAdmin && (
        <Button variant="secondary" className="mt-5 w-full" onClick={() => setSettingsOpen(true)}>
          <Settings className="size-4" /> Trip settings
        </Button>
      )}

      {memberSheet && <MemberSheet member={t.s.members.find((m) => m.id === memberSheet.id) ?? memberSheet} onClose={() => setMemberSheet(null)} />}
      {addOpen && <AddMemberSheet onClose={() => setAddOpen(false)} />}
      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

function InviteCard() {
  const t = useT();
  const [qr, setQr] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const link = typeof window !== "undefined" ? `${window.location.origin}/join/${t.s.trip.inviteCode}` : "";
  const text = `Join our trip "${t.s.trip.name}" on TripSplit: ${link} (code ${t.s.trip.inviteCode})`;

  useEffect(() => {
    if (showQr && link) QRCode.toDataURL(link, { margin: 1, width: 240 }).then(setQr).catch(() => setQr(null));
  }, [showQr, link]);

  async function copy(v: string, what: string) {
    try {
      await navigator.clipboard.writeText(v);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Couldn't copy. Long-press to copy it instead.");
    }
  }

  return (
    <Card className="mt-3 overflow-hidden">
      <div className="bg-gradient-to-br from-brand-600 to-brand-700 px-4 py-4 text-white">
        <p className="text-xs font-medium uppercase tracking-wider text-brand-100">Invite your group</p>
        <div className="mt-1 flex items-center justify-between">
          <button onClick={() => copy(t.s.trip.inviteCode, "Join code")} className="font-mono text-3xl font-bold tracking-[0.25em]">
            {t.s.trip.inviteCode}
          </button>
          <button onClick={() => setShowQr((v) => !v)} className="rounded-xl bg-white/15 p-2 hover:bg-white/25" aria-label="Show QR code">
            <QrCode className="size-6" />
          </button>
        </div>
        <p className="mt-1 truncate text-xs text-brand-100">{link}</p>
      </div>
      {showQr && qr && (
        <div className="flex justify-center bg-white py-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="QR code for the invite link" className="size-48" />
        </div>
      )}
      <div className="grid grid-cols-3 divide-x divide-zinc-100 text-sm font-medium">
        <button onClick={() => copy(link, "Invite link")} className="flex items-center justify-center gap-1.5 py-3 hover:bg-zinc-50">
          <Copy className="size-4" /> Copy
        </button>
        <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 py-3 text-emerald-700 hover:bg-zinc-50">
          <MessageCircle className="size-4" /> WhatsApp
        </a>
        <button
          onClick={() => (navigator.share ? navigator.share({ title: t.s.trip.name, text, url: link }).catch(() => {}) : copy(text, "Invite"))}
          className="flex items-center justify-center gap-1.5 py-3 hover:bg-zinc-50"
        >
          <Share2 className="size-4" /> Share
        </button>
      </div>
    </Card>
  );
}

const STATUS_TEXT = {
  charged: "",
  charged_override: "included by admin",
  excluded: "",
  not_involved: "not part of it",
};

function MemberSheet({ member, onClose }: { member: MemberDTO; onClose: () => void }) {
  const t = useT();
  const isSelf = member.id === t.me.id;
  const canEdit = isSelf || t.isAdmin;
  const [name, setName] = useState(member.name);
  const [upi, setUpi] = useState(member.upiId ?? "");
  const [leftAt, setLeftAtState] = useState(member.leftAt ? utcToWall(member.leftAt, t.tz) : "");
  // "Use now" means this very second (stamped by the server), not the start of the minute, so an
  // expense added a few seconds before leaving still includes them.
  const [leftNow, setLeftNow] = useState(false);
  const setLeftAt = (v: string) => {
    setLeftAtState(v);
    setLeftNow(false);
  };
  const [joinedAt, setJoinedAt] = useState(member.joinedAt ? utcToWall(member.joinedAt, t.tz) : "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const inputs = engineInputs(t.s);
  const ledger = personLedger(member.id, inputs.members, inputs.expenses, t.engineCtx).filter((l) => l.status !== "not_involved" || l.paid > 0);
  const summary = t.analysis.people.find((p) => p.memberId === member.id);

  async function act(key: string, op: Record<string, unknown>, success: string) {
    setBusy(key);
    setErr(null);
    try {
      await t.run({ op: "member.update", memberId: member.id, version: member.version, ...op }, { success, quiet: true });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  }

  return (
    <Sheet open onClose={onClose} title={isSelf ? "You" : member.name}>
      <div className="space-y-4 pb-3">
        <div className="flex items-center gap-3">
          <Avatar name={member.name} order={member.order} size="lg" />
          <div>
            <p className="text-lg font-semibold">{member.name}</p>
            <p className="text-xs text-zinc-500">
              {member.role === "admin" ? "Trip admin" : "Member"} · {member.joinedAt ? `joined ${formatDateTime(member.joinedAt, t.tz)}` : "on the trip from the start"}
            </p>
          </div>
        </div>

        {summary && (
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-white p-2 ring-1 ring-zinc-200">
              <p className="text-[11px] text-zinc-500">Paid</p>
              <p className="text-sm font-semibold tabular">{t.money(summary.paid)}</p>
            </div>
            <div className="rounded-xl bg-white p-2 ring-1 ring-zinc-200">
              <p className="text-[11px] text-zinc-500">Their share</p>
              <p className="text-sm font-semibold tabular">{t.money(summary.consumed)}</p>
            </div>
            <div className="rounded-xl bg-white p-2 ring-1 ring-zinc-200">
              <p className="text-[11px] text-zinc-500">{summary.net >= 0 ? "Gets back" : "Owes"}</p>
              <p className={cx("text-sm font-semibold tabular", summary.net > 0 ? "text-emerald-600" : summary.net < 0 ? "text-rose-600" : "")}>{t.money(Math.abs(summary.net))}</p>
            </div>
          </div>
        )}

        {ledger.length > 0 && (
          <details className="rounded-2xl bg-white ring-1 ring-zinc-200" open={!canEdit}>
            <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold">Why this balance? ({ledger.length} expense{ledger.length === 1 ? "" : "s"})</summary>
            <ul className="divide-y divide-zinc-100 px-3 pb-2">
              {ledger.map((l) => (
                <li key={l.expenseId} className="flex items-start justify-between gap-2 py-1.5 text-xs">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-zinc-800">{l.title}</span>
                    <span className="text-zinc-500">
                      {formatDateTime(l.occurredAt, t.tz)}
                      {l.status === "excluded" && (
                        <span className="text-amber-700"> · not charged: {l.reason === "not_joined_yet" ? "hadn't joined yet" : "had left"}</span>
                      )}
                      {STATUS_TEXT[l.status] && <span> · {STATUS_TEXT[l.status]}</span>}
                      {l.paid > 0 && <span> · paid {t.money(l.paid)}</span>}
                    </span>
                  </span>
                  <span className={cx("shrink-0 font-semibold tabular", l.effect > 0 ? "text-emerald-600" : l.effect < 0 ? "text-rose-600" : "text-zinc-400")}>
                    {l.share > 0 ? `share ${t.money(l.share)}` : "—"}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}

        {canEdit && !t.closed && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Name">
                <input className={inputCls} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label="UPI ID">
                <input className={inputCls} value={upi} maxLength={60} placeholder="name@okaxis" onChange={(e) => setUpi(e.target.value.trim())} autoCapitalize="none" />
              </Field>
            </div>
            <Button
              variant="secondary"
              className="w-full"
              loading={busy === "details"}
              disabled={busy !== null || (name === member.name && upi === (member.upiId ?? ""))}
              onClick={() => act("details", { ...(name !== member.name ? { name } : {}), ...(upi !== (member.upiId ?? "") ? { upiId: upi || null } : {}) }, "Saved")}
            >
              Save details
            </Button>

            <div className="rounded-2xl bg-white p-3 ring-1 ring-zinc-200">
              <p className="text-sm font-semibold">Leaving early?</p>
              <p className="text-xs text-zinc-500">From this time on, {isSelf ? "you" : member.name} won&apos;t be charged for new expenses.</p>
              <div className="mt-2 flex gap-2">
                <input type="datetime-local" className={inputCls + " text-sm"} value={leftAt} onChange={(e) => setLeftAt(e.target.value)} aria-label="Leaves at" />
                <Button
                  variant="secondary"
                  className="h-11 shrink-0"
                  loading={busy === "left"}
                  disabled={busy !== null || !leftAt}
                  onClick={() => act("left", leftNow ? { leftNow: true } : { leftAt: wallToUtcIso(leftAt, t.tz) }, `${member.name} marked as left`)}
                >
                  <LogOut className="size-4" /> Set
                </Button>
              </div>
              <button
                type="button"
                className="mt-2 text-xs font-semibold text-brand-600"
                onClick={() => {
                  setLeftAtState(utcToWall(new Date(), t.tz));
                  setLeftNow(true);
                }}
              >
                Use now
              </button>
              {member.leftAt && (
                <button type="button" className="ml-4 mt-2 text-xs font-semibold text-zinc-500" disabled={busy !== null} onClick={() => act("back", { leftAt: null }, `${member.name} is back on the trip`)}>
                  Back on the trip
                </button>
              )}
            </div>
          </>
        )}

        {canEdit && <DeviceLink member={member} />}

        {t.isAdmin && !t.closed && (
          <div className="rounded-2xl bg-white p-3 ring-1 ring-zinc-200">
            <p className="text-sm font-semibold">Admin</p>
            <p className="text-xs text-zinc-500">Join time decides which earlier expenses they share. Empty = on the trip from the start.</p>
            <div className="mt-2 flex gap-2">
              <input type="datetime-local" className={inputCls + " text-sm"} value={joinedAt} onChange={(e) => setJoinedAt(e.target.value)} aria-label="Joined at" />
              <Button
                variant="secondary"
                className="h-11 shrink-0"
                loading={busy === "joined"}
                disabled={busy !== null}
                onClick={() => act("joined", { joinedAt: joinedAt ? wallToUtcIso(joinedAt, t.tz) : null }, "Join time saved")}
              >
                Set
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={busy === "role"}
                disabled={busy !== null}
                onClick={() => act("role", { role: member.role === "admin" ? "member" : "admin" }, member.role === "admin" ? `${member.name} is now a member` : `${member.name} is now an admin`)}
              >
                <Crown className="size-4" /> {member.role === "admin" ? "Make member" : "Make admin"}
              </Button>
              {!isSelf && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-rose-600 hover:bg-rose-50"
                  loading={busy === "remove"}
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy("remove");
                    setErr(null);
                    try {
                      await t.run({ op: "member.remove", memberId: member.id }, { success: `${member.name} removed`, quiet: true });
                      onClose();
                    } catch (e) {
                      setErr((e as Error).message);
                      setBusy(null);
                    }
                  }}
                >
                  Remove
                </Button>
              )}
            </div>
          </div>
        )}
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </div>
    </Sheet>
  );
}

/**
 * A link (and QR) that signs another device in as this person: your laptop, a new phone, or a
 * friend who lost theirs (admins only for other people; the server enforces that).
 */
function DeviceLink({ member }: { member: MemberDTO }) {
  const t = useT();
  const isSelf = member.id === t.me.id;
  const [link, setLink] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function make() {
    setBusy(true);
    try {
      const r = await t.run<{ token: string; memberId: string }>({ op: "member.deviceLink", memberId: member.id });
      const url = `${window.location.origin}/t/${t.s.trip.id}#as=${r.memberId}&k=${r.token}`;
      setLink(url);
      setQr(await QRCode.toDataURL(url, { margin: 1, width: 220 }).catch(() => null));
    } catch {
      /* toast already shown */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-zinc-200">
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <Smartphone className="size-4 text-brand-600" /> {isSelf ? "Use TripSplit on another device" : `Sign ${member.name} in on a new phone`}
      </p>
      <p className="text-xs text-zinc-500">
        {isSelf
          ? "Open the trip as you on your laptop or a second phone. No password needed."
          : `Lost their phone or cleared the browser? Send ${member.name} this link and they're back in as themselves.`}
      </p>
      {!link ? (
        <Button variant="secondary" size="sm" className="mt-2" loading={busy} disabled={busy} onClick={make}>
          <QrCode className="size-4" /> Make a sign-in link
        </Button>
      ) : (
        <div className="mt-2 space-y-2">
          {qr && (
            <div className="flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt={`Sign-in QR code for ${member.name}`} className="size-44 rounded-xl ring-1 ring-zinc-200" />
            </div>
          )}
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={() => navigator.clipboard?.writeText(link).then(() => toast.success("Link copied"), () => {})}
          >
            <Copy className="size-4" /> Copy link
          </Button>
          <p className="text-[11px] text-amber-700">Anyone with this link can act as {member.name} on this trip, so only send it to {isSelf ? "yourself" : member.name}.</p>
        </div>
      )}
    </div>
  );
}

function AddMemberSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [lateJoiner, setLateJoiner] = useState(false);
  const [joinedAt, setJoinedAtState] = useState(utcToWall(new Date(), t.tz));
  // Left at "now": the server stamps the exact second it is added.
  const [joinedTouched, setJoinedTouched] = useState(false);
  const setJoinedAt = (v: string) => {
    setJoinedAtState(v);
    setJoinedTouched(true);
  };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!name.trim()) return setErr("Type a name.");
    setBusy(true);
    setErr(null);
    const when = !lateJoiner ? { joinedAt: null } : joinedTouched ? { joinedAt: wallToUtcIso(joinedAt, t.tz) } : { joinedNow: true };
    try {
      await t.run({ op: "member.add", name: name.trim(), ...when }, { success: `${name.trim()} added`, quiet: true });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title="Add a person"
      footer={
        <Button size="lg" className="w-full" onClick={save} loading={busy}>
          Add
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        <Field label="Name" hint="They can claim this name later from the invite link.">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus placeholder="Karan" />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setLateJoiner(false)} className={cx("rounded-xl p-3 text-left text-sm ring-1", !lateJoiner ? "bg-brand-50 ring-brand-500" : "bg-white ring-zinc-200")}>
            <b className="block">From the start</b>
            <span className="text-xs text-zinc-500">shares all costs</span>
          </button>
          <button type="button" onClick={() => setLateJoiner(true)} className={cx("rounded-xl p-3 text-left text-sm ring-1", lateJoiner ? "bg-brand-50 ring-brand-500" : "bg-white ring-zinc-200")}>
            <b className="block">Joins later</b>
            <span className="text-xs text-zinc-500">only shares from then</span>
          </button>
        </div>
        {lateJoiner && (
          <Field label="Joins at">
            <input type="datetime-local" className={inputCls} value={joinedAt} onChange={(e) => setJoinedAt(e.target.value)} aria-label="Joined at" />
          </Field>
        )}
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </div>
    </Sheet>
  );
}

function SettingsSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const trip = t.s.trip;
  const [name, setName] = useState(trip.name);
  const [start, setStart] = useState(trip.startDate);
  const [end, setEnd] = useState(trip.endDate);
  const [budget, setBudget] = useState(trip.budgetPaise ? paiseToInput(trip.budgetPaise) : "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setErr(null);
    const b = budget.trim() ? parseAmountToPaise(budget) : null;
    if (budget.trim() && !b) return setErr("Budget must be a positive amount.");
    setBusy("save");
    try {
      await t.run({ op: "trip.update", version: trip.version, name, startDate: start, endDate: end, budgetPaise: b }, { success: "Trip settings saved", quiet: true });
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(null);
    }
  }
  return (
    <Sheet
      open
      onClose={onClose}
      title="Trip settings"
      footer={
        <Button size="lg" className="w-full" onClick={save} loading={busy === "save"} disabled={busy !== null || t.closed}>
          Save
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        <Field label="Trip name">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts">
            <input type="date" className={inputCls} value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Ends">
            <input type="date" className={inputCls} value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <Field label={`Group budget (${trip.currency}, optional)`}>
          <input className={inputCls} inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="25000" />
        </Field>
        <p className="text-xs text-zinc-500">Currency: {trip.currency} (fixed once expenses exist).</p>
        <Button
          variant="secondary"
          className="w-full"
          loading={busy === "invite"}
          disabled={busy !== null}
          onClick={async () => {
            setBusy("invite");
            try {
              await t.run({ op: "trip.rotateInvite" }, { success: "New invite code. Old links no longer work." });
              onClose();
            } catch {
              setBusy(null);
            }
          }}
        >
          <RefreshCw className="size-4" /> Reset invite link
        </Button>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </div>
    </Sheet>
  );
}
