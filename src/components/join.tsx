"use client";
import { ArrowRight, Route, UserPlus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatPlainDate } from "@/lib/time";
import { api, errorMessage } from "@/lib/client/api";
import { getSession, saveSession } from "@/lib/client/session";
import { Avatar, Button, Card, Empty, Field, inputCls, Spinner } from "./ui";

interface Preview {
  trip: { id: string; name: string; startDate: string; endDate: string; status: string; isDemo: boolean; route: string[] };
  members: { id: string; name: string; claimed: boolean; role: string }[];
  alreadyMember: string | null;
}

export function JoinTrip() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);

  useEffect(() => {
    api<Preview>(`/api/join/${encodeURIComponent(code)}`)
      .then((p) => {
        // Already on this trip on this device: go straight in.
        if (getSession(p.trip.id)) router.replace(`/t/${p.trip.id}`);
        else setPreview(p);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [code, router]);

  async function join(body: { name: string } | { claimMemberId: string }, key: string) {
    setBusy(key);
    setFormErr(null);
    try {
      const r = await api<{ tripId: string; memberId: string; token: string }>(`/api/join/${encodeURIComponent(code)}`, { body });
      saveSession({ tripId: r.tripId, tripName: preview?.trip.name, memberId: r.memberId, tokens: { [r.memberId]: r.token } });
      router.replace(`/t/${r.tripId}`);
    } catch (e) {
      setFormErr(errorMessage(e));
      setBusy(null);
    }
  }

  if (error) {
    return (
      <div className="mx-auto max-w-md px-4 pt-16">
        <Empty icon={<Route className="size-6" />} title="Can't open this invite" action={<Link href="/" className="font-medium text-brand-600">Go to TripSplit</Link>}>
          {error}
        </Empty>
      </div>
    );
  }
  if (!preview) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const unclaimed = preview.members.filter((m) => !m.claimed);
  return (
    <div className="mx-auto min-h-dvh max-w-md px-4 pb-16 pt-8">
      <p className="text-sm font-medium text-brand-600">You&apos;re invited to</p>
      <h1 className="mt-1 text-3xl font-bold tracking-tight">{preview.trip.name}</h1>
      <p className="mt-1 text-sm text-zinc-500">
        {formatPlainDate(preview.trip.startDate)} – {formatPlainDate(preview.trip.endDate, { year: true })}
      </p>
      {preview.trip.route.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-1 text-sm text-zinc-700">
          {preview.trip.route.map((r, i) => (
            <span key={i} className="inline-flex items-center gap-1">
              {i > 0 && <ArrowRight className="size-3.5 text-zinc-400" />}
              {r}
            </span>
          ))}
        </p>
      )}
      <div className="mt-4 flex -space-x-2">
        {preview.members.map((m, i) => (
          <span key={m.id} className="rounded-full ring-2 ring-background">
            <Avatar name={m.name} order={i} size="sm" />
          </span>
        ))}
      </div>

      <Card className="mt-6 p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return setFormErr("Type your name.");
            join({ name: name.trim() }, "new");
          }}
          className="space-y-3"
        >
          <Field label="Your name" hint="Your join time is recorded, so you only share costs from when you join.">
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Neha" maxLength={40} autoFocus />
          </Field>
          {formErr && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{formErr}</p>}
          <Button type="submit" size="lg" className="w-full" loading={busy === "new"} disabled={preview.trip.status === "closed"}>
            <UserPlus className="size-5" /> Join the trip
          </Button>
          {preview.trip.status === "closed" && <p className="text-center text-sm text-zinc-500">This trip is closed.</p>}
        </form>
      </Card>

      {unclaimed.length > 0 && (
        <Card className="mt-4 p-4">
          <p className="text-sm font-semibold">Already added by the admin? Pick your name</p>
          <div className="mt-3 space-y-2">
            {unclaimed.map((m) => (
              <Button key={m.id} variant="secondary" className="w-full justify-start" loading={busy === m.id} onClick={() => join({ claimMemberId: m.id }, m.id)}>
                I&apos;m {m.name}
              </Button>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
