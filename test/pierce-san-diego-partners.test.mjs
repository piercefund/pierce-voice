import assert from "node:assert/strict";
import test from "node:test";
import { handleElevenLabsToolRoute } from "../src/cloudflare-elevenlabs-tools.mjs";
import { formatCareerRecap } from "../src/pierce-career-recap-email.mjs";

async function directory(query, age, location = "San Diego, CA", affiliations) {
  const token = "local-partner-test-only-".repeat(2);
  const req = new Request("https://example.test/tools/lookup-resource-directory", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({query, age, location, affiliations})
  });
  const res = await handleElevenLabsToolRoute(req, {ELEVENLABS_TOOL_BEARER_TOKEN:token});
  assert.equal(res.status, 200);
  return (await res.json()).results;
}

const cases = [
  ["IT support", 32, "climb_hire_san_diego", "IT Support training", "https://climbhire.co/job-training-programs-san-diego/"],
  ["first job career coaching", 19, "sbcs", "Work Readiness Program", "https://sbcssandiego.org/career-technical-education-programs/"],
  ["San Diego State student internship", 21, "sdsu_careers", "SDSU Career Services", "https://career.sdsu.edu/"],
  ["SDSU alumni career advising", 30, "sdsu_careers", "SDSU Career Services", "https://career.sdsu.edu/"],
  ["newcomer employment support", undefined, "irc_san_diego", "Find Work in San Diego", "https://welcome.rescue.org/us/en/san-diego-ca/services"]
];
for (const [query, age, key, program, url] of cases) {
  test("San Diego referral and recap for " + query, async () => {
    const results = await directory(query, age);
    const partner = results.slice(0, 2).find(r => r.key === key);
    assert.ok(partner, key + " missing from the first two options");
    assert.equal(partner.program.name, program);
    assert.equal(partner.program.url, url);
    const recap = formatCareerRecap([["Career goal",query],["Guidance","Confirm current availability."]], {
      recommendedResources: [partner.name + " — " + partner.program.name]
    });
    assert.equal(recap.recommendedResource, partner.name);
    assert.ok(recap.body.includes(url));
    assert.ok(recap.html.includes('href="' + url + '"'));
    for (const location of ["Denver, CO", ""]) {
      assert.ok(!(await directory(query, age, location)).some(r => r.key === key));
    }
  });
}
test("avoid age mismatches and assumptions about affiliation or newcomer needs", async () => {
  for (const [query, age, key] of [
    ["IT support", 22, "climb_hire_san_diego"], ["first job", 25, "sbcs"],
    ["marketing internship", 21, "sdsu_careers"], ["warehouse job", 30, "irc_san_diego"]
  ]) assert.ok(!(await directory(query, age)).some(r => r.key === key));
});

test("SDSU career referrals require relevant campus context", async () => {
  for (const [query, affiliations, expected] of [
    ["community college student internship", undefined, false],
    ["UCLA alumni", ["ucla alumni"], false],
    ["SDSU internship", ["ucla alumni"], false],
    ["student internship", ["sdsu student"], true],
    ["alumni", ["sdsu alumni"], true]
  ]) {
    const results = await directory(query, 25, "San Diego, CA", affiliations);
    assert.equal(results.some(r => r.key === "sdsu_careers"), expected, query);
  }
});

test("SDSU GenAI community youth can attend other schools and receive the application link", async () => {
  for (const [query, age, city, affiliation] of [
    ["high school student career exploration", 14, "San Diego", "high school student"],
    ["community college student paid work experience", 21, "San Marcos", "palomar student"],
    ["SDSU GenAI", 17, "Chula Vista", "high school student"]
  ]) {
    const results = await directory(query, age, city + ", CA", [affiliation]);
    const match = results.find(r => r.key === "sdsu_genai");
    assert.ok(match, query);
    assert.ok(!results.some(r => r.key === "sdsu_careers"));
    assert.match(match.eligibility, /low income and at least one qualifying barrier/);
    const recap = formatCareerRecap([["Guidance","Explore SDSU GenAI."]], {recommendedResources:[match.name]});
    assert.match(recap.html, /href="https:\/\/workforce.org\/our-programs\/genai\/"/);
    assert.ok(!recap.body.includes("career.sdsu.edu"));
  }
});

test("SDSU community program excludes out-of-school, age and region mismatches", async () => {
  for (const [query, age, city] of [["SDSU GenAI",13],["SDSU GenAI",22],["SDSU GenAI out of school",18],["GenAI",19,"Denver, CO"]]) {
    const results = await directory(query, age, city);
    assert.ok(!results.some(r => ["sdsu_genai","sdsu_careers"].includes(r.key)));
  }
});

test("a campus-branded GenAI recap uses the community application page", () => {
  const recap = formatCareerRecap([["Guidance","Check eligibility."]], {
    recommendedResources: ["SDSU Career Services — GenAI"]
  });
  assert.equal(recap.recommendedResource, "SDSU GenAI");
  assert.ok(!recap.html.includes("career.sdsu.edu"));
});

test("funded youth programs retain the correct provider and application page in recaps", async () => {
  for (const [query, age, city, key, slug] of [
    ["in school first job", 14, "Chula Vista", "sbcs_excel", "excel-work-readiness-program"],
    ["out of school work readiness", 24, "National City", "sbcs_excel", "excel-work-readiness-program"],
    ["out of school English learner", 16, "City Heights", "irc_connect2work", "connect2work"],
    ["out of school newcomer", 24, "El Cajon", "irc_connect2work", "connect2work"],
    ["out of school Pride Works", 19, "Oceanside", "climb_pride_works", "pride-works-sd"],
    ["high school student AI literacy", 15, "San Marcos", "sdsu_genai", "genai/"],
    ["community college student micro internships", 20, "Chula Vista", "sdsu_genai", "genai/"]
  ]) {
    const [r] = await directory(query,age,city + ", CA");
    assert.equal(r.key,key,query);
    const url = "https://workforce.org/our-programs/" + slug;
    assert.equal(r.program.url,url);
    const recap = formatCareerRecap([["Career goal","IT support"],["Guidance","Explore " + r.name]], {
      recommendedResources:[r.name + " — " + r.program.name]
    });
    assert.ok(recap.body.includes(url));
    assert.ok(recap.html.includes('href="' + url + '"'));
    assert.ok(!recap.html.includes("climbhire.co/job-training"));
    if (key === "sdsu_genai") assert.match(recap.html,/csprograms@sdsu.edu/);
  }
});

test("youth referrals respect known school, geography and age conflicts", async () => {
  for (const [query,age,city,key] of [
    ["in school EXCEL work readiness",22,"Chula Vista","sbcs_excel"],
    ["out of school EXCEL work readiness",15,"National City","sbcs_excel"],
    ["first job",18,"Oceanside","sbcs_excel"],
    ["in school Connect2Work",18,"El Cajon","irc_connect2work"],
    ["out of school Connect2Work",19,"Carlsbad","irc_connect2work"],
    ["in school Pride Works",20,"San Diego","climb_pride_works"],
    ["out of school Pride Works",25,"San Diego","climb_pride_works"],
    ["IT support",20,"San Diego","climb_pride_works"]
  ]) assert.ok(!(await directory(query,age,city + ", CA")).some(r=>r.key===key),query);
});

test("Climb Hire referrals preserve the requested pathway and its own recap link", async () => {
  for (const [query, age, name, url] of [
    ["paid IT support apprenticeship", 20, "IT Apprenticeship", "https://info.climbhire.co/it-apprenticeship"],
    ["Network+ after IT support", 29, "Network Support & Cybersecurity", "https://climbhire.co/"],
    ["Google AI Essentials", 30, "AI Fluency", "https://climbhire.co/"],
    ["Google Ads", 25, "Paid Search Marketing", "https://climbhire.co/learning-tracks/paid-search-marketing/"],
    ["Climb Hire CCMA", 30, "Clinical Medical Assistant", "https://climbhire.co/"],
    ["Mapping Your Power", 28, "Mapping Your Power", "https://climbhire.co/"],
    ["Job Search Accelerator for IT support", 32, "Job Search Accelerator", "https://climbhire.co/job-search-accelerator-ca/"]
  ]) {
    const partner = (await directory(query, age)).find(r => r.key === "climb_hire_san_diego");
    assert.equal(partner?.program.name, name, query);
    const recap = formatCareerRecap([["Career goal","Cybersecurity"],["Guidance","Explore Climb Hire."]], {
      recommendedResources:[partner.name + " — " + name]
    });
    assert.ok(recap.html.includes('href="' + url + '"'), name);
    assert.ok(recap.body.includes(partner.program.note), name);
    assert.ok(!recap.body.includes("job-training-programs-san-diego"), name);
    assert.match(recap.body, /admissions@climbhire.co/);
  }
});

test("Climb Hire does not promise the expired cohort or suggest unrelated apprenticeship training", async () => {
  for (const [query, age] of [["IT apprenticeship", 17], ["IT apprenticeship",25], ["plumbing apprenticeship",20]]) {
    assert.ok(!(await directory(query,age)).some(r=>r.key==="climb_hire_san_diego"));
  }
  const match = (await directory("IT apprenticeship",24)).find(r=>r.key==="climb_hire_san_diego");
  assert.match(match.program.note,/12 weeks/);
  assert.doesNotMatch(match.program.note,/September|\$[0-9]/);
});

test("a junior seeking AI experience near San Marcos finds GenAI without naming a provider", async () => {
  for (const query of ["junior in high school looking to learn AI", "high school paid internship", "11th grade artificial intelligence"]) {
    const [r] = await directory(query,17,"San Marcos, CA");
    assert.equal(r.key,"sdsu_genai");
    assert.match(r.program.note,/CSU San Marcos/);
    const recap = formatCareerRecap([["Guidance","Explore AI"]],{recommendedResources:[r.name]});
    assert.match(recap.html,/CSU San Marcos/);
    assert.match(recap.body,/workforce.org\/our-programs\/genai/);
    for (const city of ["San Marcos, TX", "Denver, CO"]) {
      assert.ok(!(await directory(query,17,city)).some(x=>x.key==="sdsu_genai"));
    }
  }
});
