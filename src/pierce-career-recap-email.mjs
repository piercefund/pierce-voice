import { PIERCE_APPROVED_RESOURCES } from "./pierce-approved-resources.mjs";
import { findRecommendedEvent } from "./pierce-recommended-events.mjs";
import { verifyUrl } from "./pierce-recommendation-verification.mjs";

const PIERCE_URL = "https://voice.pierce.fund";
const MISSION = "Pierce helps people explore career options, recognize their strengths, and take a practical next step with resources they can use.";
const NO_VERIFIED_RESOURCE = "This recap has no verified resource link. See your next step above.";
const pacificSessionTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short"
});

function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function matchRecommendation(value) {
  const recommendation = value.toLowerCase();
  const words = (value) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const normalized = words(recommendation);
  const programMatches = ({ name, url }) =>
    normalized.includes(words(name)) || (url !== "https://climbhire.co/" && recommendation.includes(url.toLowerCase()));
  const resources = Object.values(PIERCE_APPROVED_RESOURCES);
  const genAI = (normalized.includes(" genai ") || normalized.includes(" gen ai ")) && normalized.includes(" sdsu ");
  const youth = genAI ? PIERCE_APPROVED_RESOURCES.sdsu_genai :
    ["sbcs_excel", "irc_connect2work", "climb_pride_works"].map(key => PIERCE_APPROVED_RESOURCES[key])
      .find(entry => entry.programs.some(programMatches));
  const resource = youth ?? resources.find(({ name, aliases = [], url }) =>
    [name, ...aliases].some((label) => normalized.includes(words(label))) || recommendation.includes(url.toLowerCase())
  ) ?? resources.find(({ programs }) => programs?.some(entry => entry.name !== "GenAI" && programMatches(entry)));
  if (!resource) return null;
  const program = youth?.programs[0] ?? resource.programs?.find(programMatches);
  // Keep the directory's detailed intake criteria out of shareable youth recaps.
  const privateNotes = new Map([
    [PIERCE_APPROVED_RESOURCES.irc_connect2work, "For ages 16–24 who are out of school in East County or City Heights. Review the eligibility criteria privately and ask about workplace English and digital skills."],
    [PIERCE_APPROVED_RESOURCES.climb_pride_works, "For ages 16–24 who are out of school. Check the program page privately for additional requirements and ask about virtual coaching and current openings."],
    [PIERCE_APPROVED_RESOURCES.sbcs_excel, "South Bay students ages 14–21 and out-of-school youth ages 16–24 have different requirements. Check the eligibility list for your track and ask about coaching and work experience."]
  ]);
  const website = resource === PIERCE_APPROVED_RESOURCES.climb_hire_san_diego && program ? program.url : resource.url;
  const contact = [
    ["Website", website, website],
    ...(program && program.url !== website ? [["Program", program.name, program.url]] : []),
    ...(resource.email ? [["Email", resource.email, `mailto:${resource.email}`]] : []),
    ...(resource.phone ? [["Phone", resource.phone, `tel:${resource.phone.split(/\s+ext\.?\s*/i).map((part) => part.replace(/[^+\d]/g, "")).join(";ext=")}`]] : []),
    ...(resource.contactUrl ? [["Contact information", resource.contactUrl, resource.contactUrl]] : [])
  ];
  return { resource, program, contact, note: privateNotes.get(resource) || program?.note || resource.eligibility };
}

export function formatCareerRecap(fields, { preparedAt = new Date(), recommendedResources = [], recommendedEventId } = {}) {
  const recapTime = pacificSessionTime.format(preparedAt);
  const event = findRecommendedEvent(recommendedEventId, preparedAt.getTime());
  // Task 11 gate: only include an event whose URL is approved and well
  // formed. An expired, unknown, or unverified event is left out of the
  // recap entirely.
  const verifiedEvent = event && verifyUrl(event.url).status === "pass" ? event : null;
  const eventDetails = verifiedEvent ? [verifiedEvent.name, verifiedEvent.organizer, verifiedEvent.format, verifiedEvent.when, verifiedEvent.location, verifiedEvent.description] : [];
  // A recap procedure may return plain prose instead of resource headers.
  // Resolve names against the directory only. Never turn a guest URL into a link.
  const guidance = fields.filter(([label]) => ["Guidance", "Next step", "Seven-day plan"].includes(label))
    .map(([, value]) => value).join(" ");
  const goal = fields.find(([label]) => label === "Career goal")?.[1] || "";
  const training = /\b(?:training|certificates?|courses?|certification|study)\b/i.test(guidance);
  const finder = /\bCareerOneStop\b/i.test(guidance) && training;
  const declinedClimb = /\b(?:skip|avoid|exclude|omit|declined?|don['’]t|do not|not interested in)\b[^.!?]{0,40}Climb Hire|Climb Hire[^.!?]{0,35}\b(?:declined|ineligible|not a fit|ruled out)\b/i.test(guidance);
  const support = !/\bpride ?works\b/i.test(guidance) && /\bClimb Hire\b/i.test(guidance) &&
    !declinedClimb &&
    /\b(?:IT support|help desk|cyber ?security)\b/i.test(goal + " " + guidance) &&
    !/\b(?:apprenticeship|job search accelerator|network support|network administration|ai fluency|paid search marketing|mapping your power|clinical medical assistant)\b/i.test([guidance, ...recommendedResources].join(" "));
  const candidates = [
    ...(finder ? ["CareerOneStop Local Training Finder"] : []),
    ...(support ? ["Climb Hire San Diego — IT Support training"] : []),
    ...recommendedResources,
    ...(!recommendedResources.length && !finder && !support ? [guidance] : [])
  ];
  const recommendations = [];
  for (const candidate of candidates) {
    const match = matchRecommendation(candidate);
    if (declinedClimb && match?.resource === PIERCE_APPROVED_RESOURCES.climb_hire_san_diego) continue;
    if (finder && match?.resource.name === "CareerOneStop") continue;
    if (!match || recommendations.some(item => item.resource === match.resource)) continue;
    const urls = [match.resource.url, match.resource.contactUrl, match.program?.url].filter(Boolean);
    if (urls.length && urls.every(url => verifyUrl(url).status === "pass")) recommendations.push(match);
    if (recommendations.length === 3) break;
  }
  const heading = recommendations.length > 1 ? "Recommended resources" : "Recommended resource";
  const body = [
    "Your Pierce career session recap",
    `Session recap prepared: ${recapTime}`,
    ...fields.map(([label, value]) => `${label}: ${value}`),
    [heading, ...(recommendations.length
      ? recommendations.flatMap(({ resource, note, contact }) => [resource.name, resource.description, note,
        ...contact.map(([label, value, href]) => `${label}: ${label === "Program" ? `${value} (${href})` : value}`)])
      : [NO_VERIFIED_RESOURCE])].filter(Boolean).join("\n"),
    ...(verifiedEvent ? [["Recommended Event", ...eventDetails, verifiedEvent.url].join("\n")] : []),
    MISSION,
    `Start another career session: ${PIERCE_URL}`
  ].join("\n\n");
  const sections = fields.map(([label, value]) =>
    `<h2 style="font-size:18px;margin:20px 0 6px">${escapeHtml(label)}</h2><p style="margin:0;white-space:pre-wrap">${escapeHtml(value)}</p>`
  ).join("");
  const resourceCard = `<div style="background:#e8f6fa;padding:20px;margin-top:24px;border:1px solid #d8e4e7;border-radius:16px">
    <h2 style="font-size:18px;margin:0 0 8px">${heading}</h2>
    ${recommendations.length ? recommendations.map(({ resource, note, contact }) => `<p style="margin:12px 0 0"><strong>${escapeHtml(resource.name)}</strong><br>${escapeHtml(resource.description)}</p>
    ${note ? `<p>${escapeHtml(note)}</p>` : ""}
    <p style="margin-bottom:0">${contact.map(([label, value, href]) =>
      `<a style="color:#275465" href="${escapeHtml(href)}">${escapeHtml(label === "Website" ? "Visit the website" : label === "Contact information" ? label : value)}</a>`
    ).join("<br>")}</p>`).join("") : `<p style="margin:0">${NO_VERIFIED_RESOURCE}</p>`}
  </div>`;
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#e8f6fa;color:#121827;font:16px/1.55 Arial,sans-serif">
    <div style="max-width:580px;margin:20px auto;padding:24px;background:white;border:1px solid #d8e4e7;border-radius:24px">
      <div style="padding:18px;background:#e8f6fa;border-radius:16px">
      <img src="${PIERCE_URL}/pierce-email-logo.png" alt="Pierce" width="132" style="display:block;width:132px;height:auto;color:#121827;font-size:24px;font-weight:bold">
      <h1 style="font-size:25px;line-height:1.2;margin:12px 0 4px;color:#121827">Your career session recap</h1>
      <p style="margin:0;color:#275465">Session recap prepared <time datetime="${preparedAt.toISOString()}">${escapeHtml(recapTime)}</time></p></div>
      ${sections}
      ${resourceCard}
      ${verifiedEvent ? `<div style="background:#e8f6fa;padding:20px;margin-top:24px;border:1px solid #d8e4e7;border-radius:16px">
        <h2 style="font-size:18px;margin:0 0 8px">Recommended Event</h2>
        <p style="margin:0"><strong>${escapeHtml(verifiedEvent.name)}</strong><br>${eventDetails.slice(1).map(escapeHtml).join("<br>")}</p>
        <p style="margin-bottom:0"><a style="color:#275465" href="${escapeHtml(verifiedEvent.url)}">Check event details and registration</a></p>
      </div>` : ""}
      <div style="border-top:1px solid #d8e4e7;margin-top:24px;padding-top:18px">
        <p style="margin-top:0">${MISSION}</p>
        <a style="display:inline-block;background:#121827;color:white;padding:10px 16px;border-radius:12px;text-decoration:none" href="${PIERCE_URL}">Start another career session</a>
      </div>
    </div>
  </body></html>`;
  return { body, html, recommendedResource: recommendations[0]?.resource.name ?? null };
}
