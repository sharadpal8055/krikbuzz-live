"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Loader2 } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "./ui/button";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

export function WicketAlertButton({ matchId }: { matchId: string }) {
  const [supported, setSupported] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const canPush =
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    setSupported(canPush);
    if (!canPush) return;

    let cancelled = false;
    api
      .getPushPublicKey()
      .then(async (res) => {
        if (cancelled) return;
        if (!res.enabled || !res.publicKey) return;
        setPublicKey(res.publicKey);
        const reg = await navigator.serviceWorker.getRegistration("/sw.js");
        const existing = await reg?.pushManager.getSubscription();
        if (!cancelled && existing) setSubscribed(true);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  if (!supported || !publicKey) return null;

  const toggle = async () => {
    setBusy(true);
    setNote(null);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();

      if (existing) {
        await api.unsubscribePush(existing.endpoint).catch(() => {});
        await existing.unsubscribe();
        setSubscribed(false);
        setNote("Wicket alerts off");
      } else {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          setNote("Notifications blocked in browser settings");
          return;
        }
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
        await api.subscribePush(matchId, sub.toJSON());
        setSubscribed(true);
        setNote("Wicket alerts on");
      }
      setTimeout(() => setNote(null), 2500);
    } catch {
      setNote("Could not update push alert setting");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex items-center">
      <Button
        type="button"
        variant={subscribed ? "primary" : "ghost"}
        size="icon"
        onClick={toggle}
        disabled={busy}
        aria-pressed={subscribed}
        aria-label={subscribed ? "Disable wicket push alerts" : "Enable wicket push alerts"}
        title={subscribed ? "Wicket alerts ON" : "Enable wicket alerts"}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : subscribed ? (
          <Bell className="h-4 w-4" />
        ) : (
          <BellOff className="h-4 w-4" />
        )}
      </Button>
      {note && (
        <span
          role="status"
          className="absolute right-0 top-10 z-40 whitespace-nowrap rounded-lg border border-stadium-border bg-stadium-card px-2.5 py-1 text-[11px] font-medium text-slate-100 shadow-lg"
        >
          {note}
        </span>
      )}
    </div>
  );
}