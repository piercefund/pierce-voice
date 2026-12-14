import assert from "node:assert/strict";
import test from "node:test";
import { findRecapLink, quietRouting } from "../public/pierce-quiet-routing.js";

const staging = "https://pierce-voice-cloudflare-staging.piercefund.workers.dev";
const live = "https://voice.pierce.fund";
const deliveryId = "91828d9f-9537-4a62-99fc-249d589dc777";
const recap = (origin) => `${origin}/recap-email.html#${deliveryId}`;

test("pins the staging website at the WebSocket handshake, never on production", () => {
  const agentId = "agent_test";
  const cfg = quietRouting(staging, agentId);
  const url = new URL(cfg.sessionOptions.signedUrl);
  assert.equal(cfg.sessionOptions.connectionType, "websocket");
  assert.equal(cfg.recapOrigin, staging);
  assert.equal(url.origin, "wss://api.elevenlabs.io");
  assert.equal(url.pathname, "/v1/convai/conversation");
  assert.equal(url.searchParams.get("agent_id"), agentId);
  assert.equal(url.searchParams.get("branch_id"), "agtbrch_5301m928jvkde0fbh5sp0y5m8dgp");
  assert.deepEqual(quietRouting(live, agentId), { sessionOptions: {}, recapOrigin: live });
});

test("renders a recap control only for the expected recap origin", () => {
  assert.deepEqual(findRecapLink(`Use [this](${recap(staging)}).`, staging), {
    url: recap(staging), deliveryId,
  });
  assert.equal(findRecapLink(recap(live), staging), undefined);
  assert.equal(findRecapLink(recap(staging), live), undefined);
  assert.equal(findRecapLink(recap(`${staging}.example.com`), staging), undefined);
  assert.deepEqual(findRecapLink(recap(live), live), { url: recap(live), deliveryId });
});
