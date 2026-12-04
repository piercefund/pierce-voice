import assert from "node:assert/strict";
import test from "node:test";

import { assertPrivateCampRepository, createCampOffer, ensureCampIssue, formatCampIssueBody, handleCampRoute } from "../src/cloudflare-camp.mjs";

const env = {
  PIERCE_CAMP_GITHUB_TOKEN: "x".repeat(40),
  PIERCE_CAMP_GITHUB_REPOSITORY: "piercefund/pierce-camp-ops"
};

const enrollment = {
  session_id: "SES-CAMP-TEST-1",
  opt_in_at: "2026-12-04T12:00:00.000Z",
  status: "waiting",
  guest: {
    first_name: "Test",
    email: "test@example.com",
    location: "San Diego",
    stage_of_career: "Exploring",
    industry: "Technology",
    vetted_resource: "O*NET OnLine",
    goal: "Explore data careers"
  }
};

test("Camp issue body contains structured fields and excludes raw transcript content", () => {
  const body = formatCampIssueBody({ ...enrollment, transcript: "private transcript" });
  assert.match(body, /First name: Test/);
  assert.match(body, /Email: test@example\.com/);
  assert.match(body, /Fixed check-in time: 12 Noon Pacific/);
  assert.doesNotMatch(body, /private transcript|transcript:/i);
});

test("Camp enrollment refuses a public GitHub repository before any issue write", async () => {
  const writes = [];
  const fetchImpl = async (url, init = {}) => {
    writes.push(init.method || "GET");
    return Response.json({ private: false });
  };
  await assert.rejects(assertPrivateCampRepository(env, fetchImpl), /github_repository_must_be_private/);
  await assert.rejects(ensureCampIssue(env, enrollment, fetchImpl), /github_repository_must_be_private/);
  assert.deepEqual(writes, ["GET", "GET"]);
});

test("Camp issue is created only after the repository privacy check passes", async () => {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname;
    requests.push({ path, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
    if (path === "/repos/piercefund/pierce-camp-ops") return Response.json({ private: true });
    if (path.endsWith("/labels") && (init.method || "GET") === "GET") return Response.json([]);
    if (path.endsWith("/labels")) return Response.json({ name: "pierce camp" });
    if (path === "/search/issues") return Response.json({ items: [] });
    if (path === "/repos/piercefund/pierce-camp-ops/issues") return Response.json({ number: 24, html_url: "https://github.com/piercefund/pierce-camp-ops/issues/24" });
    throw new Error(`unexpected request: ${path}`);
  };

  const result = await ensureCampIssue(env, enrollment, fetchImpl);
  assert.deepEqual(result, {
    number: 24,
    html_url: "https://github.com/piercefund/pierce-camp-ops/issues/24",
    repository: "piercefund/pierce-camp-ops"
  });
  const issueWrite = requests.find((request) => request.path === "/repos/piercefund/pierce-camp-ops/issues");
  assert.equal(issueWrite.body.labels[0], "pierce camp");
  assert.match(issueWrite.body.body, /SES-CAMP-TEST-1/);
});

test("unconfirmed Camp offers keep a prefill link without duplicating guest details", async () => {
  const objects = new Map();
  let version = 0;
  const bucket = {
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.etagDoesNotMatch === "*" && current) return null;
      const object = { text: String(value), etag: `etag-${++version}` };
      objects.set(key, object);
      return object;
    }
  };
  const session = {
    session_id: "SES-CAMP-TEST-1",
    guest: { name: "Test Guest", email: "test@example.com" },
    discovery: {
      guest_city: "San Diego", career_stage: "Exploring", industry: "Technology",
      useful_outcome: "Explore data careers"
    },
    resource: { name: "O*NET OnLine" }
  };
  const localEnv = { PIERCE_DATA: bucket, PIERCE_PUBLIC_BASE_URL: "https://voice.example" };
  await bucket.put("pierce-data/career-session-summaries.jsonl", `${JSON.stringify(session)}\n`);
  const offer = await createCampOffer(localEnv, session);
  const storedOffer = objects.get("pierce-data/pierce-camp/offers/SES-CAMP-TEST-1.json").text;
  assert.doesNotMatch(storedOffer, /test@example\.com|Test Guest/);

  const response = await handleCampRoute(new Request("https://voice.example/camp/join/lookup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: offer.token })
  }), localEnv);
  const details = await response.json();
  assert.equal(details.email, "test@example.com");
  assert.equal(details.first_name, "Test");
  assert.equal(details.time, "12 Noon Pacific");
});

test("Camp opt-out removes copied guest details from the private issue and Camp records", async () => {
  const objects = new Map();
  let version = 0;
  const bucket = {
    async get(key) { const value = objects.get(key); return value ? { etag: value.etag, text: async () => value.text } : null; },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.etagDoesNotMatch === "*" && current) return null;
      const saved = { text: String(value), etag: `etag-${++version}` }; objects.set(key, saved); return saved;
    }
  };
  const session = {
    session_id: enrollment.session_id,
    guest: { name: "Test Guest", email: "test@example.com" },
    discovery: { guest_city: "San Diego", career_stage: "Exploring", industry: "Technology", useful_outcome: "Explore careers", career_direction: "Technology" },
    resource: { name: "O*NET OnLine" }
  };
  await bucket.put("pierce-data/career-session-summaries.jsonl", `${JSON.stringify(session)}\n`);
  const localEnv = { ...env, PIERCE_DATA: bucket, PIERCE_PUBLIC_BASE_URL: "https://voice.example" };
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname, method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null; requests.push({ path, method, body });
    if (path === "/repos/piercefund/pierce-camp-ops") return Response.json({ private: true });
    if (path.endsWith("/labels")) return Response.json([{ name: "pierce camp" }]);
    if (path === "/search/issues") return Response.json({ items: [] });
    if (path === "/repos/piercefund/pierce-camp-ops/issues" && method === "POST") return Response.json({ number: 24, html_url: "https://github.com/piercefund/pierce-camp-ops/issues/24" });
    if (path.endsWith("/issues/24") && method === "PATCH") return Response.json({ number: 24 });
    throw new Error(`unexpected request: ${method} ${path}`);
  };
  const offer = await createCampOffer(localEnv, session);
  const post = (route, body) => new Request(`https://voice.example${route}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const joined = await handleCampRoute(post("/camp/join/confirm", { token: offer.token, rules_confirmed: true }), localEnv, fetchImpl);
  assert.equal(joined.status, 200);
  const optedOut = await handleCampRoute(post("/camp/join/opt-out", { token: offer.token }), localEnv, fetchImpl);
  assert.equal(optedOut.status, 200);
  const issue = requests.find((item) => item.path.endsWith("/issues/24") && item.method === "PATCH");
  assert.match(issue.body.body, /Camp details deleted/);
  assert.doesNotMatch(issue.body.body, /test@example\.com|Test Guest|San Diego/);
  const savedOffer = JSON.parse(objects.get(`pierce-data/pierce-camp/offers/${session.session_id}.json`).text);
  assert.equal(savedOffer.guest, undefined);
  const savedSession = JSON.parse(objects.get("pierce-data/career-session-summaries.jsonl").text.trim());
  assert.equal(savedSession.camp_enrollment.guest, undefined);
  assert.equal(savedSession.camp_enrollment.status, "opted_out");
});
