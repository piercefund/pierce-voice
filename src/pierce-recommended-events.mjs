import { PIERCE_APPROVED_RESOURCES, SAN_DIEGO } from "./pierce-approved-resources.mjs";

const northCoastSupport = PIERCE_APPROVED_RESOURCES.north_coast_unemployment_support;

export function isCaliforniaStartupRequest(query, location) {
  const region = location.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const isCalifornia = /(?:^| )(?:ca|california)(?: (?:us|usa|united states))?$/.test(region) ||
    SAN_DIEGO.includes(region) || region === "imperial beach";
  const topic = query.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  return isCalifornia && /\b(?:entrepreneur\w*|startups?|founders?|early stage capital|raising capital|my company|their company|our company|my business|their business|our business|(?:start|launch|grow|build)\w* (?:a |an )?(?:business|company))\b/.test(topic);
}

const events = [
  {
    id: "startupsd-first-mondays-2026-12-07",
    name: "StartupSD 1st Mondays at Cooley: Raising Early-Stage Capital in San Diego",
    organizer: "Startup San Diego",
    format: "In person",
    startsAt: "2026-12-08T01:30:00Z",
    when: "December 7, 2026, 5:30 PM Pacific",
    location: "Cooley LLP, 10265 Science Center Drive, San Diego, CA",
    url: "https://www.eventbrite.com/e/startupsd-1st-mondays-cooley-raising-early-stage-capital-in-san-diego-tickets-1979929440254?aff=ebdssbcitybrowse",
    description: "Neal Bloom opens the program with the State of Investing in San Diego, followed by early-stage fundraising discussion and founder networking."
  },
  {
    id: "north-coast-unemployment-support",
    name: northCoastSupport.name,
    organizer: "North Coast Church",
    format: "Online",
    when: "By appointment",
    location: "Zoom",
    url: northCoastSupport.url,
    description: `${northCoastSupport.description} ${northCoastSupport.eligibility} Call ${northCoastSupport.phone}.`,
    topics: ["unemployment", "unemployed", "job loss", "laid off", "career support", "job search support", "career transition support", "help with my career"]
  },
  {
    id: "score-small-business-essentials-2026-12",
    name: "SCORE Small Business Essentials Series",
    organizer: "SCORE Washington DC",
    format: "Online",
    startsAt: "2026-12-10T17:00:00Z",
    registrationClosesAt: "2026-12-07T22:00:00Z",
    when: "Starts December 10, 2026, 9:00–10:30 AM Pacific",
    location: "Online webinars",
    url: "https://www.score.org/dc/washington-dc/business-education/small-business-essentials-series-certificate-program-december/",
    description: "One $35 registration covers five webinars on business planning, entity setup, marketing, and finances. Register by December 7 at 2:00 PM Pacific.",
    topics: ["entrepreneurial help", "entrepreneurship", "entrepreneur", "starting a business", "start a business", "starting my own business", "start my own business", "starting a company", "start a company", "starting my own company", "start my own company", "launch a business", "business startup", "small business launch"]
  },
  {
    id: "sdwp-career-interests-2026-12-03",
    name: "Connecting Interests with Careers Workshop",
    organizer: "San Diego Workforce Partnership",
    format: "Online",
    startsAt: "2026-12-03T21:30:00Z",
    when: "December 3, 2026, 1:30–3:30 PM Pacific",
    location: "Zoom",
    url: "https://www.workforce.org/venue/zoom-virtual-447/",
    description: "Explore how your interests and skills connect to possible careers.",
    topics: ["career exploration", "career change", "career options", "career interests", "career planning"]
  },
  {
    id: "sandag-bikeway-2026-12-05",
    name: "Border to Bayshore Bikeway Group Bike Ride",
    organizer: "SANDAG",
    format: "In person",
    startsAt: "2026-12-05T17:00:00Z",
    registrationClosesAt: "2026-12-04T20:00:00Z",
    when: "December 5, 2026, 9:00 AM Pacific",
    location: "Bikeway Village, Imperial Beach, CA",
    url: "https://sandag.org/events-calendar/group-bike-ride-2026-12-05",
    description: "See a regional bikeway project firsthand on a guided ride. The organizer requires a bike, helmet, and advance registration.",
    topics: ["urban planning", "transportation planning", "active transportation", "bikeway", "regional planning"]
  }
];

export function getRecommendedEvent(id) {
  return events.find((entry) => entry.id === id) || null;
}

export function listRecommendedEvents() {
  return events.map((event) => ({ ...event }));
}

export function listRecommendedEventUrls() {
  return events.map((event) => event.url);
}

export function findRecommendedEvent(id, now = Date.now()) {
  const event = events.find((entry) => entry.id === id);
  if (!event) return null;
  const cutoff = event.registrationClosesAt || event.startsAt;
  if (event.id === "startupsd-first-mondays-2026-12-07" && now < Date.parse("2026-12-05T08:00:00Z")) {
    return { ...event, description: `${event.description} Applications to exhibit at the Startup Expo are due Friday, December 4.` };
  }
  return !cutoff || Date.parse(cutoff) > now ? event : null;
}

export function lookupRecommendedEvent(query, location, now = Date.now()) {
  const city = location.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/ (?:ca|california)$/, "");
  const isSanDiego = SAN_DIEGO.includes(city) || city === "imperial beach";
  const topic = ` ${query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const onlineOnly = /\b(?:online|virtual|remote)\b/.test(topic);
  const inPersonOnly = /\bin person\b/.test(topic) && !onlineOnly;
  const event = events.find((entry) => {
    if (!findRecommendedEvent(entry.id, now)) return false;
    if (entry.id === "startupsd-first-mondays-2026-12-07") {
      return !onlineOnly && isCaliforniaStartupRequest(query, location);
    }
    const fitsFormat = entry.format === "Online" ? !inPersonOnly : isSanDiego && !onlineOnly;
    return fitsFormat && entry.topics.some((keyword) => topic.includes(` ${keyword} `));
  });
  if (!event) return null;
  const { topics, ...details } = findRecommendedEvent(event.id, now);
  return details;
}
