import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { admin, appOrigin, bucket, headers, json, publicKey, rpc, url } from "../_shared/http.ts";

const safeImages = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];
function byteLimit(variable: string, fallback: number) {
  const value = Number(Deno.env.get(variable) ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${variable} configuration.`);
  return value;
}
const maxSize = Math.min(20 * 1024 ** 2, byteLimit("MAX_FILE_BYTES", 10 * 1024 ** 2));
const quota = byteLimit("ACCOUNT_QUOTA_BYTES", 250 * 1024 ** 2);
const accepted = (Deno.env.get("FILE_TYPES") ?? "*").split(",").map((type) => type.trim().toLowerCase());

async function readFile(request: Request, size: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Choose a file.");
  const bytes = new Uint8Array(size);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > size) throw new Error("The file size changed.");
      bytes.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (length !== size) throw new Error("The file size changed.");
  return bytes;
}
function mimeMatches(bytes: Uint8Array, mime: string) {
  const head = new TextDecoder().decode(bytes.subarray(0, 32));
  switch (mime) {
    case "image/png": return bytes[0] === 137 && head.slice(1, 4) === "PNG";
    case "image/jpeg": return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case "image/gif": return /^GIF8[79]a/.test(head);
    case "image/webp": return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
    case "image/avif": return head.slice(4, 8) === "ftyp" && /avif|avis/.test(head.slice(8));
    default: return true;
  }
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return json({ message: "Use POST." }, 405);
  const origin = request.headers.get("origin");
  if (origin && origin !== appOrigin) return json({ message: "This origin is unavailable." }, 403);
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return json({ message: "Sign in to continue." }, 401);
  const { data, error } = await admin.auth.getUser(token);
  const user = data.user;
  if (error || !user) return json({ message: "Sign in again." }, 401);
  const file = (action: string, p: Record<string, unknown>) => rpc("someday_file", { owner: user.id, action, p });
  const params = new URL(request.url).searchParams;
  const action = params.get("action");
  try {
    if (action === "upload") {
      const size = Number(params.get("size"));
      const mime = (request.headers.get("content-type") ?? "application/octet-stream").toLowerCase();
      if (!Number.isSafeInteger(size) || size < 1 || size > maxSize) throw new Error("This file exceeds the upload limit.");
      if (!/^[\w.+-]+\/[\w.+-]+$/.test(mime) || !accepted.some((type) => type === "*" || type === mime ||
        (type.endsWith("/*") && mime.startsWith(type.slice(0, -1))))) throw new Error("This file type is unavailable.");
      const ticket = await file("reserve", {
        id: params.get("id"), capsule: params.get("capsule"), reply: params.get("reply"), name: decodeURIComponent(request.headers.get("x-file-name") ?? ""),
        mime, size, max: maxSize, quota,
      });
      try {
        const bytes = await readFile(request, size);
        if (!mimeMatches(bytes, mime)) throw new Error("This file does not match its image format.");
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const checksum = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
        const { error: uploadError } = await bucket.upload(ticket.path, bytes, {
          contentType: "application/octet-stream", cacheControl: "0", upsert: false,
        });
        if (uploadError) throw new Error("Upload failed. Try again.");
        return json(await file("commit", { id: ticket.id, checksum }));
      } catch (failure) {
        await file("cancel", { id: ticket.id }).catch(() => undefined);
        throw failure;
      }
    }
    if (action === "download") {
      const id = params.get("id");
      const item = await file("read", { id });
      const { data: blob, error: downloadError } = await bucket.download(item.path, undefined, { cache: "no-store" });
      if (downloadError || !blob) return json({ message: "This file is unavailable." }, 404);
      await file("read", { id });
      const inline = params.get("inline") === "true" && safeImages.includes(item.mime);
      return new Response(blob.stream(), {
        headers: {
          ...headers,
          "Content-Type": inline ? item.mime : "application/octet-stream",
          "Content-Disposition": inline ? "inline" : "attachment",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }
    if (action === "cancel-upload") return json(await file("cancel_upload", { id: params.get("id") }));
    if (action === "remove") return json(await file("remove", { id: params.get("id") }));
    if (action === "delete-account") {
      const { password } = await request.json();
      const confirmation = createClient(url, publicKey, { auth: { autoRefreshToken: false, persistSession: false } });
      const { data: checked, error: checkError } = await confirmation.auth.signInWithPassword({ email: user.email!, password });
      if (checkError || checked.user?.id !== user.id) return json({ message: "Password confirmation failed." }, 403);
      await rpc("someday_maintenance", { action: "close", p: { owner: user.id } });
      const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
      if (deleteError) throw new Error("Account deletion is pending. Try again.");
      return json({});
    }
    return json({ message: "Unknown operation." }, 404);
  } catch (failure) {
    return json({ message: failure instanceof Error ? failure.message : "The request failed." }, 400);
  }
});
