const stagingOrigin = "https://pierce-voice-cloudflare-staging.piercefund.workers.dev";
const stagingBranch = "agtbrch_5301m928jvkde0fbh5sp0y5m8dgp";
const productionOrigin = "https://voice.pierce.fund";

// ElevenLabs selects the branch at the WebSocket handshake, before client overrides.
export function quietRouting(origin, agentId) {
  return origin === stagingOrigin
    ? { sessionOptions: {
        connectionType: "websocket",
        signedUrl: `wss://api.elevenlabs.io/v1/convai/conversation?${new URLSearchParams({ agent_id: agentId, branch_id: stagingBranch })}`,
      }, recapOrigin: stagingOrigin }
    : { sessionOptions: {}, recapOrigin: productionOrigin };
}

export function findRecapLink(message, expectedOrigin) {
  const links = message.matchAll(/https:\/\/[a-z\d.-]+(?::\d+)?\/recap-email\.html#[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi);
  for (const [url] of links) {
    const parsed = new URL(url);
    if (parsed.origin === expectedOrigin) {
      return { url, deliveryId: parsed.hash.slice(1) };
    }
  }
  return undefined;
}
