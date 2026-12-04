const form = document.querySelector("#campForm");
const statusEl = document.querySelector("#status");
const optOutButton = document.querySelector("#optOutButton");
const agreement = document.querySelector("#rulesAgreement");
const joinButton = document.querySelector("#joinButton");
const token = window.location.hash.slice(1);
let currentStatus = "offered";

function announce(message, tone = "info") {
  statusEl.textContent = message;
  statusEl.dataset.tone = tone;
}

function valuesFrom(record) {
  for (const name of ["first_name", "email", "location", "stage_of_career", "industry", "vetted_resource", "goal"]) {
    form.elements.namedItem(name).value = record[name] || "";
  }
  document.querySelector("#checkInTime").textContent = record.time || "12 Noon Pacific";
}

async function post(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
    cache: "no-store"
  });
  return { response, result: await response.json().catch(() => ({})) };
}

async function load() {
  if (!token) {
    announce("This Camp link is incomplete. Open the link from your Pierce recap email.", "error");
    return;
  }
  try {
    const { response, result } = await post("/camp/join/lookup", { token });
    if (!response.ok || !result.ok) throw new Error("expired");
    valuesFrom(result);
    currentStatus = result.status || "offered";
    form.hidden = false;
    if (currentStatus === "matched") {
      announce("You’re matched with a Pierce Camp group. Check your email and calendar for the group details.", "success");
      form.hidden = true;
      optOutButton.hidden = true;
    } else if (currentStatus === "waiting") {
      announce("You’re in the Pierce Camp waiting pool. Review or correct your details below.", "success");
      agreement.hidden = true;
      joinButton.textContent = "Save corrections";
      optOutButton.hidden = false;
    } else if (currentStatus === "opted_out") {
      announce("You have opted out of Pierce Camp.", "success");
      form.hidden = true;
    } else {
      announce("Review your details and confirm once to join the waiting pool.");
    }
  } catch {
    announce("This Camp link has expired or cannot be opened. Contact Pierce for a new link.", "error");
    form.hidden = true;
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  joinButton.disabled = true;
  announce("Saving your Pierce Camp details…");
  const body = Object.fromEntries(new FormData(form).entries());
  body.token = token;
  body.rules_confirmed = true;
  try {
    const { response, result } = await post("/camp/join/confirm", body);
    if (!response.ok || !result.ok) throw new Error(result.reason || "unavailable");
    currentStatus = result.status;
    agreement.hidden = true;
    joinButton.textContent = "Save corrections";
    optOutButton.hidden = false;
    announce("You’re in the Pierce Camp waiting pool. We’ll email you when Pierce matches your group.", "success");
  } catch (error) {
    const message = error.message === "github_repository_must_be_private"
      ? "Pierce Camp enrollment is temporarily unavailable. Please try again later."
      : "We couldn’t confirm your place right now. Your details were not added to the waiting pool. Please try again later.";
    announce(message, "error");
  } finally {
    joinButton.disabled = false;
  }
});

optOutButton.addEventListener("click", async () => {
  optOutButton.disabled = true;
  announce("Removing you from the Pierce Camp waiting pool…");
  try {
    const { response, result } = await post("/camp/join/opt-out", { token });
    if (!response.ok || !result.ok) throw new Error("unavailable");
    currentStatus = "opted_out";
    form.hidden = true;
    optOutButton.hidden = true;
    announce("You’ve been opted out of Pierce Camp.", "success");
  } catch {
    announce("We couldn’t update your Camp status. Please try again or contact Pierce.", "error");
    optOutButton.disabled = false;
  }
});

load();
