import { sendGmail } from "./cloudflare-google-api.mjs";

const CAREER_KEY = "pierce-data/career-session-summaries.jsonl";
const OFFER_PREFIX = "pierce-data/pierce-camp/offers/";
const MAX_BODY_BYTES = 16 * 1024;
const OFFER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CAMP_LABEL = "pierce camp";
const CHECK_IN_TIME = "12 Noon Pacific";
const RULES = ["Listen with Grace", "Speak with Humility", "No Shaming"];

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" }
  });
}

function clean(value, maxLength = 240) {
  return String(value || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>\"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[character]);
}

async function readJson(request) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) throw new RangeError("request_too_large");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) throw new RangeError("request_too_large");
  const value = JSON.parse(text || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("invalid_request");
  return value;
}

function offerKey(sessionId) {
  return `${OFFER_PREFIX}${sessionId}.json`;
}

function tokenKey(token) {
  return `${OFFER_PREFIX}by-token/${token}.json`;
}

function publicBaseUrl(env) {
  return String(env.PIERCE_PUBLIC_BASE_URL || "https://voice.pierce.fund").replace(/\/$/, "");
}

function offerUrl(env, token) {
  return `${publicBaseUrl(env)}/camp/join#${token}`;
}

function campGuest(session) {
  const firstName = clean(session.guest?.name).split(/\s+/)[0];
  return {
    first_name: firstName,
    email: clean(session.guest?.email, 254).toLowerCase(),
    location: clean(session.discovery?.guest_city),
    stage_of_career: clean(session.discovery?.career_stage),
    industry: clean(session.discovery?.industry),
    vetted_resource: clean(session.resource?.name),
    goal: clean(session.discovery?.useful_outcome || session.discovery?.career_direction),
    career_direction: clean(session.discovery?.career_direction)
  };
}

export async function createCampOffer(env, session, fetchImpl = fetch) {
  if (!env?.PIERCE_DATA || !session?.session_id) return { ok: false, url: "" };
  const key = offerKey(session.session_id);
  const existing = await env.PIERCE_DATA.get(key);
  if (existing) {
    try {
      const offer = JSON.parse(await existing.text());
      if (offer.expires_at && Date.parse(offer.expires_at) > Date.now()) {
        return { ok: true, url: offerUrl(env, offer.token), token: offer.token };
      }
    } catch {
      // Replace an invalid, expired offer below using an R2 conditional write.
    }
  }
  const createdAt = new Date();
  const offer = {
    version: 1,
    token: crypto.randomUUID(),
    session_id: session.session_id,
    status: "offered",
    created_at: createdAt.toISOString(),
    expires_at: new Date(createdAt.getTime() + OFFER_TTL_MS).toISOString()
  };
  const stored = await env.PIERCE_DATA.put(key, JSON.stringify(offer), {
    onlyIf: existing ? { etagMatches: existing.etag } : { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  if (!stored) return createCampOffer(env, session, fetchImpl);
  await env.PIERCE_DATA.put(tokenKey(offer.token), JSON.stringify({ session_id: session.session_id }), {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  return { ok: true, url: offerUrl(env, offer.token), token: offer.token };
}

async function readOffer(env, token) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)) return null;
  const pointer = await env.PIERCE_DATA.get(tokenKey(token));
  if (!pointer) return null;
  let reference;
  try { reference = JSON.parse(await pointer.text()); } catch { return null; }
  const key = offerKey(clean(reference.session_id, 80));
  const object = await env.PIERCE_DATA.get(key);
  if (!object) return null;
  try {
    const offer = JSON.parse(await object.text());
    if (offer.token !== token) return null;
    if (!offer.guest) {
      const sessions = await env.PIERCE_DATA.get(CAREER_KEY);
      if (!sessions) return null;
      const session = (await sessions.text()).split("\n").filter(Boolean)
        .map((line) => JSON.parse(line)).find((row) => row.session_id === offer.session_id);
      if (!session) return null;
      offer.guest = campGuest(session);
    }
    return { key, object, offer };
  } catch { return null; }
}

function markdownCell(value) {
  return clean(value, 500).replace(/[\\`*_{}\[\]()<>|]/g, "\\$&");
}

export function formatCampIssueBody(enrollment) {
  const guest = enrollment.guest;
  return [
    "## Pierce Camp enrollment",
    "",
    `- Session ID: ${markdownCell(enrollment.session_id)}`,
    `- First name: ${markdownCell(guest.first_name)}`,
    `- Email: ${markdownCell(guest.email)}`,
    `- Location: ${markdownCell(guest.location)}`,
    `- Stage of career: ${markdownCell(guest.stage_of_career)}`,
    `- Industry: ${markdownCell(guest.industry)}`,
    `- Vetted resource: ${markdownCell(guest.vetted_resource)}`,
    `- Goal: ${markdownCell(guest.goal)}`,
    `- Opt-in time: ${markdownCell(enrollment.opt_in_at)}`,
    `- Camp status: ${markdownCell(enrollment.status)}`,
    `- Fixed check-in time: ${CHECK_IN_TIME}`,
    "",
    `<!-- pierce-camp-session:${markdownCell(enrollment.session_id)} -->`
  ].join("\n");
}

function repoName(env) {
  const repository = String(env.PIERCE_CAMP_GITHUB_REPOSITORY || "piercefund/pierce-camp-ops").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new TypeError("github_repository_invalid");
  return repository;
}

async function githubRequest(env, path, init = {}, fetchImpl = fetch) {
  const token = String(env.PIERCE_CAMP_GITHUB_TOKEN || "");
  if (token.length < 20) throw new Error("github_not_configured");
  const response = await fetchImpl(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
      ...init.headers
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`github_api_${response.status}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

export async function assertPrivateCampRepository(env, fetchImpl = fetch) {
  const repository = repoName(env);
  const details = await githubRequest(env, `/repos/${repository}`, {}, fetchImpl);
  if (details.private !== true) throw new Error("github_repository_must_be_private");
  return repository;
}

async function findIssue(env, repository, sessionId, fetchImpl) {
  const query = encodeURIComponent(`repo:${repository} is:issue in:title ${sessionId}`);
  const result = await githubRequest(env, `/search/issues?q=${query}&per_page=10`, {}, fetchImpl);
  return (result.items || []).find((item) =>
    item.title === `Pierce Camp enrollment ${sessionId}` && item.pull_request == null
  ) || null;
}

async function ensureCampLabel(env, repository, fetchImpl) {
  const labels = await githubRequest(env, `/repos/${repository}/labels?per_page=100`, {}, fetchImpl);
  if ((labels || []).some((label) => String(label.name || "").toLowerCase() === CAMP_LABEL)) return;
  try {
    await githubRequest(env, `/repos/${repository}/labels`, {
      method: "POST",
      body: JSON.stringify({ name: CAMP_LABEL, color: "1d76db", description: "Pierce Camp guest enrollment" })
    }, fetchImpl);
  } catch (error) {
    if (error.status !== 422) throw error;
  }
}

export async function ensureCampIssue(env, enrollment, fetchImpl = fetch) {
  const repository = await assertPrivateCampRepository(env, fetchImpl);
  await ensureCampLabel(env, repository, fetchImpl);
  let issue = await findIssue(env, repository, enrollment.session_id, fetchImpl);
  if (!issue) {
    issue = await githubRequest(env, `/repos/${repository}/issues`, {
      method: "POST",
      body: JSON.stringify({
        title: `Pierce Camp enrollment ${enrollment.session_id}`,
        body: formatCampIssueBody(enrollment),
        labels: [CAMP_LABEL]
      })
    }, fetchImpl);
  } else if (String(issue.body || "") !== formatCampIssueBody(enrollment)) {
    issue = await githubRequest(env, `/repos/${repository}/issues/${issue.number}`, {
      method: "PATCH",
      body: JSON.stringify({ body: formatCampIssueBody(enrollment), labels: [CAMP_LABEL] })
    }, fetchImpl);
  }
  return { number: issue.number, html_url: issue.html_url, repository };
}

async function updateCareerSession(env, sessionId, camp, fetchImpl = fetch) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const object = await env.PIERCE_DATA.get(CAREER_KEY);
    if (!object) return false;
    const text = await object.text();
    const lines = text.split("\n").filter(Boolean);
    let found = false;
    const updated = lines.map((line) => {
      const row = JSON.parse(line);
      if (row.session_id !== sessionId) return line;
      found = true;
      const prior = row.camp_enrollment || {};
      const { delete_guest: deleteGuest, ...campFields } = camp;
      return JSON.stringify({ ...row, camp_enrollment: {
        ...prior, ...campFields,
        ...(deleteGuest ? { guest: undefined } : {})
      } });
    });
    if (!found) return false;
    const written = await env.PIERCE_DATA.put(CAREER_KEY, `${updated.join("\n")}\n`, {
      onlyIf: { etagMatches: object.etag },
      httpMetadata: { contentType: "application/x-ndjson; charset=utf-8" }
    });
    if (written) return true;
  }
  return false;
}

function rulesConfirmed(body) {
  return body.rules_confirmed === true;
}

function validateGuest(guest) {
  return Boolean(
    guest.first_name && guest.first_name.length <= 60 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guest.email) &&
    guest.location && guest.stage_of_career && guest.industry &&
    guest.vetted_resource && guest.goal
  );
}

async function confirmJoin(request, env, fetchImpl) {
  const body = await readJson(request);
  const found = await readOffer(env, clean(body.token, 64));
  if (!found || Date.parse(found.offer.expires_at) <= Date.now()) return json({ ok: false, reason: "offer_expired" }, 404);
  const { offer } = found;
  const alreadyWaiting = offer.status === "waiting";
  if (offer.status === "opted_out") return json({ ok: false, reason: "opted_out" }, 409);
  const guest = {
    first_name: clean(body.first_name || offer.guest.first_name, 60),
    email: clean(body.email || offer.guest.email, 254).toLowerCase(),
    location: clean(body.location || offer.guest.location),
    stage_of_career: clean(body.stage_of_career || offer.guest.stage_of_career),
    industry: clean(body.industry || offer.guest.industry),
    vetted_resource: clean(body.vetted_resource || offer.guest.vetted_resource),
    goal: clean(body.goal || offer.guest.goal)
  };
  if (!rulesConfirmed(body) || !validateGuest(guest)) return json({ ok: false, reason: "confirmation_required" }, 400);
  const optInAt = offer.opt_in_at || new Date().toISOString();
  const enrollment = {
    session_id: offer.session_id,
    opt_in_at: optInAt,
    status: "waiting",
    fixed_check_in_time: CHECK_IN_TIME,
    guest
  };
  let issue;
  try {
    issue = await ensureCampIssue(env, enrollment, fetchImpl);
  } catch (error) {
    const reason = error.message === "github_repository_must_be_private"
      ? "github_repository_must_be_private"
      : error.message === "github_not_configured" ? "github_not_configured" : "github_issue_sync_failed";
    return json({ ok: false, reason }, 503);
  }
  const persisted = await updateCareerSession(env, offer.session_id, {
    ...enrollment,
    issue_number: issue.number,
    issue_url: issue.html_url,
    updated_at: new Date().toISOString()
  }, fetchImpl);
  if (!persisted) return json({ ok: false, reason: "session_record_unavailable" }, 503);
  const savedOffer = { ...offer, guest, status: "waiting", opt_in_at: optInAt, issue_number: issue.number, updated_at: new Date().toISOString() };
  const offerSaved = await env.PIERCE_DATA.put(found.key, JSON.stringify(savedOffer), {
    onlyIf: { etagMatches: found.object.etag },
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  if (!offerSaved) return json({ ok: false, reason: "join_already_processing" }, 409);
  let emailSent = false;
  if (!alreadyWaiting && body.send_confirmation_email !== false) try {
    await sendGmail(env, {
      to: guest.email,
      subject: "You’re in the Pierce Camp waiting pool",
      body: [
        `Hi ${guest.first_name},`, "", "You’re in the Pierce Camp waiting pool.",
        "Pierce will match you with 1 or 2 peers based on location, career stage, and industry.",
        `Weekly check-in time: ${CHECK_IN_TIME}.`,
        "Your group will meet for 15–20 minutes and share who you are, one recent challenge, and what you’ll work on.",
        `Group rules: ${RULES.join("; ")}.`, "",
        `Review or opt out: ${offerUrl(env, offer.token)}`, "", "Pierce"
      ].join("\n")
    });
    emailSent = true;
  } catch (error) {
    console.error(JSON.stringify({ event: "pierce_camp_confirmation_email_failed", session_id: offer.session_id, reason: error?.reason || "email_failed" }));
  }
  return json({ ok: true, status: "waiting", email_sent: emailSent, first_name: guest.first_name });
}

async function optOut(request, env, fetchImpl) {
  const body = await readJson(request);
  const found = await readOffer(env, clean(body.token, 64));
  if (!found) return json({ ok: false, reason: "offer_expired" }, 404);
  const { offer } = found;
  const optOutAt = new Date().toISOString();
  if (offer.status === "waiting" && offer.issue_number) {
    try {
      const repository = await assertPrivateCampRepository(env, fetchImpl);
      const issueBody = [
        "## Pierce Camp enrollment", "", `- Session ID: ${markdownCell(offer.session_id)}`,
        "- Camp status: opted out; Camp details deleted", `- Deleted at: ${optOutAt}`,
        "", `<!-- pierce-camp-session:${markdownCell(offer.session_id)} -->`
      ].join("\n");
      await githubRequest(env, `/repos/${repository}/issues/${offer.issue_number}`, {
        method: "PATCH", body: JSON.stringify({ body: issueBody, state: "closed" })
      }, fetchImpl);
    } catch (error) {
      console.error(JSON.stringify({ event: "pierce_camp_opt_out_issue_update_failed", session_id: offer.session_id, reason: error?.message || "github_failed" }));
      return json({ ok: false, reason: "deletion_pending" }, 503);
    }
  }
  const { guest: _guest, ...offerWithoutGuest } = offer;
  const saved = { ...offerWithoutGuest, status: "opted_out", opted_out_at: optOutAt, updated_at: optOutAt };
  const written = await env.PIERCE_DATA.put(found.key, JSON.stringify(saved), {
    onlyIf: { etagMatches: found.object.etag },
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  if (!written) return json({ ok: false, reason: "try_again" }, 409);
  const recordUpdated = await updateCareerSession(env, offer.session_id, {
    status: "opted_out", opted_out_at: optOutAt, updated_at: optOutAt, delete_guest: true
  }, fetchImpl);
  if (!recordUpdated) return json({ ok: false, reason: "deletion_pending" }, 503);
  return json({ ok: true, status: "opted_out" });
}

function parseMatchedComment(body) {
  const field = (name) => {
    const match = new RegExp(`^${name}:[ \\t]*(.+)$`, "im").exec(body);
    return clean(match?.[1], 500);
  };
  const firstNames = field("Cohort members").split(/\s*,\s*/).map((name) => clean(name, 60));
  const day = field("Day");
  const time = field("Time");
  const meetUrl = field("Google Meet");
  const firstNamePattern = /^(?:\p{L}[\p{L}\p{M}'’-]{0,58})(?: \p{L}[\p{L}\p{M}'’-]{0,58})?$/u;
  if (firstNames.length < 2 || firstNames.length > 3 || firstNames.some((name) => !firstNamePattern.test(name)) ||
      !["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].includes(day) ||
      !/^12 Noon(?: Pacific)?$/i.test(time) || !/^https:\/\/meet\.google\.com\/[a-z0-9-]+$/i.test(meetUrl)) return null;
  return { first_names: firstNames, day, time: CHECK_IN_TIME, meet_url: meetUrl };
}

function hmacSha256(secret, value) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    .then((key) => crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

async function validSignature(secret, body, signature) {
  if (!secret || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const digest = new Uint8Array(await hmacSha256(secret, body));
  const expected = `sha256=${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const left = new TextEncoder().encode(expected);
  const right = new TextEncoder().encode(signature.toLowerCase());
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left[index] ^ right[index];
  return mismatch === 0;
}

async function githubComment(request, env, fetchImpl) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return json({ ok: false }, 413);
  if (!await validSignature(env.PIERCE_CAMP_GITHUB_WEBHOOK_SECRET, raw, request.headers.get("x-hub-signature-256") || "")) {
    return json({ ok: false }, 401);
  }
  if (request.headers.get("x-github-event") !== "issue_comment") return json({ ok: true, ignored: true });
  let event;
  try { event = JSON.parse(raw); } catch { return json({ ok: false }, 400); }
  if (event.action !== "created" || !event.issue || !event.comment) return json({ ok: true, ignored: true });
  const actor = String(env.PIERCE_CAMP_GITHUB_ACTOR || "").trim().toLowerCase();
  if (!actor || String(event.comment.user?.login || "").toLowerCase() !== actor) return json({ ok: true, ignored: true });
  if (!(event.issue.labels || []).some((label) => String(label.name || "").toLowerCase() === CAMP_LABEL)) return json({ ok: true, ignored: true });
  const match = parseMatchedComment(String(event.comment.body || ""));
  if (!match) return json({ ok: true, ignored: true });
  const repository = await assertPrivateCampRepository(env, fetchImpl);
  const issue = await githubRequest(env, `/repos/${repository}/issues/${event.issue.number}`, {}, fetchImpl);
  const issueBody = String(issue.body || "");
  const field = (name) => clean(new RegExp(`^- ${name}:[ \\t]*(.*)$`, "im").exec(issueBody)?.[1], 500);
  const sessionId = field("Session ID");
  const email = field("Email").toLowerCase();
  const firstName = field("First name");
  if (!/^SES-[A-Z0-9-]+$/i.test(sessionId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !firstName) return json({ ok: false, reason: "issue_data_invalid" }, 400);
  if (String(field("Camp status")).toLowerCase() !== "waiting") return json({ ok: true, duplicate: true });
  const participantNames = [...match.first_names];
  const guestNameIndex = participantNames.findIndex((name) => name.toLowerCase() === firstName.toLowerCase());
  if (guestNameIndex >= 0) participantNames.splice(guestNameIndex, 1);
  if (!participantNames.length || participantNames.length > 2) return json({ ok: false, reason: "cohort_size_invalid" }, 400);
  const schedule = await nextWeekdayAtNoon(match.day);
  const eventId = `pierce-camp-${sessionId.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`;
  const { createPierceCampCalendarInvite } = await import("./cloudflare-google-api.mjs");
  const invitationResult = await createPierceCampCalendarInvite(env, {
    event_id: eventId,
    guest: { email, first_name: firstName },
    date: schedule,
    day: match.day,
    meet_url: match.meet_url,
    peer_first_names: participantNames,
    check_in_time: CHECK_IN_TIME
  });
  const prompts = ["Who are you?", "What is one recent challenge?", "What is one thing you will work on?"];
  let matchEmailSent = false;
  try {
    await sendGmail(env, {
      to: email,
      subject: "Your Pierce Camp group is matched",
      body: [
        `Hi ${firstName},`, "", "Your Pierce Camp group is matched.",
        `Group members: ${[firstName, ...participantNames].join(", ")}.`,
        `When: ${match.day}, ${CHECK_IN_TIME}, starting ${schedule}.`,
        `Google Meet: ${match.meet_url}`,
        "A weekly calendar invitation is on its way.", "",
        "Three prompts for your 15–20 minute check-in:",
        ...prompts.map((prompt, index) => `${index + 1}. ${prompt}`), "",
        `Group rules: ${RULES.join("; ")}.`, "", "Pierce"
      ].join("\n")
    });
    matchEmailSent = true;
  } catch (error) {
    console.error(JSON.stringify({ event: "pierce_camp_match_email_failed", session_id: sessionId, reason: error?.reason || "email_failed" }));
  }
  const matchedAt = new Date().toISOString();
  await updateCareerSession(env, sessionId, {
    status: "matched", matched_at: matchedAt, cohort_first_names: participantNames,
    check_in_day: match.day, check_in_date: schedule, check_in_time: CHECK_IN_TIME,
    meet_url: match.meet_url, calendar_event_id: invitationResult.event_id || eventId
  }, fetchImpl);
  const updatedBody = issueBody.replace(/^- Camp status:.*$/im, "- Camp status: matched");
  await githubRequest(env, `/repos/${repository}/issues/${event.issue.number}`, {
    method: "PATCH", body: JSON.stringify({ body: updatedBody })
  }, fetchImpl);
  const comment = `Matched message ${matchEmailSent ? "sent" : "not sent"}; calendar invite ${invitationResult.invite_sent ? "created" : "not confirmed"} for ${match.day}, ${CHECK_IN_TIME}. The invite lists only this guest, so cohort email addresses stay private.`;
  await githubRequest(env, `/repos/${repository}/issues/${event.issue.number}/comments`, {
    method: "POST", body: JSON.stringify({ body: comment })
  }, fetchImpl);
  return json({ ok: true, status: "matched", calendar_event_id: invitationResult.event_id || eventId, calendar_invite_sent: true });
}

async function githubIssueUpdate(request, env, raw, fetchImpl) {
  if (request.headers.get("x-github-event") !== "issues") return null;
  let event;
  try { event = JSON.parse(raw); } catch { return json({ ok: false }, 400); }
  if (event.action !== "closed" || !event.issue) return json({ ok: true, ignored: true });
  const actor = String(env.PIERCE_CAMP_GITHUB_ACTOR || "").trim().toLowerCase();
  if (!actor || String(event.sender?.login || "").toLowerCase() !== actor) return json({ ok: true, ignored: true });
  if (!(event.issue.labels || []).some((label) => String(label.name || "").toLowerCase() === CAMP_LABEL)) return json({ ok: true, ignored: true });
  await assertPrivateCampRepository(env, fetchImpl);
  const issueBody = String(event.issue.body || "");
  const status = clean(/^- Camp status:[ \t]*(.*)$/im.exec(issueBody)?.[1]).toLowerCase();
  if (status !== "waiting") return json({ ok: true, ignored: true });
  const match = /<!-- pierce-camp-session:(SES-[A-Z0-9-]+) -->/i.exec(issueBody);
  if (!match) return json({ ok: true, ignored: true });
  const recordedAt = new Date().toISOString();
  const saved = await updateCareerSession(env, match[1], {
    dashboard_status: "loaded",
    dashboard_loaded_at: recordedAt,
    issue_number: event.issue.number,
    issue_url: event.issue.html_url || ""
  }, fetchImpl);
  return json({ ok: saved, dashboard_status: saved ? "loaded" : "session_record_unavailable" }, saved ? 200 : 503);
}

async function nextWeekdayAtNoon(day) {
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const todayParts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date());
  const parts = Object.fromEntries(todayParts.map(({ type, value }) => [type, value]));
  const current = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const todayLocalTime = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hour12: false }).format(new Date());
  const delta = (weekdays.indexOf(day) - current.getUTCDay() + 7) % 7;
  let days = delta;
  if (delta === 0 && Number(todayLocalTime) >= 12) days = 7;
  current.setUTCDate(current.getUTCDate() + days);
  return current.toISOString().slice(0, 10);
}

function htmlError(title, message) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></main></body></html>`, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" }
  });
}

export async function handleCampRoute(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/camp/join") {
    const pageUrl = new URL(request.url);
    pageUrl.pathname = "/camp-join.html";
    const page = await env.ASSETS.fetch(new Request(pageUrl, request));
    if (page.ok) return new Response(page.body, { status: page.status, headers: {
      ...Object.fromEntries(page.headers), "cache-control": "no-store", "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    } });
    return htmlError("Pierce Camp link unavailable", "This link may have expired. Open your Pierce recap email or contact Pierce for help.");
  }
  if (request.method === "POST" && url.pathname === "/camp/join/lookup") {
    try {
      const body = await readJson(request);
      const found = await readOffer(env, clean(body.token, 64));
      if (!found || Date.parse(found.offer.expires_at) <= Date.now()) return json({ ok: false, reason: "offer_expired" }, 404);
      const { offer } = found;
      return json({ ok: true, first_name: offer.guest.first_name, email: offer.guest.email,
        location: offer.guest.location, stage_of_career: offer.guest.stage_of_career,
        industry: offer.guest.industry, vetted_resource: offer.guest.vetted_resource,
        goal: offer.guest.goal, status: offer.status, time: CHECK_IN_TIME, rules: RULES });
    } catch (error) {
      return json({ ok: false, reason: error instanceof RangeError ? "request_too_large" : "invalid_request" }, 400);
    }
  }
  if (request.method === "POST" && url.pathname === "/camp/join/confirm") {
    try { return await confirmJoin(request, env, fetchImpl); }
    catch (error) { return json({ ok: false, reason: error?.message || "camp_join_unavailable" }, 503); }
  }
  if (request.method === "POST" && url.pathname === "/camp/join/opt-out") {
    try { return await optOut(request, env, fetchImpl); }
    catch (error) { return json({ ok: false, reason: error?.message || "camp_opt_out_unavailable" }, 503); }
  }
  if (request.method === "POST" && url.pathname === "/webhooks/github/pierce-camp") {
    try {
      const raw = await request.clone().text();
      if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return json({ ok: false }, 413);
      if (!await validSignature(env.PIERCE_CAMP_GITHUB_WEBHOOK_SECRET, raw, request.headers.get("x-hub-signature-256") || "")) {
        return json({ ok: false }, 401);
      }
      if (request.headers.get("x-github-event") === "issues") return await githubIssueUpdate(request, env, raw, fetchImpl);
      return await githubComment(request, env, fetchImpl);
    }
    catch (error) { return json({ ok: false, reason: error?.message || "github_comment_failed" }, 503); }
  }
  return null;
}
