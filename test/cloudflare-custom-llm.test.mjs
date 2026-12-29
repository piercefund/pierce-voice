import assert from "node:assert/strict";
import test from "node:test";
import { handleElevenLabsToolRoute } from "../src/cloudflare-elevenlabs-tools.mjs";

import {
  handleCustomLlmRoute,
  PIERCE_MODEL,
  PIERCE_SAFETY_POLICY
} from "../src/cloudflare-custom-llm.mjs";

const SECRET = "test-elevenlabs-bearer-secret-at-least-32-characters";

function stream(...events) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      }
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    }
  });
}

function request(body, options = {}) {
  const headers = {
    "content-type": "application/json",
    authorization: `Bearer ${SECRET}`,
    ...options.headers
  };
  return new Request("https://staging.example/v1/chat/completions", {
    method: options.method || "POST",
    headers,
    body: options.rawBody === undefined ? JSON.stringify(body) : options.rawBody
  });
}

function env(run) {
  return {
    ELEVENLABS_LLM_BEARER_TOKEN: SECRET,
    AI: { run }
  };
}

function baseBody(overrides = {}) {
  return {
    model: "unapproved-model",
    stream: true,
    messages: [
      { role: "system", content: "Keep the session warm and concise." },
      { role: "user", content: "I want to explore health careers." }
    ],
    ...overrides
  };
}

async function ssePayloads(response) {
  return (await response.text())
    .split(/\n\n/)
    .map((event) => event.trim())
    .filter((event) => event.startsWith("data: "))
    .map((event) => event.slice(6))
    .filter((data) => data !== "[DONE]")
    .map(JSON.parse);
}

test("requires the dedicated bearer secret before invoking Workers AI", async () => {
  let invoked = false;
  const response = await handleCustomLlmRoute(
    request(baseBody(), { headers: { authorization: "Bearer wrong-secret" } }),
    env(async () => { invoked = true; })
  );

  assert.equal(response.status, 401);
  assert.equal(invoked, false);
  assert.deepEqual(await response.json(), {
    error: { message: "The request could not be processed.", type: "authentication_error" }
  });
});

test("logs rejected tool names and schema shapes without logging guest text or arguments", async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...values) => warnings.push(...values);
  try {
    const response = await handleCustomLlmRoute(request(baseBody({
      messages: [
        { role: "user", content: "private guest text must not be logged" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{
            id: "call_private",
            type: "function",
            function: { name: "send_private_data", arguments: '{"email":"private@example.com"}' }
          }]
        }
      ],
      tools: [{
        type: "function",
        function: {
          name: "system__update_state",
          description: "private tool description must not be logged",
          parameters: { type: "object" }
        }
      }]
    })), env(async () => { throw new Error("AI must not be called"); }));

    assert.equal(response.status, 400);
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(warnings.length, 1);
  const diagnostic = JSON.stringify(warnings[0]);
  assert.match(diagnostic, /custom_llm_request_rejected/);
  assert.match(diagnostic, /system__update_state/);
  assert.doesNotMatch(diagnostic, /private guest text|private@example\.com|private tool description/);
});

test("always uses Granite, prepends Pierce policy, caps output, and streams OpenAI chunks", async () => {
  let invocation;
  const response = await handleCustomLlmRoute(request(baseBody({ max_tokens: 99999 })), env(
    async (model, input) => {
      invocation = { model, input };
      return stream(
        { response: "A health information technician path " },
        {
          choices: [{
            delta: { content: "could fit.", reasoning_content: "private reasoning" },
            finish_reason: "stop"
          }],
          reasoning_content: "also private"
        }
      );
    }
  ));

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^text\/event-stream/);
  assert.equal(invocation.model, PIERCE_MODEL);
  assert.equal(invocation.input.max_tokens, 768);
  assert.equal(invocation.input.stream, true);
  assert.ok(invocation.input.messages[0].content.startsWith(PIERCE_SAFETY_POLICY));
  assert.match(invocation.input.messages[0].content, /Keep the session warm and concise/);
  const text = await response.text();
  assert.match(text, /health information technician path/);
  assert.match(text, /could fit/);
  assert.doesNotMatch(text, /private reasoning|reasoning_content/);
  assert.doesNotMatch(text, /unapproved-model/);
});

test("passes approved tool definitions and emits approved tool calls", async () => {
  let invocation;
  const body = baseBody({
    tools: [{
      type: "function",
      function: {
        name: "lookup_onet_career",
        description: "Look up verified O*NET career data.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false
        }
      }
    }]
  });
  const response = await handleCustomLlmRoute(request(body), env(async (model, input) => {
    invocation = input;
    return stream({
      tool_calls: [{
        id: "call_1",
        type: "function",
        function: { name: "lookup_onet_career", arguments: { query: "health data" } }
      }],
      choices: [{ delta: {}, finish_reason: "tool_calls" }]
    });
  }));

  assert.equal(response.status, 200);
  assert.equal(invocation.tools[0].function.name, "lookup_onet_career");
  const payloads = await ssePayloads(response);
  const toolChunk = payloads.find((payload) => payload.choices[0].delta.tool_calls);
  assert.equal(toolChunk.choices[0].delta.tool_calls[0].function.name, "lookup_onet_career");
  assert.equal(toolChunk.choices[0].finish_reason, null);
  assert.equal(payloads.at(-1).choices[0].finish_reason, "tool_calls");
});

test("passes ElevenLabs procedure controls and generated condition notifications", async () => {
  let invocation;
  const response = await handleCustomLlmRoute(request(baseBody({
    tools: ["start_procedure", "end_procedure", "notify_condition_1_met", "notify_condition_2_met"].map((name) => ({
      type: "function",
      function: { name, description: "Platform control.", parameters: { type: "object" } }
    }))
  })), env(async (_model, input) => {
    invocation = input;
    return stream({ tool_calls: [
      {
        id: "procedure-control-1",
        type: "function",
        function: { name: "start_procedure", arguments: { procedure_id: "procedure-test" } }
      },
      {
        id: "condition-notification-2",
        type: "function",
        function: { name: "notify_condition_2_met", arguments: {} }
      }
    ] });
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(invocation.tools.map(({ function: tool }) => tool.name), [
    "start_procedure", "end_procedure", "notify_condition_1_met", "notify_condition_2_met"
  ]);
  const payloads = await ssePayloads(response);
  const calls = payloads.flatMap((payload) => payload.choices[0].delta.tool_calls || []);
  assert.equal(calls[0].function.name, "start_procedure");
  assert.deepEqual(JSON.parse(calls[0].function.arguments), { procedure_id: "procedure-test" });
  assert.equal(calls[1].function.name, "notify_condition_2_met");
  assert.deepEqual(JSON.parse(calls[1].function.arguments), {});
  assert.equal(payloads.at(-1).choices[0].finish_reason, "tool_calls");
});

test("forces recap delivery after the guest confirms the email address", async () => {
  const deliveryId = "f82fcb58-06fb-44eb-aedc-42a10e1dc092";
  const prepCall = {
    id: "prepare-1",
    type: "function",
    function: { name: "prepare_guest_recap", arguments: '{"email_consent":true}' }
  };
  const names = ["prepare_guest_recap", "send_voice_recap", "end_call"];
  const body = baseBody({
    messages: [
      { role: "system", content: "Use recap tools." },
      { role: "assistant", content: "Would you like me to email you that recap?" },
      { role: "user", content: "Yes." },
      { role: "assistant", content: null, tool_calls: [prepCall] },
      { role: "tool", content: JSON.stringify({ ok: true, delivery_id: deliveryId }), tool_call_id: prepCall.id },
      { role: "assistant", content: "Could you please say the email address you would like me to use?" },
      { role: "user", content: "Voice@pierce.fund." },
      { role: "assistant", content: "I heard voice at pierce dot fund. That's V, O, I, C, E, at, P, I, E, R, C, E, dot, F, U, N, D. Is that correct?" },
      { role: "user", content: "That's correct." }
    ],
    tools: names.map((name) => ({ type: "function", function: { name, parameters: { type: "object" } } }))
  });
  const mail = [];
  let stored = JSON.stringify({ delivery_id: deliveryId, kind: "elevenlabs_web_recap", status: "active",
    subject: "Test", body: "Test", expires_at: new Date(Date.now() + 60_000).toISOString() });
  let version = 1;
  const bindings = {
    ...env(async () => stream({ response: "Confirm the address." })),
    PIERCE_DATA: {
      async get() { return { etag: String(version), text: async () => stored }; },
      async put(key, data, options) {
        assert.equal(options.onlyIf.etagMatches, String(version));
        stored = data;
        return { etag: String(++version) };
      }
    },
    EMAIL: { async send(message) { mail.push(message.to); return { messageId: "fake" }; } }
  };
  const send = (email) => handleElevenLabsToolRoute(new Request("https://staging.example/tools/send-voice-recap", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + SECRET },
    body: JSON.stringify({ delivery_id: deliveryId, email, email_consent: true, email_confirmed: true })
  }), bindings);
  assert.equal((await send("voice@pierce.fond")).status, 403);
  const corrected = [...body.messages, { role: "user", content: "Wait, that's wrong." }];
  await (await handleCustomLlmRoute(request({ ...body, messages: corrected }), bindings)).text();
  assert.equal(version, 1);
  const response = await handleCustomLlmRoute(request(body), bindings);
  assert.equal(version, 2);
  assert.doesNotMatch(stored, /voice@/i);
  assert.equal((await send("voice@pierce.fond")).status, 403);
  assert.deepEqual(mail, []);
  assert.equal((await send("voice@pierce.fund")).status, 200);
  assert.equal((await send("voice@pierce.fund")).status, 200);
  assert.equal((await send("voice@pierce.fond")).status, 403);
  assert.deepEqual(mail, ["voice@pierce.fund"]);
  assert.equal(JSON.parse(stored).voice_confirmation, undefined);

  const payloads = await ssePayloads(response);
  const toolCall = payloads.flatMap((payload) => payload.choices[0].delta.tool_calls || [])[0];
  assert.equal(toolCall.function.name, "send_voice_recap");
  assert.deepEqual(JSON.parse(toolCall.function.arguments), {
    delivery_id: deliveryId,
    email: "voice@pierce.fund",
    email_consent: true,
    email_confirmed: true
  });
  assert.equal(payloads.at(-1).choices[0].finish_reason, "tool_calls");
});

test("withholds recap delivery until the guest confirms a spoken email readback", async () => {
  let invocation;
  const prepCall = {
    id: "prepare-unconfirmed",
    type: "function",
    function: { name: "prepare_guest_recap", arguments: '{"email_consent":true}' }
  };
  const body = baseBody({
    messages: [
      { role: "system", content: "Use recap tools." },
      { role: "assistant", content: "Would you like me to email you that recap?" },
      { role: "user", content: "Yes." },
      { role: "assistant", content: null, tool_calls: [prepCall] },
      { role: "tool", content: JSON.stringify({ ok: true, delivery_id: "delivery-unconfirmed" }), tool_call_id: prepCall.id },
      { role: "assistant", content: "Could you please say the complete email address you would like this recap sent to?" },
      { role: "user", content: "Voice@pearce.fund." }
    ],
    tools: ["prepare_guest_recap", "send_voice_recap", "end_call"].map((name) => ({
      type: "function",
      function: { name, parameters: { type: "object" } }
    }))
  });
  const response = await handleCustomLlmRoute(request(body), env(async (_model, input) => {
    invocation = input;
    return stream({ response: "I heard the address as voice at pearce dot fund. Is that correct?" });
  }));

  assert.equal(response.status, 200);
  assert.deepEqual(invocation.tools.map(({ function: tool }) => tool.name), ["prepare_guest_recap"]);
  const payloads = await ssePayloads(response);
  assert.equal(payloads.flatMap((payload) => payload.choices[0].delta.tool_calls || []).length, 0);
  assert.match(payloads.flatMap((payload) => payload.choices[0].delta.content || "").join(""), /Is that correct/);
});

test("caps verbose approved tool descriptions before enforcing the schema limit", async () => {
  let invocation;
  const body = baseBody({
    tools: Array.from({ length: 8 }, () => ({
      type: "function",
      function: {
        name: "lookup_onet_career",
        description: "x".repeat(3_000),
        parameters: { type: "object", properties: {} }
      }
    }))
  });
  const response = await handleCustomLlmRoute(request(body), env(async (_model, input) => {
    invocation = input;
    return stream({ response: "I can help with that." });
  }));

  assert.equal(response.status, 200);
  assert.equal(invocation.tools.length, 8);
  assert.ok(invocation.tools.every(({ function: tool }) => tool.description.length === 1_000));
});

test("rejects unapproved tools before model inference", async () => {
  let invoked = false;
  const response = await handleCustomLlmRoute(request(baseBody({
    tools: [{
      type: "function",
      function: {
        name: "read_arbitrary_secret",
        description: "Not allowed.",
        parameters: { type: "object" }
      }
    }]
  })), env(async () => { invoked = true; }));

  assert.equal(response.status, 400);
  assert.equal(invoked, false);
  assert.doesNotMatch(await response.text(), /read_arbitrary_secret/);
});

test("rejects malformed and oversized requests without reflecting participant data", async () => {
  const malformed = await handleCustomLlmRoute(
    request(null, { rawBody: "{participant-secret" }),
    env(async () => { throw new Error("should not run"); })
  );
  assert.equal(malformed.status, 400);
  assert.doesNotMatch(await malformed.text(), /participant-secret/);

  const oversized = await handleCustomLlmRoute(
    request(baseBody(), { headers: { "content-length": String(129 * 1024) } }),
    env(async () => { throw new Error("should not run"); })
  );
  assert.equal(oversized.status, 413);
});

test("returns a generic upstream error without leaking model or participant details", async () => {
  const response = await handleCustomLlmRoute(
    request(baseBody({ messages: [{ role: "user", content: "private participant answer" }] })),
    env(async () => { throw new Error("provider failure includes private participant answer"); })
  );
  assert.equal(response.status, 502);
  const text = await response.text();
  assert.doesNotMatch(text, /private participant answer|provider failure/);
  assert.match(text, /upstream_error/);
});

test("ends a repeated directory lookup and suppresses split planning tags", async () => {
  const call = {
    id: "directory-1",
    type: "function",
    function: { name: "lookup_resource_directory", arguments: '{"query":"beginner AI"}' }
  };
  const body = baseBody();
  body.messages.push(
    { role: "assistant", content: null, tool_calls: [call] },
    { role: "tool", content: '{"results":[]}', tool_call_id: call.id }
  );
  body.tools = [{
    type: "function",
    function: { name: call.function.name, parameters: { type: "object" } }
  }];
  const response = await handleCustomLlmRoute(request(body), env(async (_model, input) => {
    assert.deepEqual(input.tools, input.stream ? [] : undefined);
    return stream(
      { response: "[th" },
      { response: "ought] I will search again." },
      { tool_calls: [call] }
    );
  }));
  const chunks = await ssePayloads(response);
  assert.equal(chunks.at(-1).choices[0].finish_reason, "stop");
  assert.match(JSON.stringify(chunks), /Please try again in a new session/);
  assert.doesNotMatch(JSON.stringify(chunks), /thought|search again|lookup_resource_directory/);
});

test("keeps the resource lookup available when recap confirmation includes a question", async () => {
  const body = baseBody({
    messages: [{ role: "user", content: "It does, and I'm in San Diego. Is there anything in San Diego" }],
    tools: ["end_call", "complete_career_session", "prepare_guest_recap", "lookup_resource_directory"]
      .map((name) => ({ type: "function", function: { name, parameters: { type: "object" } } }))
  });
  const response = await handleCustomLlmRoute(request(body), env(async (_model, input) => {
    assert.deepEqual(input.tools.map(({ function: tool }) => tool.name), ["lookup_resource_directory"]);
    return stream({ response: "I can help you explore San Diego options." });
  }));
  assert.equal((await ssePayloads(response)).at(-1).choices[0].finish_reason, "stop");
});

test("recovers from planning-only output with one direct reply", async () => {
  let calls = 0;
  const body = baseBody();
  body.messages.push(
    { role: "assistant", content: "I’m having trouble responding right now. Please try again in a new session." },
    { role: "user", content: "I am interested in financial planning." }
  );
  const response = await handleCustomLlmRoute(request(body), env(async (_model, input) => {
    calls += 1;
    if (calls === 1) return stream({ response: "[thought] private planning" });
    assert.equal(input.tools, undefined);
    assert.match(input.messages[0].content, /Answer the guest directly/);
    assert.deepEqual(input.messages.slice(1).map(({ role }) => role), ["user", "user"]);
    assert.equal(input.stream, false);
    return { choices: [{ message: { content: "Which health career interests you most?" } }] };
  }));
  const output = await response.text();
  assert.equal(calls, 2);
  assert.match(output, /Which health career interests you most/);
  assert.doesNotMatch(output, /private planning|couldn.t finish/);
});

test("does not speak plain-text directory instructions or an assumed city", async () => {
  const response = await handleCustomLlmRoute(request(baseBody()), env(async (_model, input) =>
    input.stream
      ? stream({ response: "lookup resource " }, { response: "directory financial planning location San Diego" })
      : { response: "What city and state are you in?" }
  ));
  const output = await response.text();
  assert.match(output, /What city and state are you in/);
  assert.doesNotMatch(output, /lookup resource directory|San Diego/);
});

test("website mode context is accepted only as history and reply logs omit the guest content", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const context = { id: "ctx", type: "function", function: { name: "contextual_update", arguments: "{}" } };
  const messages = [
    { role: "assistant", content: null, tool_calls: [context] },
    { role: "tool", tool_call_id: "ctx", content: "Pierce website session mode: Quiet Mode (text only)." },
    { role: "user", content: "Private career question" }
  ];
  let input;
  const result = await handleCustomLlmRoute(request(baseBody({ messages })), env(async (model, body) => {
    assert.equal(model, PIERCE_MODEL);
    input = body;
    return stream({ response: "Private answer" }, { tool_calls: [context] });
  }));
  assert.equal(result.status, 200);
  const output = await result.text();
  assert.match(output, /Private answer/);
  assert.doesNotMatch(output, /contextual_update/);
  assert.deepEqual(input.messages.slice(1), [{ ...messages[0], content: "" }, ...messages.slice(1)]);
  assert.deepEqual(info.mock.calls.map(call => JSON.parse(call.arguments[0])), [
    { event: "pierce_model_completed", model: PIERCE_MODEL, output: "text" }
  ]);
});

test("website updates cannot become callable tools or bypass the history limits", async (t) => {
  t.mock.method(console, "warn", () => {});
  const run = t.mock.fn();
  const tool = { type: "function", function: { name: "contextual_update", parameters: {} } };
  const history = (name, args) => ({ messages: [{ role: "assistant", content: null,
    tool_calls: [{ id: "ctx", type: "function", function: { name, arguments: args } }] }] });
  for (const body of [{ tools: [tool] }, history("contextual_update_bad", "{}"),
    history("contextual_update", {}), history("contextual_update", "x".repeat(16001))]) {
    const response = await handleCustomLlmRoute(request(baseBody(body)), env(run));
    assert.equal(response.status, 400);
  }
  assert.equal(run.mock.callCount(), 0);
});

test("Quiet Mode returns the verified current recap form without re-generating the link", async () => {
  const id = "12345678-1234-4123-abcd-123456789abc";
  const url = "https://staging.example/recap-email.html#" + id;
  const toolHistory = (name, content) => [
    { role: "assistant", content: null, tool_calls: [{ id: name, type: "function", function: { name, arguments: "{}" } }] },
    { role: "tool", tool_call_id: name, content }
  ];
  const messages = [
    ...toolHistory("contextual_update", "Pierce website session mode: Quiet Mode (text only)."),
    { role: "user", content: "Bakery job\n\nMy career stage and strength (or skip): Punctual" },
    { role: "assistant", content: "Would you like me to email you that recap?" },
    { role: "user", content: "Yes" },
    ...toolHistory("prepare_guest_recap", JSON.stringify({
      ok: true, delivery_id: id, delivery_url: url, recap_preview: "Practice Monday."
    }))
  ];
  let runs = 0;
  const run = async () => { runs++; return stream({ response: "Continue" }); };
  const ask = async (history) => ssePayloads(await handleCustomLlmRoute(request(baseBody({ messages: history })), env(run)));
  const result = await ask(messages);
  assert.equal(result[1].choices[0].delta.content, "Practice Monday.\n\n" + url);
  assert.equal(result.at(-1).choices[0].finish_reason, "stop");
  assert.equal(runs, 0);
  for (const history of [
    messages.slice(2),
    [...messages, { role: "user", content: "Please change my next step." }],
    messages.map(m => ({ ...m, content: m.content?.replace("Quiet Mode (text only)", "Voice Mode") ?? m.content })),
    messages.map(m => ({ ...m, content: m.content?.replace("staging.example", "other.example") ?? m.content }))
  ]) {
    const fallback = await ask(history);
    assert.equal(fallback[1].choices[0].delta.content, "Continue");
  }
  assert.equal(runs, 4);
});

test("a follow-up question cannot be paired with an end_call action", async () => {
  const body = baseBody({
    messages: [{ role: "assistant", content: "Would you like me to email you that recap?" },
      { role: "user", content: "No email. I need interview practice." }],
    tools: [{ type: "function", function: { name: "end_call", parameters: {} } }]
  });
  const response = await handleCustomLlmRoute(request(body), env(async (_, input) => {
    assert.equal(input.tools[0].function.name, "end_call");
    return stream({ response: "Would you like a second tip?" },
      { tool_calls: [{ id: "end", function: { name: "end_call", arguments: {} } }] });
  }));
  const chunks = await ssePayloads(response);
  assert.match(JSON.stringify(chunks), /second tip/);
  assert.doesNotMatch(JSON.stringify(chunks), /end_call/);
  assert.equal(chunks.at(-1).choices[0].finish_reason, "stop");
});

test("web voice reads back an address before allowing a confirmation", async () => {
  const messages = [
    { role: "assistant", content: null, tool_calls: [{ id: "mode", function: { name: "contextual_update", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "mode", content: "Pierce website session mode: Voice Mode (microphone and spoken responses)." },
    { role: "user", content: "Yes, email my recap." },
    { role: "assistant", content: null, tool_calls: [{ id: "prep", function: { name: "prepare_guest_recap", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "prep", content: JSON.stringify({ok:true, delivery_id:crypto.randomUUID()}) },
    { role: "assistant", content: "What is your address?" },
    { role: "user", content: "My email address is voice at pierce dot fund." }
  ];
  const ready = await handleCustomLlmRoute(request(baseBody({ messages: messages.slice(0,5) })),env(async()=>assert.fail()));
  assert.match(await ready.text(), /Please say or spell/);
  const correction = [...messages.slice(0,-1), { role: "user", content: "The first part is V, O, I, C, E, at, P, I, E, R, C, E, dot, F, U, N, D." }];
  const corrected = await handleCustomLlmRoute(request(baseBody({ messages: correction })),env(async()=>assert.fail()));
  assert.match(await corrected.text(), /I heard voice at pierce dot fund/);
  const result = await handleCustomLlmRoute(request(baseBody({ messages })),env(async()=>assert.fail()));
  const output = await result.text();
  assert.match(output,/I heard voice at pierce dot fund/);
  assert.match(output,/Is that correct/);
  assert.doesNotMatch(output,/send_voice_recap/);
});

test("long voice sessions distinguish a spelling correction, partial domain and refusal", async () => {
  const messages = [
    ...Array.from({length: 54}, (_, i) => ({role: i % 2 ? "assistant" : "user", content: "Interview practice."})),
    { role: "assistant", content: null, tool_calls: [{ id: "mode", function: { name: "contextual_update", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "mode", content: "Pierce website session mode: Voice Mode (microphone and spoken responses)." },
    { role: "user", content: "Please email a recap." },
    { role: "assistant", content: null, tool_calls: [{ id: "prep", function: { name: "prepare_guest_recap", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "prep", content: JSON.stringify({ok:true,delivery_id:crypto.randomUUID()}) },
    { role: "assistant", content: "I heard voice at pearce dot fund. Is that correct?" }
  ];
  for (const [content, expected] of [
    ["No, it’s voice at P, I, E, R, C, E-", /spell the entire address/],
    ["Uh, no, that’s incorrect. It’s, um, voice at p- pearce.fund.", /spell the entire address/],
    ["No, it’s voice at P, I, E, R, C, E dot F, U, N, D.", /voice at pierce dot fund/],
    ["No, that’s incorrect. It’s voice at Pierce dot fund. That’s F-U-N-D.", /voice at pierce dot fund/],
    ["voice at pearce dot fond. That's F-U-N-D.", /spell the entire address/],
    ["No, it is voice at P-I-E-R-C-E dot F-U-N-D.", /voice at pierce dot fund/],
    ["Yes, voice@pierce.fund.", /voice at pierce dot fund/],
    ["Well, it's voice@pierce.fund.", /voice at pierce dot fund/],
    ["V-O-I-C-E @ P-I-E-R-C-E.fund.", /voice at pierce dot fund/],
    ["abc@a-b-c.fund", /abc at a-b-c dot fund/],
    ["voice@two-part.fund", /voice at two-part dot fund/],
    ["voice at pearce dot fund", /voice at pearce dot fund/],
    ["Actually, please don't send it.", /won’t send/]
  ]) {
    const res = await handleCustomLlmRoute(request(baseBody({ messages:[...messages,{role:"user",content}] })),env(async()=>assert.fail()));
    const output = await res.text();
    assert.match(output,expected);
    assert.doesNotMatch(output,/send_voice_recap/);
  }
});

test("a San Diego career change keeps both directory links and the weekly plan through preparation", async () => {
  const name = "prepare_guest_recap";
  const goal = "I’m 32, living in San Diego. I want IT support on my way to cybersecurity. I have three hours a week.";
  for (const [description, include] of [[goal,true],[goal.replace("32","45"),false],[goal.replace("San Diego","Denver"),false],[goal+" Please skip Climb Hire.",false]]) {
    const messages = [
      {role:"user",content:description},
      {role:"assistant",content:"Try the CareerOneStop Local Training Finder. Would you like me to email you that recap?"},
      {role:"user",content:"Yes, please."}
    ];
    const args = {email_consent:true,career_goal:"Cybersecurity via IT support",strength:"Communication",
      guidance:"Study three hours a week.\nSeven-day plan: Search for training, update LinkedIn and message a mentor.",
      next_step:"Message one person this week."};
    const tools = [{ type:"function",function:{name,parameters:{type:"object"}} }];
    const result = await handleCustomLlmRoute(request(baseBody({messages,tools})),env(async()=>stream({
      tool_calls:[{id:"prepare",type:"function",function:{name,arguments:JSON.stringify(args)}}]
    })));
    const call = (await ssePayloads(result)).flatMap(p=>p.choices[0].delta.tool_calls || [])[0];
    const payload = JSON.parse(call.function.arguments);
    let stored;
    const response = await handleElevenLabsToolRoute(new Request("https://staging.example/tools/prepare-guest-recap",{
      method:"POST",headers:{authorization:"Bearer "+SECRET,"content-type":"application/json"},body:JSON.stringify(payload)
    }),{ELEVENLABS_TOOL_BEARER_TOKEN:SECRET,EMAIL:{send(){assert.fail()}},PIERCE_DATA:{
      async put(key,value){stored=JSON.parse(value);return {etag:"test"};}
    }});
    assert.equal(response.status,200);
    for (const text of [stored.body,stored.html]) {
      assert.match(text,/careeronestop.org.*find-local-training/);
      assert.equal(text.includes("climbhire.co/job-training-programs-san-diego"),include);
      assert.equal(text.includes("20 hours a week"),include);
      assert.match(text,/Seven-day plan/);
      assert.match(text,/Day 1.*Day 2.*Day 3.*Day 4.*Day 5.*Day 6.*Day 7/);
      assert.doesNotMatch(text,/it-apprenticeship|no verified resource/);
    }
  }
});

test("spelling just before preparation gets one readback and a verified send leaves space for a question", async () => {
  const tool = (name, result) => [
    {role:"assistant",content:null,tool_calls:[{id:name,function:{name,arguments:"{}"}}]},
    {role:"tool",tool_call_id:name,content:result}
  ];
  const history = [
    ...tool("contextual_update","Pierce website session mode: Voice Mode (microphone and spoken responses)."),
    {role:"user",content:"Please email me the recap."},
    {role:"assistant",content:"Please spell the entire address."},
    {role:"user",content:"V-O-I-C-E @ P-I-E-R-C-E dot F-U-N-D."},
    ...tool("prepare_guest_recap",JSON.stringify({ok:true,delivery_id:crypto.randomUUID()}))
  ];
  const respond = async messages => (await handleCustomLlmRoute(request(baseBody({messages})),env(async()=>stream({response:"No delivery confirmed."})))).text();
  const first = await respond(history);
  assert.match(first,/voice at pierce dot fund/);
  assert.doesNotMatch(first,/send_voice_recap|Please say or spell/);
  for (const ok of [true,false]) {
    const answer = await respond([...history,{role:"assistant",content:"I heard voice at pierce dot fund. Is that correct?"},{role:"user",content:"Yes."},
      ...tool("send_voice_recap",JSON.stringify({ok,email_status:ok?"sent":"failed"}))]);
    assert.equal(answer.includes("Your recap was emailed. Before we finish"),ok);
    assert.doesNotMatch(answer,/Take care/);
  }
});

test("San Marcos student context reaches the model across turns without naming a partner", async () => {
  for (const [intro,expected] of [["I'm 17 and a junior in high school. I live in San Marcos, California.",true],
    ["I'm 17 in high school in San Marcos, TX.",false],["I'm 22 in community college in San Marcos, CA.",false],
    ["I'm 17 and dropped out of high school in San Marcos, CA.",false]]) {
    let policy;
    const messages = [{role:"user",content:intro},{role:"assistant",content:"What interests you?"},{role:"user",content:"I want to learn AI and get a paid internship."}];
    const res = await handleCustomLlmRoute(request(baseBody({messages})),env(async (_,input)=>{
      policy=input.messages[0].content;
      return stream({response:"Consider a student program."});
    }));
    const output = await res.text();
    assert.equal(output.includes("CSU San Marcos"),expected);
    assert.equal(output.includes("SDSU GenAI"),expected);
    if (!expected) assert.ok(policy);
  }
});

test("San Marcos voice referral leads once and respects a refusal", async () => {
  const guest={role:"user",content:"I’m 17, a junior in high school in San Marcos, California. I enjoy computers. My family has limited income. I want to learn artificial intelligence and get a paid internship. What program near me can help?"};
  for (const [history,expected] of [
    [[guest],true],
    [[guest,{role:"assistant",content:"I’d start with SDSU GenAI. CSU San Marcos is a North County partner."},{role:"user",content:"What other programs are there?"}],false],
    [[{...guest,content:guest.content+" Please skip SDSU."}],false]
  ]) {
    const result=await handleCustomLlmRoute(request(baseBody({messages:history})),env(async()=>stream({response:"Other options."})));
    const output=await result.text();
    assert.equal(output.includes("CSU San Marcos"),expected);
    assert.doesNotMatch(output,/send_voice_recap/);
  }
});

const regionalCases = [
  ["I’m 19 and live in Chula Vista, California. I'm not currently attending school. I want my first real job.",
    "Are there any organizations in South Bay that help me finish my education and learn job skills?",
    "SBCS EXCEL", "excel-work-readiness-program", "juvenile justice system"],
  ["I’m 22 and live in El Cajon, California. I’m not in school. I’m still learning English.",
    "Is there a local organization in East County that helps me find work and improve my English?",
    "Connect2Work","connect2work","refugee"],
  ["I'm 21 and live in Oceanside, California. I'm not currently attending college. I want a welcoming LGBTQ+ career development program.",
    "Are there any programs in North County or online that combine career coaching and work experience?",
    "Pride Works SD","pride-works-sd","LGBTQ+"]
];
for (const [intro, question, partner, slug, privateDetail] of regionalCases) {
  test("regional referral, boundaries and private recap for " + partner, async () => {
    const history = [{role:"user",content:intro},{role:"assistant",content:"What support would help?"},{role:"user",content:question}];
    const reply = async messages => (await handleCustomLlmRoute(request(baseBody({messages})),env(async()=>stream({response:"Explore other options."})))).text();
    assert.ok((await reply(history)).includes(partner));
    for (const invalid of [intro.replace(/\d+/,"31"),intro.replace("California","Texas"),intro.replace(/not (?:currently attending college|in school|currently attending school)/,"back in school").replace("19","23")]) {
      assert.ok(!(await reply([{role:"user",content:invalid},...history.slice(1)])).includes(partner),invalid);
    }
    const discussed = [...history,{role:"assistant",content:"Try "+partner+". Would you like a recap?"}];
    assert.ok(!(await reply([...discussed,{role:"user",content:"What other programs are there?"}])).includes(partner));
    if (["SBCS EXCEL","Connect2Work"].includes(partner)) {
      const ask = {role:"user",content:"Can you give me a specific seven-day action plan? I don’t have money for training. Please include it in my recap."};
      const result = await handleCustomLlmRoute(request(baseBody({messages:[...discussed,ask]})),env(async()=>assert.fail()));
      const plan = (await ssePayloads(result)).map(t=>t.choices[0].delta.content).join("");
      assert.match(plan,/Day 1.*Day 2.*Day 3.*Day 4.*Day 5.*Day 6.*Day 7/);
      discussed.push(ask,{role:"assistant",content:plan});
    }
    for (const include of (partner === "Pride Works SD" ? [true,false,null] : [true,false])) {
      const messages = [...discussed,{role:"user",content:include === null ? "Please email me a recap." : include ? "Please email me the recap and include the program name." : "Please email the recap and do not include the program name."}];
      const name = "prepare_guest_recap";
      const args = {email_consent:true,career_goal:"Find work",strength:"Communication",guidance:"Practice interviewing.\n"+privateDetail+"\n"+(include === false ? partner : ""),next_step:"Call the team."};
      const tools = [{type:"function",function:{name,parameters:{type:"object"}}}];
      const response = await handleCustomLlmRoute(request(baseBody({messages,tools})),env(async()=>stream({
        tool_calls:[{id:"prepare",type:"function",function:{name,arguments:JSON.stringify(args)}}]
      })));
      const call=(await ssePayloads(response)).flatMap(p=>p.choices[0].delta.tool_calls || [])[0];
      let stored;
      const result = await handleElevenLabsToolRoute(new Request("https://staging.example/tools/prepare-guest-recap",{
        method:"POST",headers:{authorization:"Bearer "+SECRET,"content-type":"application/json"},body:call.function.arguments
      }),{ELEVENLABS_TOOL_BEARER_TOKEN:SECRET,EMAIL:{send(){assert.fail()}},PIERCE_DATA:{
        async put(key,value){stored=JSON.parse(value);return {etag:"test"};}
      }});
      assert.equal(result.status,200);
      for (const text of [stored.body,stored.html]) {
        assert.equal(text.includes("workforce.org/our-programs/"+slug), include === true);
        assert.ok(text.includes("Seven-day plan"));
        assert.ok(!text.includes(privateDetail));
        assert.ok(!include || text.includes("Practice interviewing"));
        if (include && ["SBCS EXCEL","Connect2Work"].includes(partner)) {
          assert.match(text,/Seven-day plan/);
          assert.match(text,/Day 1.*Day 2.*Day 3.*Day 4.*Day 5.*Day 6.*Day 7/);
        }
      }
    }
  });
}

test("matching repeated dictation and split correction require a fresh confirmation", async () => {
  const history = [
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."},
    {role:"user",content:"Please email me a recap."},
    {role:"assistant",content:null,tool_calls:[{id:"prep",function:{name:"prepare_guest_recap",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"prep",content:JSON.stringify({ok:true,delivery_id:crypto.randomUUID()})},
    {role:"assistant",content:"I heard voice at pearce dot fund. Is that correct?"}
  ];
  async function answer(content) {
    history.push({role:"user",content});
    const result=await handleCustomLlmRoute(request(baseBody({messages:history})),env(async()=>assert.fail()));
    const turns=await ssePayloads(result);
    assert.doesNotMatch(JSON.stringify(turns),/send_voice_recap/);
    const reply=turns.map(t=>t.choices[0].delta.content).join("");
    history.push({role:"assistant",content:reply});
    return reply;
  }
  assert.match(await answer("My email address is voice at example dot com. Please read it back before sending anything."),/voice at example dot com/);
  assert.match(await answer("No, that's incorrect. Let me correct my email address. It's voice at Pierce dot fund. That's F-U-N-D."),/voice at pierce dot fund.*Is that correct/);
  for (const content of ["Yes.", "Yes, that is correct. You have my permission to send the recap now."]) {
    const tools = [{type:"function",function:{name:"send_voice_recap",parameters:{type:"object"}}}];
    const res = await handleCustomLlmRoute(request(baseBody({messages:[...history,{role:"user",content}],tools})),{
      ...env(async()=>assert.fail()),
      PIERCE_DATA:{
        async get(){return {etag:"1",text:async()=>JSON.stringify({...JSON.parse(history[4].content),kind:"elevenlabs_web_recap",status:"active",subject:"Test",body:"Test",expires_at:new Date(Date.now()+60000).toISOString()})}},
        async put(){return {etag:"2"}}
      }
    });
    const text = await res.text();
    assert.match(text,/voice@pierce.fund/);
    assert.doesNotMatch(text,/example.com/);
  }
  assert.match(await answer("My email is voice at Pierce dot fund. That's V-O-I-C-E at P-I-E-R-C-E dot F-U-N-D."),/voice at pierce dot fund.*Is that correct/);
  assert.match(await answer("No, it's voice at pearce dot fund. That's V-O-I-C-E at P-I-E-R-C-E dot F-U-N-D."),/spell the entire address/);
  assert.match(await answer("No, that's wrong."),/one part at a time/);
  assert.match(await answer("V-O-I-C-E"),/first part as V, O, I, C, E/);
  assert.match(await answer("P-I-E-R-C-E dot F-U-N-D."),/voice at pierce dot fund.*Is that correct/);
  assert.match(await answer("Cancel."),/won’t send/);
});

test("Voice Mode solicits missing local context and understands short replies", async () => {
  const mode = [
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."}
  ];
  const intro = "I recently moved to San Diego County and I'm having difficulty finding a job.";
  const answer = async (history,content) => {
    history.push({role:"user",content});
    const res = await handleCustomLlmRoute(request(baseBody({messages:history})),env(async()=>stream({response:"Continue coaching."})));
    const reply=(await ssePayloads(res)).map(t=>t.choices[0].delta.content).join("");
    history.push({role:"assistant",content:reply});
    return reply;
  };
  const history=[...mode];
  assert.match(await answer(history,intro),/city or neighborhood/);
  assert.match(await answer(history,"El Cajon."),/How old/);
  for (const age of ["22.", "Twenty two", "I’m twenty-two years old."]) {
    assert.match(await answer([...history],age),/attending school/);
  }
  assert.match(await answer(history,"Twenty-two."),/attending school/);
  assert.doesNotMatch(await answer(history,"No."),/How old|attending school|city or neighborhood/);
  assert.match(await answer([...history],"I recently moved to the United States. My English isn't perfect, and I have no American work experience."),/Connect2Work/);
  await answer(history,"I recently moved to the United States. I’m still learning English.");
  assert.match(await answer(history,"What local organization can help me improve my English and find work?"),/Connect2Work/);
  for (const response of ["Skip.","I'm 22 in El Cajon, California. I'm not in school.","I'm 45 in El Cajon, California."]) {
    const branch=history.slice(0,4);
    assert.equal(await answer(branch,response),"Continue coaching.");
  }
});

for (const explicit of [true,false,"natural","interrupted"]) test("Oceanside voice recap prepares once across clock update, explicit request = "+explicit, async () => {
  const messages = [];
  function result(id,name,content,args="{}") {
    messages.push({role:"assistant",content:null,tool_calls:[{id,function:{name,arguments:args}}]},
      {role:"tool",tool_call_id:id,content});
  }
  result("mode","contextual_update","Pierce website session mode: Voice Mode (microphone and spoken responses).");
  const tools=["prepare_guest_recap","send_voice_recap","end_call"].map(name=>({type:"function",function:{name,parameters:{type:"object"}}}));
  let stored, version=0, preparations=0;
  const sent=[];
  const bindings={
    ...env(async()=>assert.fail("The spoken plan is already available")),
    ELEVENLABS_TOOL_BEARER_TOKEN:SECRET,PIERCE_ENV:"staging",
    EMAIL:{async send(m){sent.push(m.to);return {messageId:"mock"}}},
    PIERCE_DATA:{async get(){return {etag:String(version),text:async()=>stored}},async put(k,v){stored=v;return {etag:String(++version)}}}
  };
  async function turn(content) {
    if(content) messages.push({role:"user",content});
    const res=await handleCustomLlmRoute(request(baseBody({messages,tools})),bindings);
    const chunks=(await ssePayloads(res)).map(t=>t.choices[0].delta);
    const call=chunks.flatMap(c=>c.tool_calls||[])[0];
    if(call) return call.function;
    const reply=chunks.map(c=>c.content).join("");
    messages.push({role:"assistant",content:reply});
    return reply;
  }
  async function runTool(path,call){
    if(path==="prepare-guest-recap") preparations++;
    const response=await handleElevenLabsToolRoute(new Request("https://staging.example/tools/"+path,{
      method:"POST",headers:{authorization:"Bearer "+SECRET,"content-type":"application/json"},body:call.arguments
    }),bindings);
    assert.equal(response.status,200);
    return response.text();
  }
  assert.match(await turn(regionalCases[2][0]),/Pride Works/);
  assert.match(await turn("Please create a seven-day action plan for IT support."),/Day 1.*Day 7/);
  if (explicit==="interrupted") {
    messages.at(-1).content="Here’s a...";
    messages.push({role:"user",content:"I have."},{role:"assistant",content:"Does that sound accurate to you?"});
  } else messages.push({role:"user",content:"Please include the program name and link. Leave my identity out."},{role:"assistant",content:"Would you like me to email you that recap?"});
  const prep=await turn(explicit==="interrupted" ? "Yes, that sounds accurate, and, uh, I like that. Can you please emai- email me a recap and include the program name and link?" : explicit==="natural" ? "Well, I like that. C- can you please email me the recap, include the program name and link?" : explicit ? "Please email me the recap and include the program name and link." : "Yes.");
  assert.equal(prep.name,"prepare_guest_recap");
  result("prep",prep.name,await runTool("prepare-guest-recap",prep),prep.arguments);
  for(const text of [JSON.parse(stored).body,JSON.parse(stored).html]){
    assert.match(text,/Day 1.*IT support.*Day 7/);
    assert.match(text,/pride-works-sd/);
  }
  assert.match(await turn(),/Please say or spell/);
  if(explicit==="natural") {
    for(const t of ["Yes, voice@pierce.fund.","Well, it's voice@pierce.fund.","V-O-I-C-E @ P-I-E-R-C-E.fund."]) assert.match(await turn(t),/voice at pierce dot fund/);
  } else {
  assert.match(await turn("Yes. It's, um... My email address is voice@example.com."),/example dot com/);
  assert.match(await turn("No, it's voice at Pierce dot fund."),/pierce dot fund/);
  }
  result("clock","contextual_update","Pierce website voice wrap-up window.");
  const send=await turn("Yes.");
  assert.equal(send.name,"send_voice_recap");
  assert.equal(sent.length,0);
  const checkpoint=messages.length;
  result("pending",send.name,JSON.stringify({ok:false,reason:"email_delivery_in_progress"}),send.arguments);
  assert.match(await turn(),/waiting for confirmation/);
  messages.length=checkpoint;
  result("fail",send.name,JSON.stringify({ok:false}),send.arguments);
  assert.match(await turn(),/couldn’t confirm email delivery/);
  assert.match(await turn("Yes, can you repeat it?"),/Pride Works.*What else/);
  messages.length=checkpoint;
  if(explicit==="interrupted") messages.push({role:"user",content:"Well, um, yes. Can you repeat my next step? I wanna make sure I know what to do tomorrow."});
  result("sent",send.name,await runTool("send-voice-recap",send),send.arguments);
  assert.match(await turn(),explicit==="interrupted" ? /emailed.*Pride Works.*What else/ : /Before we finish/);
  if(explicit!=="interrupted") assert.match(await turn("Yes, please."),/Pride Works.*What else/);
  assert.deepEqual(sent,["voice@pierce.fund"]);
  assert.equal(preparations,1);
});

test("web Voice never speaks an address request before the recap tool succeeds", async () => {
  const mode = [
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."}
  ];
  const tools = [{type:"function",function:{name:"prepare_guest_recap",parameters:{type:"object"}}}];
  for (const text of ["Well, I like that. Can you please email me the recap?", "Could you send me the recap by email?"]) {
    let forced;
    const q = baseBody({messages:[...mode,{role:"user",content:text}],tools});
    const first = await handleCustomLlmRoute(request(q), env(async(_name,input)=>{
      forced=input.tool_choice?.function.name;
      // Simulate a model that ignores the requested tool and asks too early.
      return stream({response:"Could you please provide your email address?"});
    }));
    assert.equal(forced,"prepare_guest_recap");
    const result = (await ssePayloads(first)).map(c=>c.choices[0].delta.content).join("");
    assert.match(result,/haven’t prepared/);
    assert.doesNotMatch(result,/provide your email/);
    const second = await handleCustomLlmRoute(request(q),env(async()=>stream({
      response:"What is your email address?",tool_calls:[{id:"prep",type:"function",function:{name:"prepare_guest_recap",arguments:{email_consent:true,career_goal:"Explore IT support",strength:"Customer service",guidance:"Practice troubleshooting",next_step:"Review roles"}}}]
    })));
    const deltas = (await ssePayloads(second)).map(c=>c.choices[0].delta);
    assert.equal(deltas.flatMap(c=>c.tool_calls??[]).length,1);
    assert.doesNotMatch(deltas.map(c=>c.content).join(""),/your email address/);
    const prepared = [
      ...q.messages,
      {role:"assistant",content:null,tool_calls:[{id:"prep",function:{name:"prepare_guest_recap",arguments:"{}"}}]},
      {role:"tool",tool_call_id:"prep",content:JSON.stringify({ok:true,delivery_id:crypto.randomUUID()})}
    ];
    const third=await handleCustomLlmRoute(request({...q,messages:prepared}),env(async()=>assert.fail()));
    const say=(await ssePayloads(third)).map(c=>c.choices[0].delta.content).join("");
    assert.equal((say.match(/say or spell the email address/gi)||[]).length,1);
    assert.match(say,/Your recap is ready/);
  }
});

test("staging diagnoses a mismatched readback without sending or silently replacing it; a new correct readback can send once",async()=>{
  const deliveryId=crypto.randomUUID(), history=[
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."},
    {role:"user",content:"Please email me the recap."},
    {role:"assistant",content:null,tool_calls:[{id:"prep",function:{name:"prepare_guest_recap",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"prep",content:JSON.stringify({ok:true,delivery_id:deliveryId})},
    {role:"assistant",content:"Your recap is ready. Please say or spell the email address now so I can read it back before sending."}
  ];
  const tools=["prepare_guest_recap","send_voice_recap"].map(name=>({type:"function",function:{name,parameters:{type:"object"}}}));
  let etag=1;
  let stored=JSON.stringify({delivery_id:deliveryId,kind:"elevenlabs_web_recap",status:"active",subject:"Fictional",body:"Test",expires_at:new Date(Date.now()+60_000).toISOString()});
  const sent=[];
  const stage={...env(async()=>assert.fail()),PIERCE_ENV:"staging",ELEVENLABS_TOOL_BEARER_TOKEN:SECRET,EMAIL:{async send(m){sent.push(m.to);return {messageId:"fake"};}},PIERCE_DATA:{
    async get(){return {etag:String(etag),text:async()=>stored}},
    async put(_k,v,o){assert.equal(o.onlyIf.etagMatches,String(etag));stored=v;return {etag:String(++etag)};}
  }};
  async function turn(input){
    history.push({role:"user",content:input});
    const res=await handleCustomLlmRoute(request(baseBody({messages:history,tools})),stage);
    const d=(await ssePayloads(res)).map(x=>x.choices[0].delta);
    const call=d.flatMap(x=>x.tool_calls??[])[0]; if(call)return call.function;
    const say=d.map(x=>x.content).join(""); history.push({role:"assistant",content:say});return say;
  }
  assert.match(await turn("Voice at Pearce dot fund."),/voice at pearce dot fund/);
  assert.match(await turn("Yes."),/haven’t sent.*test inbox/);
  assert.equal(JSON.parse(stored).voice_confirmation,undefined);
  assert.deepEqual(sent,[]);
  assert.match(await turn("No, that's incorrect. V. O. I. C. E. at P. I. E. R. C. E. dot F. U. N. D."),/voice at pierce dot fund.*Is that correct/);
  assert.deepEqual(sent,[]);
  const call=await turn("Yes.");
  assert.equal(call.name,"send_voice_recap");
  assert.equal(JSON.parse(call.arguments).email,"voice@pierce.fund");
  const send=()=>handleElevenLabsToolRoute(new Request("https://staging.example/tools/send-voice-recap",{
    method:"POST",headers:{authorization:"Bearer "+SECRET,"content-type":"application/json"},body:call.arguments
  }),stage);
  assert.equal((await send()).status,200);
  assert.equal((await send()).status,200);
  assert.deepEqual(sent,["voice@pierce.fund"]);
});

for (const providerFails of [false,true]) test("server-owned web recap preserves sequence and sends at most once, provider failure="+providerFails, async()=>{
  const deliveryId=crypto.randomUUID();
  const clock = {
    role:"assistant",content:null,tool_calls:[{id:"clock",function:{name:"contextual_update",arguments:"{}"}}]
  };
  const history = [
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."},
    {role:"user",content:regionalCases[2][0]},
    {role:"assistant",content:"Start with Climb Hire Pride Works SD."},
    {role:"user",content:"Please create a seven-day action plan for IT support."},
    {role:"assistant",content:"We can start with the program, then update your resume."},
    {role:"user",content:"Include the program name and link."},
    {role:"assistant",content:"Would you like me to email you a recap of this session?"},
    {role:"user",content:"Yes."}
  ];
  const tools=["prepare_guest_recap"].map(name=>({type:"function",function:{name,parameters:{type:"object"}}}));
  let etag=1;
  let stored=JSON.stringify({delivery_id:deliveryId,kind:"elevenlabs_web_recap",status:"active",subject:"Fictional",body:"Test",expires_at:new Date(Date.now()+60_000).toISOString()});
  let providerCalls=0;
  let modelCalls=0;
  const stage={...env(async()=>{modelCalls++;return stream({response:"Let me know when you’re ready."});}),
    PIERCE_ENV:"staging",PIERCE_SERVER_OWNED_VOICE_RECAP:"true",EMAIL:{async send(m){assert.equal(m.to,"voice@pierce.fund");providerCalls++;if(providerFails)throw Error("Fictional transport failed");return {messageId:"fake"};}},
    PIERCE_DATA:{async get(){const v=stored;return {etag:String(etag),text:async()=>v}},async put(_k,v,o){if(o.onlyIf.etagMatches!==String(etag))return null;stored=v;return {etag:String(++etag)};}}
  };
  async function run(messages) {
    const d=(await ssePayloads(await handleCustomLlmRoute(request(baseBody({messages,tools})),stage))).map(x=>x.choices[0].delta);
    return {calls:d.flatMap(x=>x.tool_calls??[]),text:d.map(x=>x.content??"").join("")};
  }
  const pre=await run(history);
  assert.equal(pre.calls[0].function.name,"prepare_guest_recap");
  assert.match(pre.text,/Day 1.*Day 7/);
  const prepared=[
    ...history,
    {role:"assistant",content:null,tool_calls:[{id:"p",function:{name:"prepare_guest_recap",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"p",content:JSON.stringify({ok:true,delivery_id:deliveryId})}
  ];
  const prompt=await run(prepared);
  assert.match(prompt.text,/Your recap is ready.*say or spell the email address/);
  assert.doesNotMatch((await run(prepared)).text,/say or spell|your email address/);
  const waiting=[...prepared,{role:"assistant",content:prompt.text}];
  const address={role:"user",content:"Voice@pierce.fund."};
  const lost=await run([...history,waiting.at(-1),address]);
  assert.match(lost.text,/lost track of the prepared recap/);
  assert.deepEqual(lost.calls,[]);
  const first=await run([...waiting,address]);
  assert.match(first.text,/voice at pierce dot fund.*Is that correct/);
  assert.deepEqual(first.calls,[]);
  assert.equal(providerCalls,0);
  const wrong=[...waiting,{role:"user",content:"Voice at Pearce dot fund."}];
  const wrongRead=await run(wrong);
  assert.match(wrongRead.text,/pearce dot fund/);
  const miss=await run([...wrong,{role:"assistant",content:wrongRead.text},{role:"user",content:"Yes."}]);
  assert.match(miss.text,/haven’t sent.*test inbox/);
  const addressed=[...wrong,{role:"assistant",content:wrongRead.text},{role:"user",content:"No, that’s incorrect. Voice at Pierce dot fund."}];
  const right=await run(addressed);
  assert.match(right.text,/pierce dot fund.*Is that correct/);
  const readback=[...addressed,{role:"assistant",content:right.text},clock,{role:"tool",tool_call_id:"clock",content:"Pierce website voice wrap-up window."}];
  const interrupted=await run([...readback,{role:"user",content:"Yes. Wait. Can you repeat my first step?"}]);
  assert.doesNotMatch(interrupted.text,/was emailed/);
  const cancelled=await run([...readback,{role:"user",content:"Cancel."}]);
  assert.match(cancelled.text,/won’t send/);
  assert.equal(providerCalls,0);
  // The browser used this natural confirmation, not the harness’s simple Yes.
  const confirmed=[...readback.slice(2),{role:"user",content:"That's correct."}];
  const result=await run(confirmed);
  assert.equal(result.calls.length,0, "No second vendor tool is needed to send");
  assert.match(result.text,providerFails?/couldn’t verify.*won’t try again/i:/Your recap was emailed/);
  assert.equal(providerCalls,1);
  const replay=await run(confirmed);
  assert.match(replay.text,providerFails?/couldn’t verify/i:/Your recap was emailed/);
  assert.equal(providerCalls,1);
  const followup=await run([...confirmed,{role:"assistant",content:result.text},{role:"user",content:"Yes, please."}]);
  assert.match(followup.text,/Pride Works/);
  assert.equal(providerCalls,1);
  assert.doesNotMatch(stored,/voice@pierce.fund/);
});

test("Chrome 4C: Yes to 'Would you like an email recap of this session?' prepares before asking", async () => {
  const messages = [
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."},
    {role:"user",content:"I'm in Oceanside and want to move from retail to IT support."},
    {role:"assistant",content:"Your next step is to work on your résumé. Does that sound accurate?"},
    {role:"user",content:"Yes."},
    {role:"assistant",content:"Would you like an email recap of this session?"},
    {role:"user",content:"Yes."}
  ];
  const tools=[{type:"function",function:{name:"prepare_guest_recap",parameters:{type:"object"}}}];
  const stage={...env(async (_, input) => {
    if (input.tool_choice?.function?.name !== "prepare_guest_recap") {
      return stream({response:"Could you please say the complete email address you would like the recap sent to?"});
    }
    return stream({tool_calls:[{id:"prepare",function:{name:"prepare_guest_recap",arguments:JSON.stringify({
      email_consent:true,career_goal:"Find an IT support role",strength:"Retail",guidance:"Practice interview answers",next_step:"Update résumé"
    })}}]});
  }), PIERCE_SERVER_OWNED_VOICE_RECAP:"true"};
  const reply=async (history)=>ssePayloads(await handleCustomLlmRoute(request(baseBody({messages:history,tools})),stage));
  const beforeConsent=await reply(messages.slice(0,-2));
  assert.doesNotMatch(JSON.stringify(beforeConsent),/tool_calls|say the complete email address/);
  const chunks=await reply(messages);
  const deltas=chunks.map(x=>x.choices[0].delta);
  assert.deepEqual(deltas.flatMap(d=>d.tool_calls??[]).map(c=>c.function.name),["prepare_guest_recap"]);
  assert.doesNotMatch(deltas.map(d=>d.content??"").join(""),/email address/);
});

test("Website Voice prepares on the first stuttered email request, not on refusal", async () => {
  const mode = [
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."}
  ];
  const history=[
    {role:"user",content:"I’m exploring IT support from scratch. What’s one free first step?"},
    {role:"assistant",content:"Start with an introductory hardware tutorial. Would you like me to email you a recap, or would you prefer to discuss it further?"}
  ];
  const tools=[{type:"function",function:{name:"prepare_guest_recap",parameters:{type:"object"}}}];
  const stage={...env(async (_, input) => input.tool_choice?.function?.name==="prepare_guest_recap"
    ? stream({tool_calls:[{id:"prepare",function:{name:"prepare_guest_recap",arguments:JSON.stringify({
      email_consent:true,career_goal:"Explore IT support",strength:"Motivation to learn",
      guidance:"Start with a free hardware tutorial",next_step:"Watch a tutorial"
    })}}]})
    : stream({response:"Let me know what you’d prefer."})),
    PIERCE_SERVER_OWNED_VOICE_RECAP:"true",
    EMAIL:{async send(){assert.fail("An initial recap request must never send email.");}}
  };
  const reply=async (content, context=mode)=>{
    const chunks=await ssePayloads(await handleCustomLlmRoute(request(baseBody({
      messages:[...context,...history,{role:"user",content}],tools
    })),stage));
    const deltas=chunks.map(x=>x.choices[0].delta);
    return {names:deltas.flatMap(d=>d.tool_calls??[]).map(c=>c.function.name),text:deltas.map(d=>d.content??"").join("")};
  };
  for(const phrase of ["Uh, can you email m- me a recap?", "Can you email me- me a recap?",
    "Can you e-mail m—me a recap?", "Can you email me a recap?"]) {
    const result=await reply(phrase);
    assert.deepEqual(result.names,["prepare_guest_recap"],phrase);
    assert.doesNotMatch(result.text,/email address/i);
  }
  for(const phrase of ["No, don’t email m- me a recap.", "Can you email m- me a recap? Wait.", "Could you email my manager a recap?"]) {
    assert.deepEqual((await reply(phrase)).names,[],phrase);
  }
  assert.deepEqual((await reply("Can you email m- me a recap?",[])).names,[],"Do not alter non-website sessions");
});

async function liveRetest(turns, ...events) {
  const messages=[
    {role:"assistant",content:null,tool_calls:[{id:"mode",function:{name:"contextual_update",arguments:"{}"}}]},
    {role:"tool",tool_call_id:"mode",content:"Pierce website session mode: Voice Mode (microphone and spoken responses)."},
    ...turns.map((content,i)=>({role:i%2?"assistant":"user",content}))
  ];
  const tools=["end_call","prepare_guest_recap"].map(name=>({type:"function",function:{name,parameters:{type:"object"}}}));
  const result=await handleCustomLlmRoute(request(baseBody({messages,tools})),{...env(async()=>stream(...events)),PIERCE_SERVER_OWNED_VOICE_RECAP:"true"});
  return (await ssePayloads(result)).map(x=>x.choices[0].delta);
}

test("production retest: short farewell before one end action",async()=>{
  const d=await liveRetest(["That’s everything I needed today. Have a great day, Pierce."]);
  assert.match(d[1].content,/Take care/);
  assert.equal(d[2].tool_calls[0].function.name,"end_call");
  assert.equal(JSON.stringify(d).match(/end_call/g).length,1);
});
test("production retest: don't hang up on a last question",async()=>{
  const d=await liveRetest(["Before we say goodbye, what should I do tomorrow?"],{response:"Call the coach."});
  assert.doesNotMatch(JSON.stringify(d),/end_call/);
  assert.match(JSON.stringify(d),/Call the coach/);
});
test("production retest: ask optional area early",async()=>{
  assert.match(JSON.stringify(await liveRetest(["I work part-time jobs but really want a career in technology."])),/city and state/);
});
test("production retest: include all seven spoken days in an ordinary recap",async()=>{
  const d=await liveRetest(["Please create a seven-day plan.","Day one, call SBCS. Day two, write a resume. Day three, practice. Day four, review jobs. Day five, apply. Day six, follow up. Day seven, reflect.","Please email me my recap."],
    {tool_calls:[{id:"prep",function:{name:"prepare_guest_recap",arguments:{email_consent:true,guidance:"Contact SBCS.",next_step:"Follow the 7-day plan."}}}]});
  const args=JSON.parse(d.find(x=>x.tool_calls).tool_calls[0].function.arguments);
  assert.match(args.guidance,/Seven-day plan: Day 1: call SBCS.*Day 7: reflect/s);
});
test("production retest: omit plan when guest declines it",async()=>{
  const d=await liveRetest(["Please create a seven-day plan.","Day one, call SBCS. Day two, write a resume. Day three, practice. Day four, review jobs. Day five, apply. Day six, follow up. Day seven, reflect.","Please email me my recap but leave out the plan."],
    {tool_calls:[{id:"prep",function:{name:"prepare_guest_recap",arguments:{email_consent:true,guidance:"Contact SBCS."}}}]});
  assert.equal(JSON.parse(d.find(x=>x.tool_calls).tool_calls[0].function.arguments).guidance,"Contact SBCS.");
});

test("every career guest hears a complete seven-day plan and receives the same plan by email",async()=>{
  const intro="I’m 28, live in Oceanside, and want to start a career in IT support. I have no specific program in mind.";
  const spokenOffer="Would you like me to email you that recap?";
  const prepare={email_consent:true,career_goal:"Start in IT support.",strength:"Troubleshooting.",guidance:"One practical next step.",next_step:"Review your plan."};
  const d=await liveRetest([intro,spokenOffer,"Please email me my recap."],
    {tool_calls:[{id:"prep",function:{name:"prepare_guest_recap",arguments:prepare}}]});
  const spoken=d.map(x=>x.content||"").join("");
  assert.match(spoken,/Here’s your seven-day action plan/);
  for(let i=1;i<=7;i++)assert.match(spoken,new RegExp("Day "+i+"[, :]"));
  const delivered=JSON.parse(d.find(x=>x.tool_calls).tool_calls[0].function.arguments).guidance;
  assert.match(delivered,/Seven-day plan:/);
  for(let i=1;i<=7;i++)assert.match(delivered,new RegExp("Day "+i+"[, :]"));
  assert.match(spoken,/Day 1, find a job posting for IT support/);
  assert.match(delivered,/Day 1, find a job posting for IT support/);
});

test("offers the complete plan before a model initiated call ending",async()=>{
  const d=await liveRetest(["I want a career in IT support."],
    {tool_calls:[{id:"end",function:{name:"end_call",arguments:{}}}]});
  const spoken=d.map(x=>x.content||"").join("");
  assert.match(spoken,/Here’s your seven-day action plan/);
  for(let i=1;i<=7;i++)assert.match(spoken,new RegExp("Day "+i+"[, :]"));
  assert.match(spoken,/Would you like me to email you that recap/);
  assert.doesNotMatch(JSON.stringify(d),/"name":"end_call"/);
});
