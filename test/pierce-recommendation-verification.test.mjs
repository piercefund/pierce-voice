// Deterministic recommendation verification (Task 11).
//
// Every check is exercised with fixed inputs, including the failure cases:
// a recommendation that fails any check must never reach a caller.

import assert from "node:assert/strict";
import test from "node:test";

import {
  APPROVED_URL_HOSTS,
  filterVerifiedRecommendations,
  normalizeGuest,
  parseGuestLocation,
  recommendationFromEvent,
  recommendationFromResource,
  verifyDates,
  verifyEligibility,
  verifyEventById,
  verifyLocation,
  verifyNamedEvent,
  verifyRecommendation,
  verifyResourceEntry,
  verifyUrl
} from "../src/pierce-recommendation-verification.mjs";
import { formatCareerRecap } from "../src/pierce-career-recap-email.mjs";
import { handleElevenLabsToolRoute } from "../src/cloudflare-elevenlabs-tools.mjs";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const SAN_DIEGO = { location: "San Diego, California" };

function syntheticResource(overrides = {}) {
  return {
    kind: "resource",
    key: "test_resource",
    name: "Test Resource",
    urls: ["https://www.onetonline.org"],
    locations: ["online"],
    serviceArea: null,
    statewideCalifornia: false,
    dates: {},
    eligibilityRules: {},
    ...overrides
  };
}

function syntheticEvent(overrides = {}) {
  return {
    kind: "event",
    key: "test_event",
    name: "Test Event",
    urls: ["https://www.workforce.org/venue/zoom-virtual-447/"],
    format: "Online",
    location: "Zoom",
    dates: { startsAt: "2026-12-10T21:30:00Z" },
    eligibilityRules: {},
    ...overrides
  };
}

test("approved URL hosts are exactly the directory hosts plus the fixed set", () => {
  assert.deepEqual(APPROVED_URL_HOSTS, [
    "career.sdsu.edu",
    "careertraining.sdsu.edu",
    "climbhire.co",
    "globalcampus.sdsu.edu",
    "info.climbhire.co",
    "northcoastchurch.com",
    "sandag.org",
    "sbcssandiego.org",
    "startupsd.org",
    "voice.pierce.fund",
    "welcome.rescue.org",
    "workforce.org",
    "www.careeronestop.org",
    "www.coursera.org",
    "www.eventbrite.com",
    "www.mynextmove.org",
    "www.onetonline.org",
    "www.palomar.edu",
    "www.planning.org",
    "www.rescue.org",
    "www.sandag.org",
    "www.score.org",
    "www.workforce.org"
  ]);
});

test("URL check passes approved https hosts and rejects everything else", () => {
  assert.equal(verifyUrl("https://www.onetonline.org").status, "pass");
  assert.equal(verifyUrl("https://WWW.ONETONLINE.ORG/path?x=1").status, "pass");
  assert.equal(verifyUrl("https://www.palomar.edu/architecture/").status, "pass");
  assert.deepEqual(verifyUrl("https://evil.example/phish"), { status: "fail", reason: "unapproved_host:evil.example" });
  assert.deepEqual(verifyUrl("http://www.onetonline.org"), { status: "fail", reason: "not_https" });
  assert.deepEqual(verifyUrl("not a url"), { status: "fail", reason: "malformed_url" });
  assert.deepEqual(verifyUrl(""), { status: "fail", reason: "missing_url" });
  assert.deepEqual(verifyUrl("https://user:pass@www.onetonline.org"), { status: "fail", reason: "url_has_credentials" });
});

test("guest locations parse city and state from common spellings", () => {
  assert.deepEqual(parseGuestLocation("San Diego, California"), { city: "san diego", state: "california" });
  assert.deepEqual(parseGuestLocation("Escondido CA"), { city: "escondido", state: "california" });
  assert.deepEqual(parseGuestLocation("San Diego"), { city: "san diego", state: "" });
  assert.deepEqual(parseGuestLocation(""), { city: "", state: "" });
  assert.deepEqual(normalizeGuest("Vista, CA"), {
    city: "vista",
    state: "california",
    age: null,
    affiliations: [],
    populations: []
  });
  assert.equal(normalizeGuest({ age: null }).age, null);
  assert.equal(normalizeGuest({ age: "" }).age, null);
});

test("location check gates local resources to their service area", () => {
  const palomar = recommendationFromResource(
    "palomar_architectural_drafting", "Architectural Drafting Certificate of Achievement");
  assert.equal(verifyLocation(palomar, SAN_DIEGO).status, "pass");
  assert.equal(verifyLocation(palomar, { location: "Vista, California" }).status, "pass");
  assert.deepEqual(verifyLocation(palomar, { location: "Los Angeles, California" }),
    { status: "fail", reason: "guest_outside_service_area" });
  assert.deepEqual(verifyLocation(palomar, {}),
    { status: "unverified", reason: "guest_location_unknown" });
});

test("location check passes online and national resources anywhere", () => {
  const onet = recommendationFromResource("onet_online");
  assert.equal(verifyLocation(onet, { location: "New York, New York" }).status, "pass");
  const statewide = syntheticResource({
    locations: ["san diego", "california"],
    serviceArea: ["san diego"],
    statewideCalifornia: true
  });
  assert.equal(verifyLocation(statewide, { location: "Fresno, California" }).status, "pass");
  assert.deepEqual(verifyLocation(statewide, { location: "Portland, Oregon" }),
    { status: "fail", reason: "guest_outside_service_area" });
});

test("location check gates in-person events to the San Diego area", () => {
  const ride = syntheticEvent({
    format: "In person",
    location: "Bikeway Village, Imperial Beach, CA",
    urls: ["https://sandag.org/events-calendar/group-bike-ride-2026-12-05"]
  });
  assert.equal(verifyLocation(ride, SAN_DIEGO).status, "pass");
  assert.equal(verifyLocation(ride, { location: "Imperial Beach, California" }).status, "pass");
  assert.deepEqual(verifyLocation(ride, { location: "Los Angeles, California" }),
    { status: "fail", reason: "event_outside_service_area" });
  assert.deepEqual(verifyLocation(ride, {}),
    { status: "unverified", reason: "event_location_unknown" });
  assert.equal(verifyLocation(syntheticEvent(), SAN_DIEGO).status, "pass");
});

test("date check passes current dates and rejects expired or invalid ones", () => {
  assert.equal(verifyDates(syntheticResource(), NOW).status, "pass");
  assert.equal(verifyDates(syntheticEvent(), NOW).status, "pass");
  assert.deepEqual(
    verifyDates(syntheticEvent({ dates: { startsAt: "2026-12-01T21:30:00Z" } }), NOW),
    { status: "fail", reason: "expired:startsAt" });
  assert.deepEqual(
    verifyDates(syntheticEvent({ dates: { startsAt: "2026-12-10T21:30:00Z", registrationClosesAt: "2026-12-01T18:00:00Z" } }), NOW),
    { status: "fail", reason: "expired:registrationClosesAt" });
  assert.deepEqual(
    verifyDates(syntheticEvent({ dates: { startsAt: "soon" } }), NOW),
    { status: "fail", reason: "invalid_date:startsAt" });
});

test("eligibility check enforces age ranges from the directory", () => {
  const sbcs = recommendationFromResource("sbcs", "Work Readiness Program");
  assert.equal(verifyEligibility(sbcs, { ...SAN_DIEGO, age: 20 }).status, "pass");
  assert.deepEqual(verifyEligibility(sbcs, { ...SAN_DIEGO, age: 15 }),
    { status: "fail", reason: "below_minimum_age" });
  assert.deepEqual(verifyEligibility(sbcs, { ...SAN_DIEGO, age: 30 }),
    { status: "fail", reason: "above_maximum_age" });
  assert.deepEqual(verifyEligibility(sbcs, SAN_DIEGO),
    { status: "unverified", reason: "age_unknown" });
  const climb = recommendationFromResource("climb_hire_san_diego", "IT Apprenticeship");
  assert.deepEqual(verifyEligibility(climb, { ...SAN_DIEGO, age: 17 }),
    { status: "fail", reason: "below_minimum_age" });
  assert.equal(verifyEligibility(climb, { ...SAN_DIEGO, age: 24 }).status, "pass");
  assert.deepEqual(verifyEligibility(climb, { ...SAN_DIEGO, age: 25 }),
    { status: "fail", reason: "above_maximum_age" });
  const climbTraining = recommendationFromResource("climb_hire_san_diego", "IT Support training");
  assert.deepEqual(verifyEligibility(climbTraining, { ...SAN_DIEGO, age: 23 }),
    { status: "fail", reason: "below_minimum_age" });
  assert.equal(verifyEligibility(climbTraining, { ...SAN_DIEGO, age: 30 }).status, "pass");
  assert.deepEqual(verifyEligibility(climb, { ...SAN_DIEGO, age: null }),
    { status: "unverified", reason: "age_unknown" });
});

test("eligibility check enforces residency and affiliation rules", () => {
  const aiReady = recommendationFromResource("sdsu_global_campus", "AI-Ready California");
  assert.equal(verifyEligibility(aiReady, { location: "Fresno, California" }).status, "pass");
  assert.deepEqual(verifyEligibility(aiReady, { location: "New York, New York" }),
    { status: "fail", reason: "residency_mismatch" });
  assert.deepEqual(verifyEligibility(aiReady, {}),
    { status: "unverified", reason: "residency_unknown" });
  const sdsu = recommendationFromResource("sdsu_careers");
  assert.equal(verifyEligibility(sdsu, { ...SAN_DIEGO, affiliations: ["SDSU student"] }).status, "pass");
  assert.deepEqual(verifyEligibility(sdsu, { ...SAN_DIEGO, affiliations: ["ucsd student"] }),
    { status: "fail", reason: "affiliation_mismatch" });
  assert.deepEqual(verifyEligibility(sdsu, SAN_DIEGO),
    { status: "unverified", reason: "affiliation_unknown" });
});

test("eligibility with no structured rules is unverified, never a pass", () => {
  const onet = recommendationFromResource("onet_online");
  assert.deepEqual(verifyEligibility(onet, SAN_DIEGO),
    { status: "unverified", reason: "no_structured_eligibility_rules" });
});

test("the full gate passes a verified recommendation and blocks any failure", () => {
  const palomar = recommendationFromResource(
    "palomar_architectural_drafting", "Architectural Drafting Certificate of Achievement");
  const passed = verifyRecommendation(palomar, SAN_DIEGO, NOW);
  assert.equal(passed.ok, true);
  assert.deepEqual(passed.failures, []);
  assert.deepEqual(passed.unverified, ["eligibility:no_structured_eligibility_rules"]);

  const failed = verifyRecommendation(palomar, { location: "Los Angeles, California" }, NOW);
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.failures, ["location:guest_outside_service_area"]);

  const badUrl = verifyRecommendation(syntheticResource({ urls: ["https://evil.example/x"] }), SAN_DIEGO, NOW);
  assert.equal(badUrl.ok, false);
  assert.deepEqual(badUrl.failures, ["urls:unapproved_host:evil.example"]);

  const missing = verifyRecommendation(null, SAN_DIEGO, NOW);
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.failures, ["missing_recommendation"]);
});

test("the filter splits verified from rejected recommendations", () => {
  const { verified, rejected } = filterVerifiedRecommendations([
    recommendationFromResource("onet_online"),
    recommendationFromResource("sbcs", "Work Readiness Program"),
    recommendationFromEvent(null)
  ], { ...SAN_DIEGO, age: 30 }, NOW);
  assert.deepEqual(verified.map((entry) => entry.key), ["onet_online"]);
  assert.equal(rejected.length, 2);
  assert.deepEqual(rejected[0].result.failures, ["eligibility:above_maximum_age"]);
  assert.deepEqual(rejected[1].result.failures, ["missing_recommendation"]);
});

test("resource and event lookups verify by key and id", () => {
  assert.equal(verifyResourceEntry("onet_online", undefined, SAN_DIEGO, NOW).ok, true);
  assert.deepEqual(verifyResourceEntry("not_a_resource", undefined, SAN_DIEGO, NOW),
    { ok: false, checks: null, failures: ["unknown_resource"], unverified: [] });
  assert.deepEqual(verifyResourceEntry("palomar_architectural_drafting", "No Such Program", SAN_DIEGO, NOW),
    { ok: false, checks: null, failures: ["unknown_resource"], unverified: [] });

  assert.equal(verifyEventById("sdwp-career-interests-2026-12-03", SAN_DIEGO, NOW).ok, true);
  const expired = verifyEventById("sdwp-career-interests-2026-12-03", SAN_DIEGO, Date.parse("2026-12-04T12:00:00Z"));
  assert.equal(expired.ok, false);
  assert.deepEqual(expired.failures, ["dates:expired:startsAt"]);
  const closing = verifyEventById("sandag-bikeway-2026-12-05", SAN_DIEGO, Date.parse("2026-12-05T00:00:00Z"));
  assert.equal(closing.ok, false);
  assert.deepEqual(closing.failures, ["dates:expired:registrationClosesAt"]);
  assert.deepEqual(verifyEventById("no-such-event", SAN_DIEGO, NOW),
    { ok: false, checks: null, failures: ["unknown_event"], unverified: [] });
});

test("a named directory event is verified strictly; a generic event type passes", () => {
  const named = verifyNamedEvent("Connecting Interests with Careers Workshop", SAN_DIEGO, NOW);
  assert.equal(named.ok, true);
  assert.equal(named.status, "verified_event");
  const expired = verifyNamedEvent("Connecting Interests with Careers Workshop", SAN_DIEGO, Date.parse("2026-12-04T12:00:00Z"));
  assert.equal(expired.ok, false);
  assert.equal(expired.status, "failed_event");
  const generic = verifyNamedEvent("Data careers information session", SAN_DIEGO, NOW);
  assert.equal(generic.ok, true);
  assert.equal(generic.status, "event_type");
});

const TOOL_SECRET = "test-elevenlabs-tool-bearer-secret-at-least-32-characters";

function toolRequest(path, body) {
  return new Request(`https://staging.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOOL_SECRET}` },
    body: JSON.stringify(body)
  });
}

test("resource directory lookup keeps verified local programs and drops out-of-area ones", async () => {
  const sanDiego = await handleElevenLabsToolRoute(
    toolRequest("/tools/lookup-resource-directory", {
      query: "architectural drafting",
      location: "San Diego, California",
      limit: 3
    }),
    { ELEVENLABS_TOOL_BEARER_TOKEN: TOOL_SECRET }
  );
  assert.equal(sanDiego.status, 200);
  const sanDiegoBody = await sanDiego.json();
  assert.ok(sanDiegoBody.results.some((resource) => resource.key === "palomar_architectural_drafting"));

  const losAngeles = await handleElevenLabsToolRoute(
    toolRequest("/tools/lookup-resource-directory", {
      query: "architectural drafting",
      location: "Los Angeles, California",
      limit: 3
    }),
    { ELEVENLABS_TOOL_BEARER_TOKEN: TOOL_SECRET }
  );
  assert.equal(losAngeles.status, 200);
  const losAngelesBody = await losAngeles.json();
  assert.ok(!losAngelesBody.results.some((resource) => resource.key === "palomar_architectural_drafting"));

  const youth = await handleElevenLabsToolRoute(
    toolRequest("/tools/lookup-resource-directory", {
      query: "youth work readiness",
      location: "Los Angeles, California",
      limit: 3
    }),
    { ELEVENLABS_TOOL_BEARER_TOKEN: TOOL_SECRET }
  );
  assert.equal(youth.status, 200);
  const youthBody = await youth.json();
  assert.ok(!youthBody.results.some((resource) => resource.key === "sbcs"));
});

test("career recap includes a current verified event and omits an expired one", () => {
  const fields = [
    ["Career direction", "Career exploration"],
    ["Guidance", "Recommended resource: O*NET OnLine"],
    ["Next step", "Compare two analyst roles"]
  ];
  const current = formatCareerRecap(fields, {
    preparedAt: new Date("2026-12-02T12:00:00Z"),
    recommendedEventId: "sdwp-career-interests-2026-12-03"
  });
  assert.match(current.body, /Connecting Interests with Careers Workshop/);
  assert.match(current.body, /https:\/\/www\.workforce\.org\/venue\/zoom-virtual-447\//);
  assert.match(current.body, /www\.onetonline\.org/);

  const expired = formatCareerRecap(fields, {
    preparedAt: new Date("2026-12-04T12:00:00Z"),
    recommendedEventId: "sdwp-career-interests-2026-12-03"
  });
  assert.doesNotMatch(expired.body, /Connecting Interests with Careers Workshop/);
  assert.doesNotMatch(expired.body, /Recommended Event/);
});

test("career recap falls back when no resource line is verified", () => {
  const fields = [
    ["Career direction", "Career exploration"],
    ["Guidance", "We talked about general next steps."],
    ["Next step", "Compare two analyst roles"]
  ];
  const recap = formatCareerRecap(fields, { preparedAt: new Date("2026-12-02T12:00:00Z") });
  assert.match(recap.body, /This recap has no verified resource link/);
});
