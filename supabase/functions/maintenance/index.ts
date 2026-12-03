import { appOrigin, bucket, json, rpc } from "../_shared/http.ts";

const secret = Deno.env.get("MAINTENANCE_SECRET");
const appUrl = (Deno.env.get("APP_URL") ?? appOrigin).replace(/\/+$/, "");
const mailKey = Deno.env.get("RESEND_API_KEY");
const sender = Deno.env.get("REMINDER_FROM");
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char));
type Job = { id: string; key: string; email: string; title?: string; attempt: number };
async function maintenance(action: string, p: Record<string, unknown> = {}) {
  return rpc("someday_maintenance", { action, p });
}
Deno.serve(async (request) => {
  if (request.method !== "POST" || !secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return json({ message: "Access denied." }, 403);
  }
  try {
    const paths: string[] = await maintenance("sweep");
    let storageError = false;
    if (paths.length) {
      const { error } = await bucket.remove(paths);
      storageError = Boolean(error);
      if (!error) await maintenance("gc_done", { paths });
    }
    const jobs: Job[] = mailKey && sender ? await maintenance("mail") : [];
    let failed = 0;
    for (const job of jobs) {
      const link = `${appUrl}/capsule/${job.id}`;
      const title = job.title ? `<p>${escapeHtml(job.title)}</p>` : "";
      const result = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${mailKey}`, "content-type": "application/json", "Idempotency-Key": job.key },
        body: JSON.stringify({
          from: sender, to: [job.email], subject: "Your someday is here.",
          html: `<p>Your someday is here.</p>${title}<p><a href="${escapeHtml(link)}">Open Dear Someday</a></p>`,
          text: `Your someday is here.\n${job.title ? job.title + "\n" : ""}Open Dear Someday\n${link}`,
        }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => null);
      const ok = result?.ok ?? false;
      if (!ok) failed++;
      await maintenance("mail_done", { id: job.id, attempt: job.attempt, ok });
      await new Promise((resolve) => setTimeout(resolve, 550));
    }
    return json({ files: paths.length, jobs: jobs.length, failed, storageError }, storageError || failed ? 502 : 200);
  } catch {
    return json({ message: "Maintenance failed." }, 500);
  }
});
