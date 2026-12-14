import test from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/cloudflare-worker.mjs";

function fixture() {
  const objects = new Map();
  const token = "fictional-test-token-for-summary-fixture";
  const env = {
    ELEVENLABS_TOOL_BEARER_TOKEN: token,
    EMAIL: { send() { assert.fail("No mail should be sent"); } },
    PIERCE_DATA: {
      async put(key, value, options) {
        if (options.onlyIf.etagDoesNotMatch === "*" && objects.has(key)) return null;
        objects.set(key, value);
        return { etag: "test" };
      },
      async get(key) { return objects.has(key) ? { text: async () => objects.get(key) } : null; },
      async head(key) { return objects.has(key) ? {} : null; },
      async delete(key) { objects.delete(key); }
    }
  };
  async function post(action, payload) {
    const prep = action === "prepare";
    const route = prep ? "/tools/prepare-guest-recap" : "/web-summary/" + action;
    const res = await handleRequest(new Request("https://staging.example" + route, {
      method: "POST", headers: { "content-type": "application/json", ...(prep ? { authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(payload)
    }), env);
    return { status: res.status, ...await res.json() };
  }
  async function prepare() {
    const data = await post("prepare", { career_goal: "Explore library work", strength: "Organization",
      guidance: "Recommended resource: CareerOneStop\nCompare training.\nEmail draft: sensitive fiction",
      next_step: "Check programs on Monday", email_consent: true });
    assert.equal(data.status, 200);
    return { delivery_id: data.delivery_id, career_direction: "Library technician", challenge: "Course fees",
      summary_consent: true, transcript: "omit this", raw_audio: "private", guest_email: "private@example.org" };
  }
  const summaries = () => [...objects].filter(([key]) => key.startsWith("pierce-data/web-career-summaries/"));
  return { objects, post, prepare, summaries };
}

test("separate consent, six structured fields, private deletion and retention beyond delivery", async () => {
  const { objects, post, prepare, summaries } = fixture();
  const first = await prepare();
  const preview = await post("preview", first);
  assert.equal(preview.preview.recommended_resource, "CareerOneStop");
  assert.equal((await post("save", { ...first, summary_consent: false, email_consent: true })).status, 403);
  assert.equal(summaries().length, 0);
  const result = await post("save", first);
  assert.equal(result.status, 200);
  assert.match(result.deletion_code, /^[0-9a-f]{64}$/);
  assert.deepEqual(await post("save", first), result);
  assert.equal((await post("save", { ...first, challenge: "Changed" })).status, 409);
  assert.equal(summaries().length, 1);
  const [key, text] = summaries()[0];
  const { consented_at, ...record } = JSON.parse(text);
  assert.ok(Date.parse(consented_at));
  assert.deepEqual(record, { version: 1, interaction_mode: "quiet", goal: "Explore library work",
    career_direction: "Library technician", strengths: "Organization", challenge: "Course fees",
    recommended_resource: "CareerOneStop", next_step: "Check programs on Monday" });
  assert.ok(!(key + text).includes(result.deletion_code));
  objects.delete("pierce-data/guest-takeaway-deliveries/" + first.delivery_id + ".json");
  assert.equal(objects.get(key), text);
  const second = await post("save", await prepare());
  assert.equal(summaries().length, 2);
  assert.equal((await post("delete", result)).status, 400);
  assert.equal((await post("delete", { deletion_code: "0".repeat(64), confirmation: "DELETE" })).status, 404);
  assert.equal((await post("delete", { ...result, confirmation: "DELETE" })).status, 200);
  assert.equal(objects.has(key), false);
  assert.equal(summaries().length, 1);
  assert.equal((await post("delete", { ...second, confirmation: "DELETE" })).status, 200);
});

test("expired, wrong-kind and missing deliveries cannot save a summary", async () => {
  const { objects, post, prepare, summaries } = fixture();
  const body = await prepare();
  const [key, value] = [...objects][0];
  assert.equal((await post("save", { ...body, challenge: "name@example.org" })).status, 400);
  for (const change of [{ expires_at: new Date(0).toISOString() }, { kind: "other" }, { status: "sent" }]) {
    objects.set(key, JSON.stringify({ ...JSON.parse(value), ...change }));
    assert.equal((await post("save", body)).status, 410);
  }
  objects.clear();
  assert.equal((await post("save", body)).status, 404);
  assert.equal(summaries().length, 0);
});

test("backup key restores a lost code locally without storing either secret", async () => {
  const { prepare, post, summaries } = fixture();
  const saved = await post("save", await prepare());
  assert.match(saved.recovery_key, /^[0-9a-f]{64}$/);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("delete-web-summary:" + saved.recovery_key));
  const restored = Buffer.from(hash).toString("hex");
  assert.equal(restored, saved.deletion_code);
  assert.ok(!JSON.stringify(summaries()).includes(saved.recovery_key));
  assert.equal((await post("delete", { deletion_code: saved.recovery_key, confirmation: "DELETE" })).status, 404);
  assert.equal((await post("delete", { deletion_code: restored, confirmation: "DELETE" })).status, 200);
});

test("plain guidance from the staging procedure keeps both approved IT links and all three actions", async () => {
  const {post,objects}=fixture();
  const prepared = await post("prepare",{
    career_goal:"Transition from retail to cybersecurity through IT support",
    guidance:"Start with self-paced, low-cost online IT support certificates via CareerOneStop to fit a schedule of three hours per week and a $100 budget, keeping Climb Hire San Diego in mind for a more intensive program later.",
    next_step:"Spend three hours next week: one hour searching CareerOneStop, one hour updating LinkedIn, and one hour contacting a mentor.",
    email_consent:true
  });
  assert.equal(prepared.status,200);
  const delivery=JSON.parse([...objects.values()][0]);
  for (const text of [delivery.body,delivery.html]) {
    assert.match(text,/careeronestop.org.*find-local-training/);
    assert.match(text,/climbhire.co\/job-training-programs-san-diego/);
    assert.match(text,/20 hours a week/);
    assert.match(text,/Seven-day plan/);
    assert.match(text,/contacting a mentor/);
  }
});

test("short partner name with a plural seven-day timeframe keeps both approved IT links and all three actions", async () => {
  const {post,objects}=fixture();
  const prepared = await post("prepare",{
    career_goal:"Transition from retail to cybersecurity through IT support",
    guidance:"Start with self-paced, low-cost online IT support certificates via CareerOneStop to fit a schedule of three hours per week and a $100 budget, keeping Climb Hire in mind as a future option when more time is available.",
    next_step:"Complete a three-hour action plan over the next seven days: one hour searching CareerOneStop, one hour updating LinkedIn, and one hour contacting a mentor.",
    email_consent:true
  });
  assert.equal(prepared.status,200);
  const delivery=JSON.parse([...objects.values()][0]);
  for (const text of [delivery.body,delivery.html]) {
    assert.match(text,/careeronestop.org.*find-local-training/);
    assert.match(text,/climbhire.co\/job-training-programs-san-diego/);
    assert.match(text,/20 hours a week/);
    assert.match(text,/Seven-day plan/);
    assert.match(text,/contacting a mentor/);
  }
});

test("a declined Climb Hire mention cannot become a fallback link", async () => {
  const {post,objects}=fixture();
  const result=await post("prepare",{career_goal:"IT support",guidance:"Skip Climb Hire and study independently.",next_step:"Review one course.",email_consent:true});
  assert.equal(result.status,200);
  const delivery=JSON.parse([...objects.values()][0]);
  for (const text of [delivery.body,delivery.html]) assert.doesNotMatch(text,/climbhire\.co/);
});
