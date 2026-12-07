"use client";
import { relativeTime } from "@/lib/time";
import { Avatar, Sheet } from "../ui";
import { useT } from "./context";

export function ActivitySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Sheet open={open} onClose={onClose} title="What changed">
      <p className="pb-2 text-xs text-zinc-500">Every change anyone makes shows up here and on everyone&apos;s phone within a few seconds.</p>
      <ul className="space-y-3 pb-4">
        {t.s.activity.map((a) => {
          const m = a.memberId ? t.byId.get(a.memberId) : null;
          return (
            <li key={a.id} className="flex gap-3">
              <Avatar name={m?.name ?? "?"} order={m?.order ?? 0} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-zinc-800">{a.message}</p>
                <p className="text-[11px] text-zinc-400">{relativeTime(a.createdAt, new Date(t.s.serverTime).getTime())}</p>
              </div>
            </li>
          );
        })}
        {t.s.activity.length === 0 && <li className="text-sm text-zinc-500">Nothing yet.</li>}
      </ul>
    </Sheet>
  );
}
