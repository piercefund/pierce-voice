import { isCaliforniaStartupRequest, lookupRecommendedEvent } from "./pierce-recommended-events.mjs";
import { formatCareerRecap } from "./pierce-career-recap-email.mjs";
import { getOnetOccupationOverview, searchOnetOccupations } from "./cloudflare-onet.mjs";
import { sendGmail } from "./cloudflare-google-api.mjs";
import { createGuestTakeaway, emailGuestTakeaway } from "./cloudflare-guest-takeaway.mjs";
import { PIERCE_APPROVED_RESOURCES, publicResource } from "./pierce-approved-resources.mjs";
import {
  recommendationFromEvent,
  recommendationFromResource,
  verifyRecommendation
} from "./pierce-recommendation-verification.mjs";

const ONET_ROUTE = "/tools/lookup-onet-career";
const RESOURCE_ROUTE = "/tools/lookup-resource-directory";
const TEST_RECAP_ROUTE = "/tools/send-test-recap";
const GUEST_RECAP_ROUTE = "/tools/prepare-guest-recap";
const VOICE_RECAP_ROUTE = "/tools/send-voice-recap";
const WEB_RECAP_KIND = "elevenlabs_web_recap";
export const TEST_RECAP_RECIPIENT = "voice@pierce.fund";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_RESULTS = 5;

function response(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

async function constantTimeEqual(left, right) {
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right))
  ]);
  const a = new Uint8Array(leftHash);
  const b = new Uint8Array(rightHash);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function authenticated(request, env) {
  const secret = env.ELEVENLABS_TOOL_BEARER_TOKEN || env.ELEVENLABS_LLM_BEARER_TOKEN;
  if (typeof secret !== "string" || secret.length < 32) return false;
  const authorization = request.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : authorization;
  return constantTimeEqual(token, secret);
}

async function readJson(request) {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new RangeError("request_too_large");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    throw new RangeError("request_too_large");
  }
  const body = JSON.parse(text || "{}");
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new TypeError("invalid_body");
  return body;
}

function boundedText(value, maxLength, required = false) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if ((required && text.length < 2) || text.length > maxLength) throw new TypeError("invalid_input");
  return text;
}

function recapText(value, maxLength) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

function boundedLimit(value, fallback = 3) {
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > MAX_RESULTS) {
    throw new TypeError("invalid_limit");
  }
  return number;
}

function words(value) {
  return new Set(String(value || "").toLowerCase().match(/[a-z0-9]+/g) || []);
}

function overlapScore(queryWords, value) {
  const candidateWords = words(value);
  let score = 0;
  for (const word of queryWords) if (candidateWords.has(word)) score += 1;
  return score;
}

function normalizedPhrase(value) {
  return [...value.toLowerCase().matchAll(/[a-z0-9]+/g)].map(([word]) => word).join(" ");
}

function matchLocalProgram(resource, query, location) {
  const region = normalizedPhrase(location);
  const californiaSuffix = /(?:^| )(?:ca|california)(?: (?:us|usa|united states))?$/;
  const city = region.replace(californiaSuffix, "");
  if (!resource.serviceArea.includes(city) && !(resource.statewideCalifornia && californiaSuffix.test(region))) {
    return null;
  }
  const phrase = ` ${normalizedPhrase(query)} `;
  if (resource === PIERCE_APPROVED_RESOURCES.climb_hire_san_diego) {
    if (/\bapprenticeship\b/.test(phrase) && /\b(?:it|technology|tech|climb hire)\b/.test(phrase)) {
      return resource.programs.find(p => p.name === "IT Apprenticeship");
    }
    if (phrase.includes(" job search accelerator ")) return resource.programs.find(p => p.name === "Job Search Accelerator");
  }
  return resource.programs.find(({ keywords }) =>
    keywords.some((word) => phrase.includes(` ${word} `))
  );
}

async function lookupOnet(body, env, fetchImpl) {
  if (!env.ONET_API_KEY) return response({ ok: false, error: "O*NET lookup is unavailable." }, 503);
  const query = boundedText(body.query, 100, true);
  const limit = boundedLimit(body.limit);
  const matches = await searchOnetOccupations(query, env.ONET_API_KEY, fetchImpl, limit);
  const results = await Promise.all(matches.map(async (match) => {
    try {
      return await getOnetOccupationOverview(match.code, env.ONET_API_KEY, fetchImpl);
    } catch {
      return match;
    }
  }));
  return response({
    ok: true,
    source: "O*NET Web Services by the U.S. Department of Labor, Employment and Training Administration",
    query,
    results
  });
}

function lookupResources(body) {
  const query = boundedText(body.query, 200, true);
  const searchQuery = query.replace(/\bnetwork\+/gi, "network plus").replace(/\bg[.\s-]+i[.\s-]+s\b/gi, "GIS");
  const location = boundedText(body.location, 100);
  const limit = boundedLimit(body.limit);
  const queryWords = words(searchQuery);
  const affiliations = Array.isArray(body.affiliations) ? body.affiliations : [];
  const sdsuContext = /\b(?:sdsu|san diego state)\b/i.test(searchQuery) ||
    affiliations.some(value => /^sdsu (?:student|alumni)$/i.test(String(value).trim()));
  const youthProgram = PIERCE_APPROVED_RESOURCES.sdsu_genai;
  const studentIntent = (body.in_school === true || /\b(?:high school|in school|community college|college student|11th grade|eleventh grade)\b/.test(normalizedPhrase(searchQuery))) &&
    /\b(?:ai|artificial intelligence|tech|technology|computers?|work experience|internships?|career exploration|job training|mentoring)\b/.test(normalizedPhrase(searchQuery));
  const youthMatch = matchLocalProgram(youthProgram, studentIntent ? "genai" : searchQuery, location) &&
    (studentIntent || /\b(?:gen ?ai|youth|career|careers|paid work|internships?|jobs?|work readiness|employment|ai literacy|micro internships?)\b/.test(normalizedPhrase(searchQuery)));
  const outOfSchool = body.in_school === false ||
    /\b(?:out of school|not (?:currently )?(?:in school|attending school|enrolled)|no longer in school|dropped out|high school graduate)\b/.test(normalizedPhrase(searchQuery));
  const inSchool = !outOfSchool && (body.in_school === true ||
    /\b(?:in school|attending school|currently enrolled|high school student|college student|university student)\b/.test(normalizedPhrase(searchQuery)));
  const ranked = Object.entries(PIERCE_APPROVED_RESOURCES).flatMap(([key, resource]) => {
    if (key === "startup_san_diego") {
      return isCaliforniaStartupRequest(searchQuery, location)
        ? [{ resource: { ...publicResource(key), fit: "local" }, score: 110 }]
        : [];
    }
    if (key === "sbcs_excel" && ((inSchool && body.age > 21) || (outOfSchool && body.age && body.age < 16))) return [];
    if ((key === "irc_connect2work" || key === "climb_pride_works") && inSchool) return [];
    if (key === "sdsu_genai" && (!youthMatch || outOfSchool)) return [];
    if (key === "sdsu_careers" && (!sdsuContext || youthMatch || /\bgen ?ai\b/i.test(searchQuery))) return [];
    if (resource.serviceArea) {
      const program = key === "sdsu_genai" ? youthProgram.programs[0] : matchLocalProgram(resource, searchQuery, location);
      if (!program) return [];
      const { name, url, note } = program;
      const specific = program.keywords.some((keyword) =>
        keyword.includes(" ") && ` ${normalizedPhrase(searchQuery)} `.includes(` ${keyword} `)
      );
      return [{ resource: { ...publicResource(key), program: { name, url, note }, fit: resource.statewideCalifornia ? "online" : "local" }, score: ["sbcs_excel", "irc_connect2work", "climb_pride_works", "sdsu_genai"].includes(key) ? 120 : specific ? 110 : 100 }];
    }
    const searchable = [resource.name, resource.description, ...resource.categories].join(" ");
    const fit = resource.locations.length === 1 && resource.locations.includes("online") ? "online" : "national";
    return [{ resource: { ...publicResource(key), fit }, score: overlapScore(queryWords, searchable) }];
  }).sort((left, right) => right.score - left.score || left.resource.name.localeCompare(right.resource.name));
  // Task 11 gate: verify every ranked recommendation for location, dates,
  // eligibility, and approved URLs before it reaches the model or caller.
  // Anything that fails a check is dropped here, never returned.
  const guest = { location, age: body.age, affiliations };
  const selected = [];
  for (const { resource } of ranked) {
    if (selected.length >= limit) break;
    const recommendation = recommendationFromResource(resource.key, resource.program?.name);
    if (recommendation && verifyRecommendation(recommendation, guest).ok) {
      selected.push(resource);
    }
  }
  const event = lookupRecommendedEvent(query, location);
  const recommendedEvent = event &&
    verifyRecommendation(recommendationFromEvent(event), guest).ok ? event : null;
  return response({
    ok: true,
    query,
    location,
    results: selected,
    recommended_event: recommendedEvent,
    instruction: "Treat online options as online and explain any residency rules. Prioritize a returned local program that fits the stated need. Share the program note and preserve the exact provider name in recaps. Confirm current intake and eligibility with the provider. If location is missing, ask for city and state in one question only when it would improve the recommendation. Continue with national options if the guest declines."
  });
}

export async function handleElevenLabsToolRoute(request, env, fetchImpl = fetch) {
  const pathname = new URL(request.url).pathname;
  if (pathname === "/quiet-mode/drafting-recap") {
    if (request.method !== "POST") return response({ ok: false }, 405);
    try {
      const body = await readJson(request);
      const goal = boundedText(body.goal, 1500, true);
      const normalizedGoal = normalizedPhrase(goal);
      if (!/\barchitectural drafting\b/.test(normalizedGoal) || !/\bsan diego\b/.test(normalizedGoal)) {
        return response({ ok: false }, 400);
      }
      const resource = PIERCE_APPROVED_RESOURCES.palomar_architectural_drafting;
      const [program] = resource.programs;
      const nextStep = "Review the course sequence and contact Palomar College admissions to confirm the next start date, class formats, and enrollment requirements.";
      if (body.email_consent !== true) {
        return response({ ok: true, name: program.name, provider: resource.name, url: program.url, next_step: nextStep });
      }
      const strength = recapText(body.strength, 240);
      const fields = [
        ["Career goal", recapText(goal, 240)],
        ["Career stage and strength", /^skip[.!]?$/i.test(strength) ? "" : strength],
        ["Guidance", `Explore ${resource.name}’s ${program.name}.`],
        ["Next step", nextStep]
      ].filter(([, value]) => value);
      const delivery = await createGuestTakeaway(env, {
        kind: WEB_RECAP_KIND,
        subject: "Your Pierce career session recap",
        ...formatCareerRecap(fields, { recommendedResources: [`${resource.name} — ${program.name}`] })
      });
      return delivery.email_available ? response({ ok: true, delivery_id: delivery.delivery_id }) : response({ ok: false }, 503);
    } catch (error) {
      return response({ ok: false }, error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError ? 400 : 502);
    }
  }
  if (![ONET_ROUTE, RESOURCE_ROUTE, TEST_RECAP_ROUTE, GUEST_RECAP_ROUTE, VOICE_RECAP_ROUTE].includes(pathname)) return null;
  if (request.method !== "POST") return response({ ok: false, error: "Method not allowed." }, 405);
  if (!(await authenticated(request, env))) return response({ ok: false, error: "Unauthorized." }, 401);

  try {
    const body = await readJson(request);
    if (pathname === VOICE_RECAP_ROUTE) {
      if (body.email_confirmed !== true || body.email_consent !== true) {
        return response({ ok: false, error: "Email consent and address confirmation are required." }, 400);
      }
      if (env.PIERCE_ENV === "staging" && body.email?.trim().toLowerCase() !== TEST_RECAP_RECIPIENT) {
        return response({ ok: false, error: "Staging test inbox required." }, 403);
      }
      return await emailGuestTakeaway({
        delivery_id: body.delivery_id,
        guest_email: body.email,
        email_consent: true
      }, env, { requiredKind: WEB_RECAP_KIND, requireVoiceConfirmation: true });
    }
    if (pathname === GUEST_RECAP_ROUTE) {
      if (body.email_consent !== true) {
        return response({ ok: false, error: "Email consent is required." }, 400);
      }
      const [withPlan, ...draftParts] = String(body.guidance || "").split(/(?:^|\n)\s*Email draft:[ \t]*/i);
      const [guidance, plan] = withPlan.split(/\n[ \t]*Seven-day plan:[ \t]*/i, 2);
      const eventLine = /^[ \t]*Recommended event:[ \t]*([a-z0-9-]+)[ \t]*\r?$/im.exec(guidance);
      const recapGuidance = eventLine ? guidance.replace(eventLine[0], "").trimStart() : guidance.trimStart();
      const resourceHeader = /^(?:[ \t]*Recommended resource:[ \t]*[^\r\n]+(?:\r?\n|$))+/i.exec(recapGuidance)?.[0] || "";
      const recommendedResources = resourceHeader.trim().split(/\r?\n/)
        .map((line) => line.replace(/^\s*Recommended resource:[ \t]*/i, "").trim()).filter(Boolean).slice(0, 3);
      const draft = draftParts.join("\nEmail draft: ").trim();
      if (draft.length > 900) throw new TypeError("invalid_input");
      const fields = [
        ["Career goal", recapText(body.career_goal, 240)],
        ["Strength", recapText(body.strength, 240)],
        ["Guidance", recapText(recapGuidance.slice(resourceHeader.length), 450)],
        ["Next step", recapText(body.next_step, 280)],
        ["Email draft", draft],
        ["Seven-day plan", recapText(plan, 700)]
      ];
      if (!fields[5][1] && /\b(?:this week|next week|(?:seven|7)[ -]days?)\b/i.test(fields[3][1]) &&
          (fields[3][1].match(/\b(?:one|an?|\d+) hours?\b/gi) || []).length >= 2) {
        fields[3][0] = "Seven-day plan";
      }
      const goal = normalizedPhrase(fields[0][1]);
      const recommendationText = normalizedPhrase([...recommendedResources, fields[2][1], fields[3][1]].join(" "));
      if (/\bsan diego\b/.test(goal) && /\barchitectural drafting\b/.test(goal) &&
          /\bsan diego mesa college\b/.test(recommendationText)) {
        const college = PIERCE_APPROVED_RESOURCES.palomar_architectural_drafting;
        const [program] = college.programs;
        recommendedResources.splice(0, recommendedResources.length, `${college.name} — ${program.name}`);
        fields[2][1] = `Review ${college.name}’s ${program.name} and its course sequence.`;
        fields[3][1] = "Contact Palomar College admissions to confirm the next start date and enrollment requirements.";
      }
      if (!recommendedResources.length && !fields.some(([, value]) => value)) {
        return response({ ok: false, error: "Include at least one concrete detail from the session and retry once." }, 400);
      }
      const formatted = formatCareerRecap(fields.filter(([, value]) => value), {
        recommendedResources, recommendedEventId: eventLine?.[1].toLowerCase()
      });
      const recap = await createGuestTakeaway(env, {
        kind: WEB_RECAP_KIND,
        subject: "Your Pierce career session recap",
        body: formatted.body,
        html: formatted.html,
        summaryFields: {
          goal: fields[0][1], strengths: fields[1][1], next_step: fields[3][1],
          recommended_resource: formatted.recommendedResource
        }
      });
      if (!recap.email_available) return response({ ok: false, error: "Recap delivery is unavailable." }, 503);
      const link = new URL("/recap-email.html", request.url);
      link.hash = recap.delivery_id;
      const preview = fields.filter(([label, value]) => value && ["Career goal", "Guidance", "Next step", "Seven-day plan"].includes(label))
        .map(([label, value]) => `${label}: ${value}`).join("\n");
      return response({ ok: true, delivery_id: recap.delivery_id, delivery_url: link.href, recap_preview: preview });
    }
    if (pathname === TEST_RECAP_ROUTE) {
      if (env.PIERCE_TEST_RECAP_ENABLED !== "true") {
        return response({ ok: false, error: "Test delivery is unavailable." }, 503);
      }
      if (
        body.email_consent !== true || body.email_confirmed !== true ||
        typeof body.email !== "string" || body.email.trim().toLowerCase() !== TEST_RECAP_RECIPIENT
      ) {
        return response({ ok: false, error: "The test address or confirmation is invalid." }, 400);
      }
      await sendGmail(env, {
        to: TEST_RECAP_RECIPIENT,
        subject: "Pierce Voice — test recap",
        body: "This is a fictional Pierce Voice recap.\n\nGoal: Explore a career in architecture.\nNext step: Compare architecture programs and write down one question to ask an admissions adviser."
      });
      return response({ ok: true, sent: true });
    }
    if (pathname === ONET_ROUTE) return await lookupOnet(body, env, fetchImpl);
    return lookupResources(body);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError) {
      return response({ ok: false, error: "Invalid tool request." }, 400);
    }
    return response({ ok: false, error: "The tool is temporarily unavailable." }, 502);
  }
}

export const ELEVENLABS_TOOL_ROUTES = Object.freeze({
  lookup_onet_career: ONET_ROUTE,
  lookup_resource_directory: RESOURCE_ROUTE,
  send_test_recap: TEST_RECAP_ROUTE,
  prepare_guest_recap: GUEST_RECAP_ROUTE,
  send_voice_recap: VOICE_RECAP_ROUTE
});
