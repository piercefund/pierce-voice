import assert from "node:assert/strict";
import test from "node:test";

import { handleElevenLabsToolRoute } from "../src/cloudflare-elevenlabs-tools.mjs";
import { createGuestTakeaway, recordVoiceConfirmation } from "../src/cloudflare-guest-takeaway.mjs";

const SECRET = "test-elevenlabs-tool-bearer-secret-at-least-32-characters";

function toolRequest(path, body, authorization = `Bearer ${SECRET}`) {
  return new Request(`https://staging.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization },
    body: typeof body === "string" ? body : JSON.stringify(body)
  });
}

test("both tool routes require an authenticated ElevenLabs request", async () => {
  for (const path of ["/tools/lookup-onet-career", "/tools/lookup-resource-directory"]) {
    const response = await handleElevenLabsToolRoute(
      toolRequest(path, { query: "project management" }, "Bearer wrong-secret"),
      { ELEVENLABS_TOOL_BEARER_TOKEN: SECRET }
    );
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { ok: false, error: "Unauthorized." });
  }
});

test("O*NET tool returns bounded verified occupation summaries", async () => {
  const calls = [];
  const response = await handleElevenLabsToolRoute(
    toolRequest("/tools/lookup-onet-career", { query: "project management", limit: 2 }),
    { ELEVENLABS_TOOL_BEARER_TOKEN: SECRET, ONET_API_KEY: "private-onet-key" },
    async (url, init) => {
      calls.push({ url: String(url), init });
      const path = new URL(url).pathname;
      if (path === "/online/search") {
        return Response.json({ occupation: [
          { code: "13-1082.00", title: "Project Management Specialists", tags: { bright_outlook: true } },
          { code: "11-1021.00", title: "General and Operations Managers" }
        ] });
      }
      if (path === "/mnm/careers/13-1082.00/") {
        return Response.json({ code: "13-1082.00", title: "Project Management Specialists", what_they_do: "Coordinate project work.", on_the_job: ["Plan projects"] });
      }
      if (path === "/mnm/careers/11-1021.00/") {
        return Response.json({ code: "11-1021.00", title: "General and Operations Managers", what_they_do: "Plan operations.", on_the_job: ["Direct operations"] });
      }
      return Response.json({}, { status: 404 });
    }
  );

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.results.length, 2);
  assert.equal(body.results[0].title, "Project Management Specialists");
  assert.match(body.results[0].sourceUrl, /^https:\/\/www\.onetonline\.org\//);
  assert.ok(calls.every((call) => call.init.headers["x-api-key"] === "private-onet-key"));
  assert.doesNotMatch(JSON.stringify(body), /private-onet-key/);
});

test("resource directory returns only approved resources and preserves eligibility cautions", async () => {
  const response = await handleElevenLabsToolRoute(
    toolRequest("/tools/lookup-resource-directory", {
      query: "technology job training for a young person",
      location: "San Diego, California",
      limit: 3
    }),
    { ELEVENLABS_TOOL_BEARER_TOKEN: SECRET }
  );

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.results[0].key, "climb_hire_san_diego");
  assert.match(body.results[0].eligibility, /Eligibility/i);
  assert.ok(body.results.every((resource) => /^https:\/\//.test(resource.url)));
  assert.doesNotMatch(JSON.stringify(body), /evil\.example|participant-secret/);
});

test("tool routes reject malformed or oversized input without reflecting participant data", async () => {
  const malformed = await handleElevenLabsToolRoute(
    toolRequest("/tools/lookup-resource-directory", "{participant-secret"),
    { ELEVENLABS_TOOL_BEARER_TOKEN: SECRET }
  );
  assert.equal(malformed.status, 400);
  assert.doesNotMatch(await malformed.text(), /participant-secret/);

  const oversized = new Request("https://staging.example/tools/lookup-onet-career", {
    method: "POST",
    headers: {
      authorization: `Bearer ${SECRET}`,
      "content-type": "application/json",
      "content-length": String(17 * 1024)
    },
    body: JSON.stringify({ query: "health careers" })
  });
  const response = await handleElevenLabsToolRoute(oversized, {
    ELEVENLABS_TOOL_BEARER_TOKEN: SECRET,
    ONET_API_KEY: "private-onet-key"
  });
  assert.equal(response.status, 400);
});

test("reports recap email success if saving its sent status fails, without resending on retry", async () => {
  const objects = new Map();
  let version = 0;
  let putCount = 0;
  let sendCount = 0;
  const bucket = {
    async get(key) {
      const stored = objects.get(key);
      return stored ? { etag: stored.etag, text: async () => stored.text } : null;
    },
    async put(key, value, options = {}) {
      putCount += 1;
      if (putCount === 4) throw new Error("simulated sent-status write failure");
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      version += 1;
      const stored = { text: String(value), etag: `etag-${version}` };
      objects.set(key, stored);
      return { etag: stored.etag };
    }
  };
  const env = {
    ELEVENLABS_TOOL_BEARER_TOKEN: SECRET,
    PIERCE_DATA: bucket,
    EMAIL: {
      async send() {
        sendCount += 1;
        return { messageId: "provider-message-123" };
      }
    }
  };
  const recap = await createGuestTakeaway(env, {
    kind: "elevenlabs_web_recap",
    subject: "Your Pierce career session recap",
    body: "Goal: Explore urban planning. Next step: Review local programs."
  });
  assert.ok(recap.delivery_id);

  const payload = {
    delivery_id: recap.delivery_id,
    email: "voice@pierce.fund",
    email_consent: true,
    email_confirmed: true
  };
  assert.equal(await recordVoiceConfirmation(env, payload), true);
  const response = await handleElevenLabsToolRoute(
    toolRequest("/tools/send-voice-recap", payload), env
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    email_status: "sent",
    delivery_status_recorded: false
  });
  assert.equal(sendCount, 1);

  const retry = await handleElevenLabsToolRoute(
    toolRequest("/tools/send-voice-recap", payload), env
  );
  assert.equal(retry.status, 409);
  assert.equal(sendCount, 1);
});

test("voice send fails closed for expired proof, missing readback and concurrent record edits", async () => {
  let stored;
  const env = {
    ELEVENLABS_TOOL_BEARER_TOKEN: SECRET,
    PIERCE_DATA: {
      async get() { return { etag: "v1", text: async () => JSON.stringify(stored) }; },
      async put() { return null; }
    },
    EMAIL: { async send() { assert.fail("no provider call allowed"); } }
  };
  const payload = { delivery_id: crypto.randomUUID(), email: "fake@example.org", email_confirmed: true, email_consent: true };
  stored = { delivery_id: payload.delivery_id, kind: "elevenlabs_web_recap", status: "active",
    expires_at: new Date(Date.now() + 60_000).toISOString() };
  const send = () => handleElevenLabsToolRoute(toolRequest("/tools/send-voice-recap", payload), env);
  assert.equal(await recordVoiceConfirmation(env, payload), false);
  assert.equal((await send()).status, 403);
  stored.voice_confirmation = { expires_at: Date.now() - 1, recipient_hash: "expired" };
  assert.equal((await send()).status, 403);
});

test("cybersecurity surfaces the local IT bridge with its workload and age limits", async () => {
  for (const [age,location,expected] of [[32,"San Diego, CA",true],[22,"San Diego, CA",false],[32,"Denver, CO",false]]) {
    const res = await handleElevenLabsToolRoute(toolRequest("/tools/lookup-resource-directory",
      {query:"cybersecurity",location,age}),{ELEVENLABS_TOOL_BEARER_TOKEN:SECRET});
    const match = (await res.json()).results.find(r=>r.key==="climb_hire_san_diego");
    assert.equal(!!match,expected);
    if (match) {
      assert.equal(match.program.name,"IT Support training");
      assert.match(match.program.note,/20 hours/);
    }
  }
});
