export const SAN_DIEGO = ["san diego", "san diego county", "chula vista", "national city", "el cajon", "la mesa", "escondido", "oceanside", "carlsbad", "logan heights"];

const southBay = ["south bay", "south san diego", "san ysidro", "chula vista", "national city", "imperial beach", "bonita", "otay mesa"];
const eastCounty = ["east county", "city heights", "el cajon", "la mesa", "santee", "lemon grove", "spring valley", "lakeside", "alpine"];
const county = [...new Set([...SAN_DIEGO, ...southBay, ...eastCounty, "north county", "san marcos", "vista", "encinitas", "poway", "solana beach", "del mar", "coronado", "rancho santa fe", "fallbrook", "ramona"])];
function youthProgram(name, program, slug, serviceArea, minAge, description, eligibility, keywords) {
  const url = "https://workforce.org/our-programs/" + slug;
  return Object.freeze({
    name, url, description, eligibility, eligibilityRules: {minAge, maxAge: 24},
    categories: ["youth", "career development"], serviceArea, locations: ["san diego county", "california"],
    programs: [{name: program, url, keywords, note: eligibility + " Review the program page and ask about current openings before applying."}]
  });
}

export const PIERCE_APPROVED_RESOURCES = Object.freeze({
  san_diego_workforce_partnership: Object.freeze({
    name: "San Diego Workforce Partnership",
    url: "https://www.workforce.org/career-centers/",
    phone: "+1 619-319-9675",
    description: "San Diego County career centers help job seekers explore career paths and get job search and career development support.",
    eligibility: "Career center resources are available at no cost to San Diego County job seekers ages 14 and up. Ask the center about eligibility for specific programs.",
    categories: ["career services", "career paths", "career exploration", "career development"],
    serviceArea: SAN_DIEGO,
    locations: ["san diego county", "california"],
    programs: [{
      name: "Career Centers",
      url: "https://www.workforce.org/career-centers/",
      note: "Find a nearby career center or call to ask about career exploration and job search support.",
      keywords: ["career services", "career paths", "career path", "career pathways", "career pathway", "career exploration", "career development", "career guidance", "career coaching", "career center"]
    }]
  }),
  startup_san_diego: Object.freeze({
    name: "Startup San Diego",
    url: "https://startupsd.org/",
    description: "Connect with San Diego’s startup community, founder programs, networking events, and resources for building a company.",
    categories: ["entrepreneurship", "startup support", "founder networking", "early-stage capital"],
    locations: ["san diego", "california"]
  }),
  north_coast_unemployment_support: Object.freeze({
    name: "North Coast Church Unemployment Support",
    aliases: ["North Coast Unemployment Support"],
    url: "https://northcoastchurch.com/support_groups/unemployment-support/",
    phone: "+1 760-724-6700",
    description: "Free 30-minute, one-on-one Zoom support for job searches, career transitions, resumes, and interview preparation through North Coast Church’s Life Skills and Support Group Ministry.",
    eligibility: "Open to anyone. Contact North Coast Church to confirm appointment availability.",
    categories: ["unemployment support", "job search support", "career transition support", "resume help", "interview preparation"],
    locations: ["online"]
  }),
  palomar_architectural_drafting: Object.freeze({
    name: "Palomar College",
    url: "https://www.palomar.edu/architecture/two-year-architecture-course-plan/",
    email: "admissions@palomar.edu",
    phone: "+1 760-744-1150 ext. 2164",
    contactUrl: "https://www.palomar.edu/enrollmentservices/general-information/",
    description: "A San Diego County community college offering an Architectural Drafting Certificate of Achievement.",
    eligibility: "Confirm current course availability, scheduling, and requirements with Palomar College.",
    categories: ["architecture", "architectural drafting", "architectural drafting certificate"],
    serviceArea: [...SAN_DIEGO, "san marcos", "rancho bernardo", "vista", "encinitas", "poway", "solana beach", "del mar"],
    locations: ["san diego county", "california"],
    programs: [{
      name: "Architectural Drafting Certificate of Achievement",
      url: "https://www.palomar.edu/architecture/two-year-architecture-course-plan/",
      note: "Palomar’s academic map lists an 18-unit certificate. Review the course sequence and confirm the next start with the college.",
      keywords: ["architectural drafting", "architecture drafting", "architectural design and drafting"]
    }]
  }),
  career_onestop_local_training: Object.freeze({
    name: "CareerOneStop Local Training Finder",
    aliases: ["Local Training Finder"],
    url: "https://www.careeronestop.org/Toolkit/Training/find-local-training.aspx",
    description: "Search U.S. training programs by subject and location, then filter for shorter certificate options.",
    categories: ["local college", "community college", "training program", "certificate", "short term training"],
    locations: ["online", "united states"]
  }),
  apa_choosing_the_planning_profession: Object.freeze({
    name: "American Planning Association — Choosing the Planning Profession",
    aliases: ["Choosing the Planning Profession"],
    url: "https://www.planning.org/choosingplanning/",
    description: "An introduction to urban and community planning careers, what planners do, and the skills and education that can prepare you for the field.",
    categories: ["urban planning", "city planning", "community planning", "planning careers", "planning education", "career exploration"],
    locations: ["online", "united states"]
  }),
  uc_davis_fundamentals_of_gis: Object.freeze({
    name: "UC Davis Fundamentals of GIS",
    aliases: ["Fundamentals of GIS"],
    url: "https://www.coursera.org/learn/gis/",
    description: "A beginner online course from UC Davis on Coursera covering geographic information systems, mapping, spatial data, and ArcGIS.",
    eligibility: "Check Coursera for current pricing, enrollment options, and software requirements.",
    categories: ["GIS courses", "GIS training", "geographic information systems", "spatial analysis", "cartography", "ArcGIS"],
    locations: ["online"]
  }),
  my_next_move: Object.freeze({
    name: "My Next Move",
    url: "https://www.mynextmove.org/",
    description: "Explore careers, interests, skills, training, and job outlook.",
    categories: ["career exploration", "interests", "skills", "training", "job outlook"],
    locations: ["online", "united states"]
  }),
  career_one_stop: Object.freeze({
    name: "CareerOneStop",
    url: "https://www.careeronestop.org/",
    email: "info@careeronestop.org",
    description: "Explore careers, training, job searches, and local help.",
    categories: ["career exploration", "training", "job search", "local help"],
    locations: ["online", "united states"]
  }),
  onet_online: Object.freeze({
    name: "O*NET OnLine",
    url: "https://www.onetonline.org/",
    description: "Review detailed occupation tasks, skills, and requirements.",
    categories: ["occupation research", "tasks", "skills", "requirements"],
    locations: ["online", "united states"]
  }),
  sbcs_excel: youthProgram("SBCS EXCEL", "EXCEL Work Readiness", "excel-work-readiness-program",
    southBay, 14, "South Bay coaching, training and help preparing for work.",
    "South Region residents with a qualifying barrier. In school, ages 14–21 and low income. Out of school, ages 16–24 with separate criteria.",
    ["excel work readiness", "sbcs excel", "first job", "work readiness", "youth employment", "career coaching"]),
  irc_connect2work: youthProgram("IRC Connect2Work", "Connect2Work", "connect2work",
    eastCounty, 16, "English practice, digital skills and job preparation with the International Rescue Committee.",
    "For out-of-school youth ages 16–24 in East County or City Heights who are immigrants, refugees or English learners.",
    ["connect2work", "connect to work", "english learner", "english language learner", "english for work", "newcomer", "immigrant", "refugee"]),
  climb_pride_works: youthProgram("Climb Hire Pride Works SD", "Pride Works SD", "pride-works-sd",
    county, 16, "Climb Hire offers virtual career preparation and work experience opportunities.",
    "For low-income LGBTQ+ youth ages 16–24 who are out of school. Confirm service coverage with the program.",
    ["pride works", "prideworks", "lgbtq youth employment", "lgbtq career support"]),
  sbcs: Object.freeze({
    name: "SBCS",
    url: "https://sbcssandiego.org/",
    email: "youthemploymentandeducation@csbcs.org",
    phone: "+1 619-210-9382",
    contactUrl: "https://sbcssandiego.org/career-technical-education-programs/",
    description: "San Diego youth career pathways and wraparound community support.",
    eligibility: "Eligibility and availability vary by program.",
    categories: ["youth", "career pathways", "community support", "job readiness"],
    programs: [
      { name: "Work Readiness Program",
        url: "https://sbcssandiego.org/career-technical-education-programs/",
        note: "Career coaching and work readiness for youth and young adults ages 16–24. Confirm current enrollment with SBCS.",
        eligibilityRules: { minAge: 16, maxAge: 24 },
        keywords: ["youth", "teen", "young adult", "first job", "work readiness", "job readiness", "career coach", "career coaching"] }
    ],
    serviceArea: SAN_DIEGO,
    locations: ["san diego", "california"]
  }),
  sdsu_genai: Object.freeze({
    name: "SDSU GenAI",
    url: "https://workforce.org/our-programs/genai/",
    email: "csprograms@sdsu.edu",
    description: "SDSU Career Services supports high school, community college and university students with AI literacy, career coaching, résumés, interviews and employer connections. Ask about mentoring, micro-internships and paid work experience.",
    eligibility: "San Diego County residents ages 14–21 attending secondary or postsecondary school, with low income and at least one qualifying barrier. SDSU enrollment is not required. Confirm eligibility with the program.",
    eligibilityRules: { minAge: 14, maxAge: 21 },
    categories: ["youth", "career exploration", "paid work experience"],
    serviceArea: county,
    locations: ["san diego county", "california"],
    programs: [{
      name: "GenAI",
      url: "https://workforce.org/our-programs/genai/",
      note: "For low-income San Diego County students ages 14–21 with a qualifying barrier. No SDSU affiliation needed. CSU San Marcos is a North County partner. Ask about local or remote availability. Select Apply now, complete the questionnaire and ask about individual, group or remote coaching.",
      keywords: ["genai", "gen ai", "student ai literacy", "student micro internships", "in school student", "in school youth", "high school student", "high school students", "community college student", "youth career exploration", "youth paid work experience", "student work readiness", "sdsu youth"]
    }]
  }),
  sdsu_careers: Object.freeze({
    name: "SDSU Careers",
    url: "https://career.sdsu.edu/",
    email: "careerservices@sdsu.edu",
    phone: "+1 619-594-6851",
    contactUrl: "https://career.sdsu.edu/about-us/location-hours-and-appointments",
    description: "Career exploration, preparation, internships, and employment resources.",
    eligibility: "Best fit depends on SDSU student or alumni eligibility.",
    eligibilityRules: { affiliations: ["sdsu student", "sdsu alumni"] },
    categories: ["college", "internships", "career preparation", "employment"],
    programs: [
      { name: "SDSU Career Services",
        url: "https://career.sdsu.edu/",
        note: "Career advising, internships, and job search support. Ask about access for students and alumni.",
        keywords: ["sdsu", "san diego state", "aztec", "handshake", "campus internship", "student internship", "alumni"] }
    ],
    serviceArea: SAN_DIEGO,
    locations: ["san diego", "california"]
  }),
  sdsu_global_campus: Object.freeze({
    name: "SDSU Global Campus",
    url: "https://globalcampus.sdsu.edu/",
    phone: "+1 619-594-7700",
    description: "Online continuing education and workforce training from San Diego State University.",
    eligibility: "Confirm program requirements and current registration with SDSU Global Campus.",
    categories: ["AI training", "AI literacy", "AI credential"],
    serviceArea: SAN_DIEGO,
    statewideCalifornia: true,
    locations: ["san diego", "california", "online"],
    programs: [
      {
        name: "AI Certificate",
        url: "https://careertraining.sdsu.edu/training-programs/ai-certificate-prerequisites/",
        note: "Paid online workplace AI training for nontechnical professionals, including a practical capstone. Check current tuition and requirements on the program page.",
        keywords: ["paid ai certificate", "paid ai training", "advanced ai certificate", "workplace ai certificate", "ai capstone"]
      },
      {
        name: "AI-Ready California",
        url: "https://globalcampus.sdsu.edu/program/science-computers-technology/ai-ready-california/",
        note: "Free, self-paced beginner AI literacy microcredential for Californians. Takes about two to four hours. No coding background required.",
        eligibilityRules: { residency: ["california"] },
        keywords: ["ai", "artificial intelligence", "chatgpt", "generative ai", "microcredential"]
      }
    ]
  }),
  sandag_careers: Object.freeze({
    name: "SANDAG",
    aliases: ["San Diego Association of Governments"],
    url: "https://www.sandag.org/about/work-with-us/careers",
    contactUrl: "https://www.sandag.org/about/work-with-us/careers/working-at-sandag",
    email: "hr@sandag.org",
    phone: "+1 619-699-1900",
    description: "Explore careers and internships at San Diego’s regional planning agency.",
    eligibility: "Check current openings and qualifications on the official careers page.",
    categories: ["urban planning", "regional planning", "transportation planning"],
    serviceArea: SAN_DIEGO,
    locations: ["san diego", "california"],
    programs: [{
      name: "SANDAG Careers",
      url: "https://www.sandag.org/about/work-with-us/careers",
      note: "Review current opportunities in regional and urban planning and related fields.",
      keywords: ["urban planning", "regional planning", "transportation planning", "city planning", "land use planning", "sandag"]
    }]
  }),
  irc_san_diego: Object.freeze({
    name: "International Rescue Committee San Diego",
    url: "https://www.rescue.org/united-states/san-diego-ca",
    email: "sandiego@rescue.org",
    phone: "+1 619-641-7510",
    contactUrl: "https://welcome.rescue.org/us/en/san-diego-ca/services",
    description: "Employment and career support in San Diego.",
    eligibility: "Services are for eligible refugees, immigrants, and other eligible community members.",
    categories: ["refugee", "immigrant", "employment", "career support"],
    programs: [
      { name: "Find Work in San Diego",
        url: "https://welcome.rescue.org/us/en/san-diego-ca/services",
        note: "Employment support for eligible newcomers. Check program eligibility and current availability with IRC.",
        keywords: ["refugee", "asylee", "newcomer", "immigrant employment", "immigrant", "resettlement", "english for work"] }
    ],
    serviceArea: SAN_DIEGO,
    locations: ["san diego", "california"]
  }),
  climb_hire_san_diego: Object.freeze({
    name: "Climb Hire San Diego",
    aliases: ["Climb Hire"],
    email: "admissions@climbhire.co",
    url: "https://climbhire.co/job-training-programs-san-diego/",
    description: "Technology and digital career training pathways in San Diego.",
    eligibility: "Eligibility, age requirements, and availability vary by program.",
    categories: ["technology", "digital careers", "job training", "career pathways"],
    programs: [
      { name: "IT Apprenticeship",
        url: "https://info.climbhire.co/it-apprenticeship",
        note: "The fall 2026 pathway paired 12 weeks of live online evening training with a 12-month paid employer apprenticeship. Ages 18–24 in San Diego or Los Angeles County, diploma or GED and U.S. work authorization required. Ask admissions about income, additional criteria, pay and the next cohort.",
        eligibilityRules: { minAge: 18, maxAge: 24 },
        keywords: ["it apprenticeship", "paid it apprenticeship", "technology apprenticeship", "tech apprenticeship"] },
      { name: "Network Support & Cybersecurity",
        url: "https://climbhire.co/",
        note: "The fall 2026 overview describes a Network+ pathway after IT Support, covering network administration, infrastructure and security. Ask admissions about prerequisites and availability.",
        keywords: ["network support", "network plus", "network administration", "network infrastructure", "after it support"] },
      { name: "AI Fluency",
        url: "https://climbhire.co/",
        note: "The fall 2026 outline described two months of evening classes, Google AI Essentials, responsible AI and a simulated workplace project. Ask admissions about the next schedule.",
        keywords: ["ai fluency", "google ai essentials", "responsible ai", "workplace ai project"] },
      { name: "Paid Search Marketing",
        url: "https://climbhire.co/learning-tracks/paid-search-marketing/",
        note: "The fall 2026 overview described four months of training in digital advertising with Google Ads and Meta credentials. Ask about current San Diego enrollment and hours.",
        keywords: ["paid search marketing", "paid search", "digital marketing", "google ads", "meta ads"] },
      { name: "Clinical Medical Assistant",
        url: "https://climbhire.co/",
        note: "The fall 2026 presentation described a CCMA pilot in Alameda County. San Diego availability is unconfirmed. Ask admissions about regional expansion before planning around it.",
        keywords: ["climb hire clinical medical assistant", "climb hire ccma", "climb hire medical assistant"] },
      { name: "Mapping Your Power",
        url: "https://climbhire.co/",
        note: "Climb Hire described a one-hour networking webinar open to nonparticipants. Ask admissions about future dates. Try listing three people you already know and one introduction you could request.",
        keywords: ["mapping your power", "networking webinar", "map my network"] },
      { name: "IT Support training",
        url: "https://climbhire.co/job-training-programs-san-diego/",
        note: "IT Support is a possible first step toward cybersecurity. It takes about 20 hours a week for six months. Consider it for later if your schedule is tighter. Ask about income eligibility, ages 24–40, San Diego residency and the next cohort.",
        eligibilityRules: { minAge: 24, maxAge: 40 },
        keywords: ["cybersecurity", "cyber security", "information security", "it", "it support", "information technology", "help desk", "comptia", "tech training", "technology", "digital careers"] },
      { name: "Job Search Accelerator",
        url: "https://climbhire.co/job-search-accelerator-ca/",
        note: "Four weeks of online evening support for résumés, interviews, LinkedIn, networking and job applications. Ask admissions about current no-cost options, eligibility, and intake.",
        keywords: ["free guidance", "free career guidance", "free career help", "free job search help", "job search accelerator", "resume", "interview prep", "linkedin", "networking"] }
    ],
    serviceArea: county,
    locations: ["san diego", "california"]
  })
});

export function publicResource(resourceKey) {
  const resource = PIERCE_APPROVED_RESOURCES[resourceKey];
  if (!resource) return null;
  return {
    key: resourceKey,
    name: resource.name,
    url: resource.url,
    description: resource.description,
    eligibility: resource.eligibility || "",
    categories: [...resource.categories],
    locations: [...resource.locations]
  };
}
