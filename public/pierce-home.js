import { startVoiceClock } from "./pierce-voice-clock.js";
import { installSummaryControls } from "./pierce-summary.js";
import { quietRouting, findRecapLink } from "./pierce-quiet-routing.js";

const agentId = "agent_0601m7e1tm5nfejs58m7f26ffmhe";
const quietConnection = quietRouting(location.origin, agentId);

if (location.pathname === "/") {
  const original = document.querySelector("main.shell");
  const home = document.createElement("main");
  home.className = "pierce-home";
  home.innerHTML = `
    <header class="pierce-voice-header">
      <div class="pierce-voice-wrap">
        <a class="pierce-voice-brand" href="https://pierce.fund" aria-label="Pierce home">
          <img src="/pierce-favicon-32.png" width="32" height="32" alt="">Pierce
        </a>
        <a class="pierce-voice-back" href="https://pierce.fund">pierce.fund →</a>
      </div>
    </header>
    <div class="pierce-home-stage">
      <div class="pierce-home-orb" aria-hidden="true"></div>
      <h1>Find your next career move</h1>
      <p>Start a career session in Voice Mode, or type below for Quiet Mode.</p>
      <button type="button" data-call>Start Voice Mode</button>
    </div>
    <p class="pierce-home-status" role="status"></p>
    <div class="pierce-home-transcript" role="log" aria-label="Conversation"></div>
    <form>
      <textarea aria-label="Message Pierce in Quiet Mode" placeholder="What would you like to explore?&#10;For example: I’m thinking about changing careers and want help choosing a first step." rows="3" maxlength="1500" required></textarea>
      <button type="submit">Send</button>
      <button type="button" data-new-chat hidden>Start a new Quiet Mode session</button>
    </form>
    <footer class="pierce-voice-footer">
      <div class="pierce-voice-wrap">
        <strong>One resource, one event, one human connection</strong>
        <a href="https://pierce.fund">Pierce · pierce.fund</a>
      </div>
    </footer>`;
  original.hidden = true;
  original.before(home);

  const call = home.querySelector("[data-call]");
  const form = home.querySelector("form");
  const input = home.querySelector("textarea");
  const send = form.querySelector("button");
  const newChat = form.querySelector("[data-new-chat]");
  const status = home.querySelector("[role=status]");
  const transcript = home.querySelector("[role=log]");
  const updateSummary = installSummaryControls(home);
  let session;
  let busy = false;
  let recapDeliveryId;
  let quietSessionEnded = false;
  let quietMode = false;
  let pendingQuietGoal;
  let draftingRecap;
  let draftingRecapReady = false;
  let quietReplyTimer;
  let lastQuietReply;
  let openQuestion = "";
  let resumeQuestion = "";
  let guestEnded = false;
  const careerCheckIn = "Where are you in your career right now, and what’s one strength you’d bring to this next step? For example, “I’m working in retail and exploring a career change. I’m good at explaining things clearly.”";
  const openingPlaceholder = input.placeholder;
  const emailAddress = document.createElement("input");
  emailAddress.type = "email";
  emailAddress.required = true;
  const voiceGoodbye = /(?:^|\s)Thanks for talking with me\. Take care\.[”"]?$/i;

  function setRecapDelivery(id) {
    recapDeliveryId = id;
    void updateSummary(id);
    input.value = "";
    input.placeholder = id ? "Enter your email address" : openingPlaceholder;
    input.setAttribute("aria-label", id ? "Email address for your Pierce recap" : "Message Pierce in Quiet Mode");
    input.inputMode = id ? "email" : "text";
    send.textContent = id ? "Email my recap" : "Send";
  }

  async function emailRecap(address) {
    emailAddress.value = address;
    if (!emailAddress.checkValidity()) {
      status.textContent = "Enter a valid email address to send your recap.";
      return;
    }
    status.textContent = "Sending your recap…";
    const response = await fetch("/guest-takeaway/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ delivery_id: recapDeliveryId, guest_email: address, email_consent: true })
    });
    const result = await response.json();
    if (response.ok && result.email_status === "sent") {
      setRecapDelivery(undefined);
      if (session) await session.endSession().catch(() => {});
      status.textContent = result.duplicate ? "This recap was already sent." : "Your recap was sent.";
    } else if (response.status === 404 || response.status === 410) {
      setRecapDelivery(undefined);
      status.textContent = "This recap has expired.";
    } else {
      status.textContent = "Pierce couldn’t send your recap. Check your address and try again.";
    }
  }

  function showMessage(source, message, textOnly) {
    if (!message) return;
    if (textOnly) openQuestion = source === "ai" && /[?？]\s*$/.test(message) ? message.slice(-700) : "";
    const line = document.createElement("p");
    line.textContent = `${source === "user" ? "You" : "Pierce"}: ${message}`;
    const recapLink = source === "ai" && findRecapLink(message, quietConnection.recapOrigin);
    if (recapLink) {
      if (!textOnly) return;
      if (recapDeliveryId === recapLink.deliveryId) return;
      setRecapDelivery(recapLink.deliveryId);
      send.disabled = busy;
      const recapText = message.replace(recapLink.url, "").trim();
      line.textContent = `Pierce: ${recapText ? `${recapText}\n\n` : ""}Type your email below, check the address, and select Email my recap to send it.`;
      line.style.whiteSpace = "pre-line";
    }
    transcript.append(line);
    transcript.scrollTop = transcript.scrollHeight;
  }

  function setBusy(value) {
    busy = value;
    call.disabled = value;
    send.disabled = value || (quietSessionEnded && !recapDeliveryId);
    newChat.disabled = value;
  }

  async function advanceDraftingRecap(message) {
    const consent = draftingRecapReady;
    if (consent && !/^(?:yes|yep|sure|please do|yes please)[.!]?$/i.test(message)) {
      if (/^(?:no|no thanks|skip)[.!]?$/i.test(message)) {
        showMessage("user", message, true);
        showMessage("ai", "Thanks for talking with me. Take care.", true);
        quietSessionEnded = true;
        newChat.hidden = false;
        draftingRecap = undefined;
        draftingRecapReady = false;
        input.value = "";
        status.textContent = "Quiet Mode session ended.";
      } else {
        status.textContent = "Type yes to email the recap, or no to finish.";
      }
      return;
    }
    if (!consent) draftingRecap.strength = message;
    status.textContent = consent ? "Preparing your recap…" : "Checking the resource directory…";
    const result = await fetch("/quiet-mode/drafting-recap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...draftingRecap, email_consent: consent }),
      signal: AbortSignal.timeout(15000)
    });
    if (!result.ok) throw new Error("drafting_recap_unavailable");
    const data = await result.json();
    showMessage("user", message, true);
    input.value = "";
    if (consent) {
      setRecapDelivery(data.delivery_id);
      showMessage("ai", "Type your email below and select Email my recap.", true);
    } else {
      const strength = /^skip[.!]?$/i.test(message) ? "" : ` You shared: ${message}`;
      showMessage("ai", `Here’s your recap. You’re exploring architectural drafting certificates in San Diego.${strength} One verified option is ${data.provider}’s ${data.name}. ${data.next_step}`, true);
      const link = document.createElement("a");
      link.href = data.url;
      link.textContent = "View the certificate";
      transcript.lastElementChild.append(" ", link);
      showMessage("ai", "Would you like me to email you that recap?", true);
      draftingRecapReady = true;
      input.placeholder = "Type yes or no.";
    }
    status.textContent = "";
  }

  async function start(textOnly) {
    guestEnded = false;
    let openingMessage;
    let guestHasReplied = false;
    let closeAfterSpeech = false;
    let stopClock;
    let confirmingAddress = false;
    let conversation;
    status.textContent = "Connecting to Pierce…";
    const { Conversation } = await import("https://esm.sh/@elevenlabs/client@1.38.0");
    const streamText = textOnly;
    let streamedReply = "";
    lastQuietReply = undefined;
    const handleMessage = ({ source, message }) => {
      if (source === "user") {
        guestHasReplied = true;
        if (textOnly) return;
      }
      if (source === "ai" && !guestHasReplied && message) {
        const normalized = message.trim().replace(/\s+/g, " ");
        if (textOnly && /^\s*(?:hi|hello)[,!]?\s+i(?:[’']m| am) pierce, an ai career.guidance assistant\b/i.test(normalized)) return;
        if (normalized === openingMessage) return;
        openingMessage = normalized;
      }
      if (streamText && source === "ai" && message) {
        if (message.trim() === lastQuietReply) return;
        lastQuietReply = message.trim();
      }
      if (!textOnly && source === "ai") {
        confirmingAddress = /(?:@|\bat\b.*\bdot\b|email address|spell.*address)/i.test(message || "");
      }
      showMessage(source, message, textOnly);
      if (textOnly && source === "ai" && message && quietReplyTimer) {
        clearTimeout(quietReplyTimer);
        quietReplyTimer = undefined;
        pendingQuietGoal = undefined;
        if (!recapDeliveryId) status.textContent = "Text session connected.";
      }
      if (!textOnly && source === "ai" && voiceGoodbye.test(message?.trim() || "")) {
        closeAfterSpeech = true;
      }
    };
    conversation = await Conversation.startSession({
      ...(quietConnection.sessionOptions.signedUrl ? quietConnection.sessionOptions : { agentId }),
      textOnly,
      onMessage: handleMessage,
      ...(streamText ? {
        onAgentChatResponsePart: ({ type, text = "" }) => {
          if (type === "start") streamedReply = text;
          if (type === "delta") streamedReply += text;
          if (type === "stop") {
            const message = streamedReply || text;
            streamedReply = "";
            if (message.trim()) handleMessage({ source: "ai", message });
          }
        },
      } : {}),
      onModeChange: ({ mode }) => {
        if (!closeAfterSpeech || mode !== "listening" || !conversation || session !== conversation) return;
        closeAfterSpeech = false;
        void conversation.endSession().catch(() => {
          status.textContent = "Couldn’t close the session automatically.";
        });
      },
      onDisconnect: () => {
        stopClock?.();
        if (session && session !== conversation) return;
        clearTimeout(quietReplyTimer);
        quietReplyTimer = undefined;
        session = undefined;
        if (textOnly && openQuestion && !guestEnded && !recapDeliveryId) {
          resumeQuestion = openQuestion;
          quietSessionEnded = false;
          newChat.hidden = false;
          send.disabled = busy;
          call.textContent = "Start Voice Mode";
          status.textContent = "Connection ended. Send your answer to reconnect with the last question, or start fresh.";
          return;
        }
        call.textContent = "Start Voice Mode";
        if (textOnly) {
          quietSessionEnded = true;
          newChat.hidden = Boolean(recapDeliveryId);
          send.disabled = busy || !recapDeliveryId;
        }
        if (!recapDeliveryId) status.textContent = textOnly ? "Quiet Mode session ended." : "Session ended.";
      },
      onError: () => { status.textContent = "Pierce ran into a connection problem."; }
    });
    session = conversation;
    quietMode = textOnly;
    session.sendContextualUpdate(textOnly
      ? "Pierce website session mode: Quiet Mode (text only). The website already asked for career stage and strength. Read the guest’s goal and check-in answer together, then respond to the goal. After the guest accepts an email recap, return the exact delivery URL."
      : "Pierce website session mode: Voice Mode (microphone and spoken responses). Use the phone recap flow: offer email aloud, ask for the address by voice, confirm it, and send directly. Do not offer or read a recap link.");
    if (!textOnly) {
      stopClock = startVoiceClock((seconds, notice) => {
        if (session !== conversation) return;
        status.textContent = notice;
        if (seconds === 900 && !confirmingAddress && !closeAfterSpeech) {
          conversation.sendContextualUpdate("Pierce website time notice. On the next natural reply only, say we have about five minutes left if not already announced. Skip during email confirmation, goodbye or a later wrap-up notice. This is not consent.");
        }
        if ([960, 1140].includes(seconds) && !confirmingAddress && !closeAfterSpeech) {
          conversation.sendContextualUpdate(seconds === 1140
            ? "Pierce website closing window. Finish by 19:30. Close briefly after any pending confirmation. Never treat time as consent."
            : "Pierce website voice wrap-up window. Four minutes remain. On the next reply, briefly recap the goal and next step. Honor any refusal and finish any pending confirmation. This is not guest consent.");
        }
      });
    }
    call.textContent = "End session";
    status.textContent = textOnly ? "Text session connected." : "Voice session connected.";
  }

  async function run(action) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch {
      status.textContent = "Couldn’t complete that action. Please try again.";
    } finally {
      setBusy(false);
    }
  }

  call.addEventListener("click", () => run(() => {
    openQuestion = resumeQuestion = "";
    guestEnded = true;
    if (session) return session.endSession();
    draftingRecap = undefined;
    draftingRecapReady = false;
    pendingQuietGoal = undefined;
    input.placeholder = openingPlaceholder;
    if (recapDeliveryId) setRecapDelivery(undefined);
    quietSessionEnded = false;
    newChat.hidden = true;
    void updateSummary(null);
    return start(false);
  }));
  newChat.addEventListener("click", () => {
    openQuestion = resumeQuestion = "";
    void updateSummary(null);
    quietSessionEnded = false;
    pendingQuietGoal = undefined;
    draftingRecap = undefined;
    draftingRecapReady = false;
    input.placeholder = openingPlaceholder;
    newChat.hidden = true;
    transcript.replaceChildren();
    status.textContent = "";
    setBusy(false);
    input.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message) return;
    void run(async () => {
      if (recapDeliveryId) {
        await emailRecap(message);
        if (draftingRecap && !recapDeliveryId) {
          if (status.textContent.includes("sent")) showMessage("ai", "Thanks for talking with me. Take care.", true);
          draftingRecap = undefined;
          draftingRecapReady = false;
          quietSessionEnded = true;
        }
        if (quietSessionEnded && !recapDeliveryId) newChat.hidden = false;
        return;
      }
      if (quietSessionEnded) return;
      if (quietReplyTimer) return;
      if (draftingRecap) {
        await advanceDraftingRecap(message);
        return;
      }
      if (!session && !pendingQuietGoal && !resumeQuestion) {
        if (/\barchitectural drafting\b/i.test(message) && /\bsan diego\b/i.test(message) &&
            !/\b(?:online.only|fully online|in.person only|hybrid only)\b/i.test(message)) {
          draftingRecap = { goal: message };
        } else {
          pendingQuietGoal = message;
        }
        showMessage("user", message, true);
        showMessage("ai", careerCheckIn, true);
        input.value = "";
        input.placeholder = "Share what you’d like, or type “skip” to continue.";
        input.focus();
        return;
      }
      if (!session) await start(true);
      if (!session) return;
      const outgoing = resumeQuestion ? `Continuing after a disconnect. Previous question: ${resumeQuestion}\nMy reply: ${message}` : pendingQuietGoal ? `${pendingQuietGoal}\n\nMy career stage and strength (or skip): ${message}` : message;
      if (quietMode) {
        status.textContent = "Waiting for Pierce…";
        quietReplyTimer = setTimeout(() => {
          quietReplyTimer = undefined;
          if (!input.value) input.value = message;
          status.textContent = "Pierce hasn’t replied yet. You can try sending your message again.";
        }, 25000);
      }
      try {
        lastQuietReply = undefined;
        session.sendUserMessage(outgoing);
        resumeQuestion = "";
        newChat.hidden = true;
      } catch (error) {
        clearTimeout(quietReplyTimer);
        quietReplyTimer = undefined;
        throw error;
      }
      input.placeholder = openingPlaceholder;
      if (quietMode) showMessage("user", message, true);
      input.value = "";
    });
  });
}
