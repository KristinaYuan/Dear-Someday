import { createClient } from "npm:@supabase/supabase-js@2.120.0";

export const url = Deno.env.get("SUPABASE_URL")!;
function defaultKey(name: string) {
  return JSON.parse(Deno.env.get(name) ?? "{}").default as string | undefined;
}
export const publicKey = defaultKey("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY")!;
export const admin = createClient(url, defaultKey("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
export const bucket = admin.storage.from("capsule-files");
export const appOrigin = Deno.env.get("APP_ORIGIN") ?? "http://localhost:5173";
export const headers = {
  "Access-Control-Allow-Origin": appOrigin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-file-name",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Vary": "Origin",
};
export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}
export async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(error.code === "P0001" ? error.message : "The request could not be completed.");
  return data;
}
