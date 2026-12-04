// Deterministic verification for every Pierce Voice recommendation.
//
// Task 11: before a resource, program, or event reaches a caller, it must
// pass four checks — location, dates, eligibility, and approved URLs.
// A recommendation that fails any check is rejected and never reaches a
// caller. A check that cannot be decided from the facts the guest has
// shared is reported as "unverified": it does not block the recommendation,
// but it is surfaced so the caller flow can ask the guest or tell them to
// confirm eligibility and intake with the provider.
//
// This module is pure and deterministic: no I/O, no environment access, no
// model calls. Every check can run in a unit test with fixed inputs.

import { PIERCE_APPROVED_RESOURCES } from "./pierce-approved-resources.mjs";
import {
  getRecommendedEvent,
  listRecommendedEvents,
  listRecommendedEventUrls
} from "./pierce-recommended-events.mjs";
import { isSanDiegoBased } from "./pierce-san-diego-updates.mjs";

const DATE_FIELDS = [
  "startsAt",
  "registrationClosesAt",
  "endsAt",
  "validUntil",
  "expiresAt",
  "deadlineAt"
];

// Hosts that are always approved for links Pierce hands to a caller, in
// addition to every host already present in the curated directory.
const FIXED_APPROVED_HOSTS = [
  "voice.pierce.fund",
  "workforce.org",
  "www.score.org",
  "www.workforce.org"
];

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function buildApprovedHosts() {
  const hosts = new Set(FIXED_APPROVED_HOSTS);
  for (const resource of Object.values(PIERCE_APPROVED_RESOURCES)) {
    for (const url of [resource.url, resource.contactUrl]) {
      const host = hostOf(url);
      if (host) hosts.add(host);
    }
    for (const program of resource.programs || []) {
      const host = hostOf(program.url);
      if (host) hosts.add(host);
    }
  }
  for (const url of listRecommendedEventUrls()) {
    const host = hostOf(url);
    if (host) hosts.add(host);
  }
  return Object.freeze([...hosts].sort());
}

// The approved URL hosts, derived from the curated directory plus the fixed
// hosts above. A host lands here only because a reviewed directory entry
// already links to it. Tests assert the exact list so a directory change
// that adds a new host is visible in review.
export const APPROVED_URL_HOSTS = buildApprovedHosts();

const STATE_ALIASES = Object.freeze({ ca: "california", calif: "california" });

function normalizeCity(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Split a free-text guest location such as "San Diego, California" or
// "Escondido CA" into a normalized city and state. A state of "" means the
// guest did not state one.
export function parseGuestLocation(value) {
  const text = String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return { city: "", state: "" };
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  let city = parts[0] || "";
  let state = "";
  if (parts.length > 1) {
    state = parts[parts.length - 1].replace(/\b(us|usa|united states)\b/g, "").trim();
    state = STATE_ALIASES[state] || state;
  } else {
    const match = city.match(/^(.*?)\s+(ca|california|calif)$/);
    if (match) {
      city = match[1];
      state = STATE_ALIASES[match[2]] || match[2];
    }
  }
  city = city.replace(/\s+(ca|california)$/, "").trim();
  return { city, state };
}

// Normalize the guest facts a check may use. The location may be a string
// ("San Diego, California") or an object ({ city, state, location }).
export function normalizeGuest(guest) {
  if (typeof guest === "string") guest = { location: guest };
  const location = parseGuestLocation(guest?.location ?? guest?.city ?? "");
  const state = String(guest?.state || "").trim().toLowerCase();
  const age = guest?.age;
  return {
    city: location.city,
    state: STATE_ALIASES[state] || state || location.state,
    age: age !== null && age !== undefined && age !== "" && Number.isFinite(Number(age))
      ? Number(age)
      : null,
    affiliations: Array.isArray(guest?.affiliations)
      ? guest.affiliations.map((item) => String(item).toLowerCase().trim()).filter(Boolean)
      : [],
    populations: Array.isArray(guest?.populations)
      ? guest.populations.map((item) => String(item).toLowerCase().trim()).filter(Boolean)
      : []
  };
}

function pass(reason) {
  return { status: "pass", reason };
}

function fail(reason) {
  return { status: "fail", reason };
}

function unverified(reason) {
  return { status: "unverified", reason };
}

// --- Approved URLs -------------------------------------------------------

export function verifyUrl(url) {
  if (typeof url !== "string" || !url.trim()) return fail("missing_url");
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return fail("malformed_url");
  }
  if (parsed.protocol !== "https:") return fail("not_https");
  if (parsed.username || parsed.password) return fail("url_has_credentials");
  const host = parsed.hostname.toLowerCase();
  if (!APPROVED_URL_HOSTS.includes(host)) return fail(`unapproved_host:${host}`);
  return pass("approved_url");
}

function verifyRecommendationUrls(recommendation) {
  const urls = recommendation.urls || [];
  if (!urls.length) return fail("missing_url");
  for (const url of urls) {
    const result = verifyUrl(url);
    if (result.status !== "pass") return result;
  }
  return pass("approved_urls");
}

// --- Location ------------------------------------------------------------

// A resource that lists "online" among its locations is reachable online,
// so location never blocks it. A resource without "online" is local: the
// guest must be in its service area, or in California when the resource is
// flagged statewide. An event is online or it must be in the San Diego
// area, matching the existing event lookup.
export function verifyLocation(recommendation, guestInput) {
  const guest = normalizeGuest(guestInput);
  if (recommendation.kind === "event") {
    if (String(recommendation.format || "").toLowerCase() === "online") {
      return pass("online_event");
    }
    if (!guest.city) return unverified("event_location_unknown");
    return isSanDiegoBased(guest.city)
      ? pass("in_person_event_in_service_area")
      : fail("event_outside_service_area");
  }
  const locations = recommendation.locations || [];
  if (locations.map((location) => String(location).toLowerCase()).includes("online")) {
    return pass("online_resource");
  }
  if (!recommendation.serviceArea) return pass("national_resource");
  if (!guest.city && !guest.state) return unverified("guest_location_unknown");
  if (recommendation.serviceArea.map(normalizeCity).includes(normalizeCity(guest.city))) {
    return pass("guest_city_in_service_area");
  }
  if (recommendation.statewideCalifornia && guest.state === "california") {
    return pass("statewide_california_resource");
  }
  return fail("guest_outside_service_area");
}

// --- Dates ---------------------------------------------------------------

// Every date field present on the recommendation must parse and must still
// be in the future. Entries with no date fields have nothing to expire and
// pass. Mirrors the event lookup: an event is current while its
// registration close (or start, when there is no close) is still ahead.
export function verifyDates(recommendation, now = Date.now()) {
  const dates = recommendation.dates || {};
  const present = DATE_FIELDS.filter((field) =>
    dates[field] !== undefined && dates[field] !== null && dates[field] !== "");
  if (!present.length) return pass("no_dates_to_check");
  for (const field of present) {
    const parsed = Date.parse(dates[field]);
    if (Number.isNaN(parsed)) return fail(`invalid_date:${field}`);
    if (parsed <= now) return fail(`expired:${field}`);
  }
  return pass("dates_current");
}

// --- Eligibility ---------------------------------------------------------

// Eligibility rules live on the directory entries as `eligibilityRules` and
// only encode facts the directory already states in its notes (age ranges,
// California residency, an SDSU affiliation). A rule is checked only when
// the guest has stated the fact it needs; a missing fact is "unverified",
// never a pass and never a fail. A stated fact that contradicts a rule is
// a fail. A recommendation with no structured rules is "unverified": the
// caller flow must still tell the guest to confirm eligibility and intake
// with the provider.
export function verifyEligibility(recommendation, guestInput) {
  const rules = recommendation.eligibilityRules || {};
  if (!Object.keys(rules).length) {
    return unverified("no_structured_eligibility_rules");
  }
  const guest = normalizeGuest(guestInput);
  if (rules.minAge !== undefined || rules.maxAge !== undefined) {
    if (guest.age === null) return unverified("age_unknown");
    if (rules.minAge !== undefined && guest.age < rules.minAge) {
      return fail("below_minimum_age");
    }
    if (rules.maxAge !== undefined && guest.age > rules.maxAge) {
      return fail("above_maximum_age");
    }
  }
  if (rules.residency) {
    if (!guest.state) return unverified("residency_unknown");
    const allowed = rules.residency.map((state) => String(state).toLowerCase());
    if (!allowed.includes(guest.state)) return fail("residency_mismatch");
  }
  for (const [field, reason] of [["affiliations", "affiliation"], ["populations", "population"]]) {
    const wanted = rules[field];
    if (!wanted) continue;
    const stated = guest[field];
    if (!stated.length) return unverified(`${reason}_unknown`);
    const allowed = wanted.map((item) => String(item).toLowerCase());
    const matches = stated.some((item) =>
      allowed.some((rule) => item === rule || item.includes(rule)));
    if (!matches) return fail(`${reason}_mismatch`);
  }
  return pass("eligibility_verified");
}

// --- Normalized recommendations ------------------------------------------

// Build the shape the checks run on from a directory resource key and an
// optional program name. Returns null when the key or program is unknown.
export function recommendationFromResource(resourceKey, programName) {
  const resource = PIERCE_APPROVED_RESOURCES[resourceKey];
  if (!resource) return null;
  const program = programName
    ? (resource.programs || []).find((entry) => entry.name === programName)
    : null;
  if (programName && !program) return null;
  return {
    kind: "resource",
    key: resourceKey,
    name: program ? `${resource.name} — ${program.name}` : resource.name,
    urls: [resource.url, resource.contactUrl, program?.url].filter(Boolean),
    locations: [...(resource.locations || [])],
    serviceArea: resource.serviceArea ? [...resource.serviceArea] : null,
    statewideCalifornia: Boolean(resource.statewideCalifornia),
    dates: {},
    eligibilityRules: { ...(resource.eligibilityRules || {}), ...(program?.eligibilityRules || {}) }
  };
}

// Build the shape the checks run on from a recommended event entry.
export function recommendationFromEvent(event) {
  if (!event) return null;
  return {
    kind: "event",
    key: event.id,
    name: event.name,
    urls: [event.url].filter(Boolean),
    format: event.format,
    location: event.location || "",
    dates: {
      startsAt: event.startsAt,
      registrationClosesAt: event.registrationClosesAt
    },
    eligibilityRules: {}
  };
}

// --- The gate ------------------------------------------------------------

// Run all four checks on one recommendation. `ok` is false when any check
// fails. Unverified checks never block, but they are listed so the caller
// flow can ask the guest or flag the item for provider confirmation.
export function verifyRecommendation(recommendation, guestInput, now = Date.now()) {
  if (!recommendation || typeof recommendation !== "object") {
    return {
      ok: false,
      checks: {
        location: fail("missing_recommendation"),
        dates: fail("missing_recommendation"),
        eligibility: fail("missing_recommendation"),
        urls: fail("missing_recommendation")
      },
      failures: ["missing_recommendation"],
      unverified: []
    };
  }
  const checks = {
    location: verifyLocation(recommendation, guestInput),
    dates: verifyDates(recommendation, now),
    eligibility: verifyEligibility(recommendation, guestInput),
    urls: verifyRecommendationUrls(recommendation)
  };
  const failures = Object.entries(checks)
    .filter(([, check]) => check.status === "fail")
    .map(([name, check]) => `${name}:${check.reason}`);
  const unverifiedList = Object.entries(checks)
    .filter(([, check]) => check.status === "unverified")
    .map(([name, check]) => `${name}:${check.reason}`);
  return { ok: failures.length === 0, checks, failures, unverified: unverifiedList };
}

// Split a list of recommendations into the ones that passed every check and
// the ones that failed, with the failing result attached for logging. Only
// the `verified` list may reach a caller.
export function filterVerifiedRecommendations(recommendations, guestInput, now = Date.now()) {
  const verified = [];
  const rejected = [];
  for (const recommendation of recommendations || []) {
    const result = verifyRecommendation(recommendation, guestInput, now);
    if (result.ok) verified.push(recommendation);
    else rejected.push({ recommendation, result });
  }
  return { verified, rejected };
}

// Verify a directory resource (and optional program) for one guest. Used by
// the career session completion route, where the resource arrives as a key.
export function verifyResourceEntry(resourceKey, programName, guestInput, now = Date.now()) {
  const recommendation = recommendationFromResource(resourceKey, programName);
  if (!recommendation) {
    return {
      ok: false,
      checks: null,
      failures: ["unknown_resource"],
      unverified: []
    };
  }
  return verifyRecommendation(recommendation, guestInput, now);
}

// Verify a recommended event by its directory id. Used by the recap flow,
// where the event arrives as an id. An unknown or expired id fails.
export function verifyEventById(eventId, guestInput, now = Date.now()) {
  const event = getRecommendedEvent(eventId);
  if (!event) {
    return { ok: false, checks: null, failures: ["unknown_event"], unverified: [] };
  }
  return verifyRecommendation(recommendationFromEvent(event), guestInput, now);
}

// Verify an event named in free text, as it arrives in a career session
// completion. When the name matches a directory event, that event is
// verified strictly. When it matches nothing, it is an event type (a
// generic description such as "a local job fair"), which the safety policy
// allows when no verified event fits; it is reported, not blocked.
export function verifyNamedEvent(eventName, guestInput, now = Date.now()) {
  const wanted = normalizeCity(eventName);
  const event = listRecommendedEvents().find((entry) => normalizeCity(entry.name) === wanted);
  if (!event) return { ok: true, status: "event_type", failures: [], unverified: [] };
  const result = verifyRecommendation(recommendationFromEvent(event), guestInput, now);
  return { ...result, status: result.ok ? "verified_event" : "failed_event" };
}
