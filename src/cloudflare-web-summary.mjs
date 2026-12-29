// A delivery is a short-lived capability. A separate, one-way derived code
// permits deletion without disclosing that capability or storing an address.
const prefix = "pierce-data/web-career-summaries/";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const reply = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

function field(value) {
  if (typeof value !== "string") return "";
  const clean = value.trim().replace(/\s+/g, " ");
  return clean.length <= 280 && !/@|https?:\/\//i.test(clean) ? clean : "";
}

export async function handleWebSummary(action, body, bucket) {
  if (!bucket) return reply({ ok: false }, 503);
  if (action === "delete") {
    const code = body?.deletion_code;
    if (typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code) || body.confirmation !== "DELETE") {
      return reply({ ok: false }, 400);
    }
    const key = prefix + await digest(code) + ".json";
    if (!await bucket.head(key)) return reply({ ok: false }, 404);
    await bucket.delete(key);
    return reply({ ok: true });
  }
  const id = body?.delivery_id;
  if (typeof id !== "string" || !uuid.test(id)) return reply({ ok: false }, 400);
  const object = await bucket.get("pierce-data/guest-takeaway-deliveries/" + id + ".json");
  if (!object) return reply({ ok: false }, 404);
  const delivery = JSON.parse(await object.text());
  if (delivery.delivery_id !== id || delivery.kind !== "elevenlabs_web_recap" ||
      delivery.status !== "active" || !(Date.parse(delivery.expires_at) > Date.now()) || !delivery.summary_fields) {
    return reply({ ok: false }, 410);
  }
  const { goal, strengths, next_step, recommended_resource } = delivery.summary_fields;
  const preview = { goal: field(goal), strengths: field(strengths), next_step: field(next_step),
    recommended_resource: field(recommended_resource) || null };
  if (action === "preview") return reply({ ok: true, preview });
  if (action !== "save" || body.summary_consent !== true) return reply({ ok: false }, 403);
  const record = {
    ...preview, career_direction: field(body.career_direction), challenge: field(body.challenge),
    interaction_mode: "quiet", consented_at: new Date().toISOString(), version: 1
  };
  if (!record.goal || !record.career_direction || !record.challenge || !record.next_step) {
    return reply({ ok: false }, 400);
  }
  const recovery = await digest("recover-web-summary:" + id);
  const code = await digest("delete-web-summary:" + recovery);
  const key = prefix + await digest(code) + ".json";
  const saved = await bucket.put(key, JSON.stringify(record), {
    onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" }
  });
  if (!saved) {
    const existing = await bucket.get(key);
    if (!existing) return reply({ ok: false }, 409);
    const prior = JSON.parse(await existing.text());
    if (prior.career_direction !== record.career_direction || prior.challenge !== record.challenge) {
      return reply({ ok: false, deletion_code: code, recovery_key: recovery }, 409);
    }
  }
  return reply({ ok: true, deletion_code: code, recovery_key: recovery });
}
