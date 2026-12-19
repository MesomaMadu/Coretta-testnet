"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch, getApiToken } from "@/lib/api";

export async function readPhoto(file: File) {
  if (file.size > 5 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("Choose a JPEG, PNG or WebP photo up to 5 MB.");
  const image = await createImageBitmap(file);
  try {
    const size = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context || !size) throw new Error("Image unavailable");
    context.drawImage(image, (image.width-size)/2, (image.height-size)/2, size, size, 0, 0, 128, 128);
    const data = context.getImageData(0,0,128,128).data;
    let bytes = "";
    for (let i=0; i<data.length; i+=4096) bytes += String.fromCharCode(...data.subarray(i,i+4096));
    return btoa(bytes);
  } finally { image.close(); }
}

export function ProfilePhoto({ pixels }: { pixels: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(128,128);
    const data = atob(pixels);
    for (let i=0; i<data.length; i++) image.data[i] = data.charCodeAt(i);
    ctx.putImageData(image,0,0);
  }, [pixels]);
  return <canvas aria-label="Profile photo" role="img" ref={ref} width="128" height="128" className="size-full rounded-full"/>;
}

export function useProfilePhoto(connected: boolean) {
  const [pixels, setPixels] = useState<string | null>(null);
  useEffect(() => {
    let controller: AbortController | undefined;
    function refresh() {
      controller?.abort();
      setPixels(null);
      const token = getApiToken();
      if (!connected || !token) return;
      controller = new AbortController();
      const signal = controller.signal;
      void apiFetch<{avatar:string|null}>("/v1/me/avatar", { signal }).then(data => {
        if (!signal.aborted && token === getApiToken()) setPixels(data.avatar);
      }).catch(() => { /* Use initials when the photo is unavailable. */ });
    }
    const storage = (event:StorageEvent) => { if (!event.key || event.key === "Coretta_api_token") refresh(); };
    refresh();
    window.addEventListener("storage", storage);
    window.addEventListener("coretta-api-session-updated", refresh);
    return () => {
      controller?.abort();
      window.removeEventListener("storage", storage);
      window.removeEventListener("coretta-api-session-updated", refresh);
    };
  }, [connected]);
  return connected ? pixels : null;
}
