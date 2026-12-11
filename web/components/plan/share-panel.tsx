"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import QRCode from "qrcode";
import { Check, Copy, ExternalLink, Eye } from "lucide-react";
import type { View } from "@/lib/plan/types";

function ago(iso: string) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function SharePanel({ token, views }: { token: string; views: View[] }) {
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const url = origin ? `${origin}/p/${token}` : "";
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!url) return;
    QRCode.toDataURL(url, { margin: 1, width: 240 }).then(setQr).catch(() => setQr(null));
  }, [url]);

  const last = views[0];
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      {qr && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qr} alt="QR code for the customer link" className="size-28 shrink-0 rounded-lg border bg-white p-1" />
      )}
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium">Customer link</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/50 px-2 py-1.5 text-xs">{url}</code>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "Copied" : "Copy"}
          </button>
          <a href={`/p/${token}?preview=1`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted">
            <ExternalLink className="size-3.5" /> Preview
          </a>
        </div>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Eye className="size-4" />
          {views.length === 0 ? "Not opened yet" : `Opened ${views.length} time${views.length === 1 ? "" : "s"} · last ${ago(last.at)} on ${last.device} (version ${last.version})`}
        </p>
      </div>
    </div>
  );
}
