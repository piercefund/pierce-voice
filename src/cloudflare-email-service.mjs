import { googleConfigured, sendGmail } from "./cloudflare-google-api.mjs";

const RECAP_FROM = "recap@mail.pierce.fund";

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function textToHtml(text) {
  return `<div style="font-family:Arial,sans-serif;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(text)}</div>`;
}

export function emailSendingConfigured(env) {
  return Boolean(env?.EMAIL && typeof env.EMAIL.send === "function");
}

export function recapEmailConfigured(env) {
  return emailSendingConfigured(env) || googleConfigured(env);
}

export async function sendPierceRecapEmail(env, { to, subject, body, html, allowFallbackOnError = true } = {}) {
  if (!emailSendingConfigured(env) && googleConfigured(env)) {
    const fallback = await sendGmail(env, { to, subject, body, html });
    return { messageId: String(fallback.id || ""), provider: "google_fallback" };
  }
  if (!emailSendingConfigured(env)) {
    const error = new Error("Cloudflare Email Sending is not configured.");
    error.code = "email_sending_not_configured";
    throw error;
  }

  const text = String(body || "");
  try {
    const result = await env.EMAIL.send({
      from: { email: RECAP_FROM, name: "Pierce" },
      to,
      subject,
      text,
      html: html || textToHtml(text)
    });
    return { messageId: result.messageId || "", provider: "cloudflare" };
  } catch (error) {
    if (!allowFallbackOnError || !googleConfigured(env)) throw error;
    const fallback = await sendGmail(env, { to, subject, body, html });
    return { messageId: String(fallback.id || ""), provider: "google_fallback" };
  }
}
