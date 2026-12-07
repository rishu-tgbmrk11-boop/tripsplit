"use client";
import { Download, Share } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Card } from "./ui";

const ENABLED = process.env.NODE_ENV === "production";

/** Registers the service worker (public/sw.js) in production. */
export function ServiceWorker() {
  useEffect(() => {
    if (!ENABLED || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
    rememberForOffline();
  }, []);
  return null;
}

/**
 * Ask the service worker to keep this page and the built files it loaded, so the installed app
 * opens it with no network next time (even if it was first opened before the worker started).
 */
export function rememberForOffline() {
  if (!ENABLED || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready
    .then((reg) => {
      const files = performance
        .getEntriesByType("resource")
        .map((e) => e.name)
        .filter((u) => u.includes("/_next/static/"));
      reg.active?.postMessage({ type: "cache", urls: [window.location.pathname, ...files] });
    })
    .catch(() => {});
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** "Install TripSplit" card: Android/desktop Chrome get a button, iPhone gets the two-tap hint. */
export function InstallCard() {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    if (standalone) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPromptEvent);
    };
    const onInstalled = () => setPrompt(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    const t = window.setTimeout(() => setIos(/iphone|ipad|ipod/i.test(navigator.userAgent)), 0);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!prompt && !ios) return null;
  return (
    <Card className="mt-4 flex items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-zinc-800">Install TripSplit on your phone</p>
        <p className="text-xs text-zinc-500">
          {prompt ? "Opens like an app, and trips you've opened work without network." : (
            <>
              Tap <Share className="inline size-3.5 align-text-bottom" /> Share, then <b>Add to Home Screen</b>. Trips you&apos;ve opened then work without network.
            </>
          )}
        </p>
      </div>
      {prompt && (
        <Button
          size="sm"
          onClick={async () => {
            await prompt.prompt().catch(() => {});
            setPrompt(null);
          }}
        >
          <Download className="size-4" /> Install
        </Button>
      )}
    </Card>
  );
}
