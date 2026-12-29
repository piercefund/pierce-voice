# Pierce Voice Task 6 — verification status

## December 12, 2026 — Task 6 reopened

[Issue 12](https://github.com/piercefund/pierce-camp-ops/issues/12) supersedes the December 8 completion assessment. All tests used fictional career details. Times below are UTC.

### December 12 evening — four staging follow-ups (Pacific time)

Staging version `b9ef094b-b283-404e-a487-25a3c471f484` matched the isolated build. All 87 Cloudflare tests passed. Production was unchanged in this round.

- Voice Mode initially heard peers.fund. After correction the first send attempt returned 403 with preparation occurring after confirmation. The revised flow asks for an address after preparation. A synthetic spoken guest explicitly requested preparation, spelled the address and confirmed the correct readback. The sender returned 200 and one pastry-chef recap arrived at voice@pierce.fund at 8:02 PM. Physical microphone and unscripted speech remain untested.
- Quiet Mode accepted the bakery guest's answer after declining email and storage and returned a relevant practice sentence. The browser test did not force a network outage.
- New anonymous summaries offer a backup key. A fictional key restored a code in the staging browser with the expected length and hash prefix. Automated tests verified deletion using a restored code. No additional live record was deleted. Older summaries still require the original code. Losing both keys prevents recovery.
- The phone cleanup test crossed 24 hours with a simulated clock. The staging R2 one-day rule was active. A one-time read-only check is scheduled for December 13 at 7:49:10 PM Pacific for the original library recap delivery file. Actual expiry remains pending.

### December 12 evening — Quiet Mode staging verification

Staging Worker `2e48d63a-d5e9-4931-8f6d-f01b6b58a4f8` received 100% of staging traffic. Its downloaded JavaScript matched the isolated build. All 83 Cloudflare tests passed on that release source. The prior staging release was `b8e7ac6c-bdb5-4485-99a1-6c1134e92e54`. Production was untouched. The prototype remains uncommitted on the local branch.

The fictional guest requested a recap, reviewed it and tried saving without separate consent. The browser blocked the save and the staging R2 summary prefix was empty. After opt-in at 7:49:36 PM Pacific, the guest received a private deletion code. An invalid email was rejected. The authorized team inbox received one matching recap at 7:49:46 PM. Starting a new session cleared the prior conversation and code. After reload, the browser required explicit confirmation to delete. A wrong code failed and the saved record remained in R2.

| Stored field | Fictional value |
| --- | --- |
| Goal | Train as a library technician in San Diego with evening classes |
| Direction | Library technician |
| Strength | Organizing books |
| Challenge | Finding evening classes near the blue library |
| Recommended resource | CareerOneStop Local Training Finder |
| Next step | Check CareerOneStop for library technician programs on Monday. |

Only mode, consent timestamp and version accompanied those six fields. The saved summary contained no recipient, transcript, audio, draft or deletion code. The separate delivery object has its own lifecycle.

The guest returned after reload and deleted the fictional summary using the correct code and explicit confirmation. The website confirmed deletion and the staging R2 summary count returned to zero. The one email remained in the inbox. A separate bakery interview guest declined saving and email. Neither form appeared, and no second recap arrived. The agent asked a follow-up question but ended the session before a reply could be submitted. Review this behavior before rollout. The test did not verify 24-hour expiration, voice delivery or production readiness.

### Earlier local Quiet Mode summary prototype

The new web flow offers separate consent before sending an email recap. Guests can review the goal, strength, resource and next step, then add career direction and challenge. A missing resource stays null. The server stores a separate private record under `pierce-data/web-career-summaries/`. The deletion code is shown to the guest after saving. Keep it private. The prototype has no lost-code recovery.

The local Worker suite passed 85/85. A local Wrangler R2 simulation verified save, duplicate retry, removal of the temporary delivery, retrieval of the retained record and deletion by code. Phone cleanup tests passed with simulated storage. These checks provide no evidence of physical production deletion.

Before production, review the temporary recap lifecycle, the privacy of free-text fields and lost-code recovery. The prototype requires a prepared web recap. It does not cover voice-only sessions or guests declining recap preparation. No rollout, production storage changes or new emails in this follow-up.

### Live verified on production version 30bf930e-e6e5-4bb5-9934-8d7ffbe81f62

After five HTTP 400 responses in the library technician test, a separate reproduction showed that the Worker rejected contextual_update in conversation history. The fix accepts this history only, logs model output type and returns a validated Quiet Mode recap link directly.

The bookstore interview session received “Practice reading aloud, stay calm, ask questions.” Filtered production logs for voice.pierce.fund showed these five successful requests with zero exceptions.

| Time | Route | Result |
| --- | --- | --- |
| 21:41:09.560 | /v1/chat/completions | 200, @cf/ibm-granite/granite-4.0-h-micro text |
| 21:41:13.537 | /v1/chat/completions | 200, same model, tool request |
| 21:41:17.563 | /tools/prepare-guest-recap | 200 |
| 21:41:18.082 | /v1/chat/completions | 200, deterministic Quiet Mode form |
| 21:41:32.395 | /guest-takeaway/email | 200, one matching inbox receipt |

These time-correlated logs establish Granite output for this test. They do not establish every upstream fallback choice. Other longer staging requests and two production voice requests were canceled. The bookstore recap lacked a verified resource.

### Voice incident and deployed safeguard

At 21:45:41, the synthetic florist test submitted a recap to a misheard domain before spoken confirmation. The recipient hash matched the misheard address. Delivery is unknown. No further live sends were attempted. The test used the live agent audio connection, bypassing the physical microphone.

Staging b8e7ac6c-bdb5-4485-99a1-6c1134e92e54 and production e1ca337c-bb37-44c8-8c90-6cf9ae9e5748 both reached 100% and matched their tested JavaScript hashes. The voice tool now requires a matching recipient hash on the prepared delivery after a recognized readback and immediate affirmative reply. Proof expires after two minutes. Unrecognized wording can block a valid send. Verification used mock mail and storage, plus a live no-email staging conversation. A controlled spoken send and inbox check remain open.

Local branch camp-tasks-24-to-26, base 1985c62, uncommitted Task 6 changes. Releases used isolated prior release sources. Cloudflare suites passed 81/81 staging and 83/83 production. Five additional bundled route checks passed on each. Full checkout passed 122/123 with the pre-existing approved URL host fixture mismatch.

### Storage and retention remain open

The bookstore test created one R2 delivery object at 21:41:17.599 with expiry December 13 at the same time. No matching structured career summary was found for the bookstore, library technician or florist test. Add a separate consented web summary covering goal, direction, strengths, challenge, resource and next step, then verify retrieval and participant-requested deletion. A delivery file cannot substitute for the summary.

The per-call Durable Object applies to telephone calls. Verify that path separately and document web temporary state. Production R2 listed only a multipart abort rule. A 24-hour link expiry does not establish physical deletion. No storage policy, Camp configuration or agent settings changed.

## Earlier checks from December 7, 2026

## Verified

- The production custom LLM route returned three HTTP 400 responses at `voice.pierce.fund/v1/chat/completions` around 7:30 PM Pacific on December 4. The observed request bodies were approximately 16.7–17.1 KB, below the route’s 128 KB body limit.
- The corresponding ElevenLabs conversation is listed as successful, lasted 1 minute 6 seconds, and has seven messages. Its transcript was removed by retention settings, so it cannot establish the exact validation failure. ElevenLabs also has no workflow configured for that agent.
- The request validator previously counted each full tool description against its 16 KB aggregate schema limit before truncating descriptions for model input. The code now truncates each approved tool description to 1,000 characters before counting, and logs only a safe validation reason when rejecting a request.
- Staging Worker `pierce-voice-cloudflare-staging` is deployed at version `53cc4790-a83d-440a-b4b8-23f4a32b13d4`.
- The user retested Voice Mode against staging on December 6. Pierce read back the email address for confirmation, the user confirmed it, and the recap arrived in the inbox. The email contains the agreed career goal, strength, next step, and verified SANDAG resource.
- Cloudflare logs for the December 6 session show the lookup, recap preparation, send-voice-recap, and email-sender calls reached the staging Worker successfully. The preview conversation metadata said `production`, but the tool request URLs in the logs were the staging Worker endpoints.
- The production Worker was updated on December 6 to version `4b7dfbdb-6e44-46f2-87ca-dbcf910f8782`. The release includes the confirmed-email readback gate and recap sender, and preserves the live `voice.pierce.fund` route. It was built from the production baseline, without the Camp or homepage changes.
- The Camp enrollment and GitHub matching flow is present in staging. Staging does not currently have `PIERCE_CAMP_GITHUB_TOKEN` or `PIERCE_CAMP_GITHUB_WEBHOOK_SECRET`, so GitHub issue creation and signed webhook matching are not yet testable there. Production has those two secret names configured, but the Camp flow has not been deployed to production or run with a live enrollment.
- The staging R2 bucket now has a one-day expiration rule for `pierce-data/guest-takeaway-deliveries/`. Camp enrollment and offer records use separate prefixes and are not covered by that rule.
- A new staging diagnostic identified the remaining 400s: the latest agent turn includes ElevenLabs' generated `notify_condition_1_met` workflow tool, which the custom LLM allowlist rejected. The code now permits only the generated `notify_condition_<number>_met` platform controls, with a regression test. It is deployed to staging version `a8ffdc87-5e4c-4eb6-8046-07fdec27658d` at 100% traffic (December 7, 2026).
- After deployment, `npm run test:custom-llm` passed all 15 tests, `npm run test:elevenlabs-tools` passed all 5, `npm run test:cloudflare` passed all 43, and `node --test test/cloudflare-camp.test.mjs` passed all 5 Camp tests. The live staging deployment is confirmed, but a new Voice Mode session has not yet verified that the `unapproved_tool` 400s stopped. No new voice retest has yet been run against production.
- Google Cloud fallback remains available. Twilio voice settings were not changed.

## Still blocked

- Cloudflare’s historical request event records the route, status, body size, and timing, but not the validator’s specific rejection reason. The production version that handled the requests predates safe-reason logging, so the exact rejection reason is unconfirmed. The description-cap fix is a likely cause correction, not yet a reproduced diagnosis.
- A Quiet Mode session started from the staging page still used the ElevenLabs agent configured with production model/tool URLs. That run is not an isolated staging test and is not counted as Task 6 verification. It returned no verified project-management program, then showed an email-entry flow without an explicit email-consent step. No address was entered and no recap was sent.
- The December 6 staging Voice Mode retest verified recap preparation, spoken address readback, explicit address confirmation, and successful email delivery. Production still needs a fresh end-to-end voice retest.
- Quiet Mode consent handling and structured-only persistence have not all been verified in an isolated staging session. The one-day expiration rule is now configured for unsent recaps, but the physical deletion behavior has not been verified after expiry.
- The exact cause of the December 4 production HTTP 400 responses remains unconfirmed because historical request records do not include the validator's specific rejection reason.

## Next steps

1. Run a Voice Mode session against staging and confirm generated workflow condition notifications are accepted, lookup and recap calls work, and the `unapproved_tool` 400s stop.
2. Verify the one-day R2 expiration removes an expired recap object; complete isolated Quiet Mode consent and structured-only persistence checks.
3. Add staging-only Camp GitHub credentials and configure the GitHub webhook against the staging endpoint, then test enrollment, opt-out, matching, and calendar/email notifications with fictional guests.
4. Retest the deployed production Voice Mode flow after staging verification. Keep Camp out of production until its staging workflow and privacy checks pass; keep Google Cloud available until Task 6 verification is complete.

Task 6 remains **in progress**. The voice email-confirmation fix is in production and the generated-tool allowlist fix is deployed to staging. The staging Voice Mode retest, Quiet Mode, persistence, R2 expiry behavior, and Camp staging verification remain open.

## December 7 follow-up: staging website Quiet Mode

- The published ElevenLabs staging branch passed a spoken Voice Mode retest and its recap was verified in the test inbox. Main traffic was unchanged.
- Website Quiet Mode now pins the staging hostname to the staging ElevenLabs branch, accepts only staging recap links there, and renders completed streamed text responses. Deployed to staging Worker version `d6ed0502-fd9e-443d-9f18-cabb708b1891`; production was not deployed.
- Verified general website Quiet Mode end to end with fictional data: declining email closed the medical-assistant session without an email field; opting in showed the form for a project-management session and delivered one recap to the test inbox. Cloudflare staging traces confirmed the general request and directory lookup reached staging.
- Verified in staging preview that the unsent opt-in object held a rendered recap and expiration metadata, not the raw chat or a recipient. The one-day lifecycle rule was enabled. Physical deletion is scheduled for verification December 8 at about 8:02 PM Pacific.
- Task 6 remains open pending the physical-deletion check and the separate production end-to-end voice retest noted above.

## December 7 follow-up: Main voice retest found a staging dependency

- The live ElevenLabs Main v16 agent recognized synthetic spoken audio, waited for correction of an initially misrecognized email domain, read back the corrected test inbox, and made one successful send after explicit confirmation. Gmail showed one matching recap. Conversation: `conv_8301m97bqddkf8aahx3mm12s0n3y`.
- The ElevenLabs tool trace specifically showed `send_voice_recap` targeting the staging Workers hostname despite the conversation running on Main with the production environment. This is not a successful all-production retest. Inspect and isolate the Main and staging tool references and verify actual model/tool request URLs before another test. No production settings changed.

## December 7 follow-up: production recap routing repaired

- Published a recap-only change on ElevenLabs Main. The existing production recap preparation and sender tool IDs replace staging tool IDs in Main's attached tools and its Email a session recap procedure. The staged branch retained its existing staging tool IDs; no shared tool definitions or traffic allocation changed.
- Fresh spoken Main test `conv_1401m97c944mefnbp3304tznke08`: the agent read back the designated address, waited for confirmation, and sent exactly one recap. Live production Cloudflare logs captured one successful request each to `voice.pierce.fund/tools/prepare-guest-recap` and `voice.pierce.fund/tools/send-voice-recap`; Gmail message `1a24ec64c0eff604` confirmed delivery.
- The recap path is now production end to end. Main's LLM and resource lookup definitions still point to staging and were not changed during the recap-only release. Keep Task 6 open for the remaining environment isolation and physical deletion verification.

## December 8: staging isolation and production preflight

- Verified the exact expired fictional recap object was absent in staging R2. This confirms it was gone at the check, not the precise deletion time. The duplicate scheduled check was paused.
- Confirmed that placing branch_id in the public WebSocket handshake URL selects the published staging branch. The site's previous SDK client-message override could fall back to Main. Staging version b38a73d4-ee6c-4853-9ad2-c38a95a43bc3 now pins both modes at the handshake without changing production website routing. An isolated Quiet Mode refusal finished without an email field; the opt-in path sent one fictional recap to the team test inbox. The website's medical assistant session was recorded on task6-staging-validation v6.
- Production Worker 415556b9-a0f1-41a0-97bc-ed5a01948528 contains only the generated workflow condition allowance on the verified prior production baseline; no Camp code or homepage change was included. All 105 tests passed after correcting the test-only JSONL assertion in the release candidate.
- Main's unpublished draft points to the production custom LLM and two new production lookup tool definitions. The model connection and resource directory tested successfully; O*NET authenticated but returned service unavailable. Production lacks the ONET_API_KEY binding, which exists on staging. Do not publish Main until a production O*NET credential is available and the draft passes, then rerun a fresh spoken session and verify the logs. Keep Camp and the fallback unchanged until Task 6 is verified.

## December 8: Task 6 completed

- Installed a dedicated Pierce Voice O*NET credential as an encrypted production Worker secret; staging credentials were unchanged. Production Worker af8b3c3f-19af-4c0f-8cc0-420ff7ad40c7 is active at 100%.
- Individual production tool tests and Main's combined unpublished preview passed. Published only the production LLM and two production lookup tool references on Main v18; staging remained separate.
- Fresh spoken Main v18 conversation conv_8301m9btdapne7ssfazstbqdf6hk completed both lookups, recap consent, address readback, confirmation and the prepare/send tool sequence. One dental-assisting recap reached the designated Pierce inbox at 21:57:08 UTC (Gmail 1a257a9209b40bd2).
- Neither Pierce Camp nor Twilio settings were deployed or changed in production.
