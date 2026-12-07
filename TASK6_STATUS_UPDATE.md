# Pierce Voice Task 6 — verification status

Checked: December 7, 2026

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
- A new staging diagnostic identified the remaining 400s: the latest agent turn includes ElevenLabs' generated `notify_condition_1_met` workflow tool, which the custom LLM allowlist rejected. The code now permits only the generated `notify_condition_<number>_met` platform controls, with a regression test; this update is not yet deployed to staging.
- The focused custom LLM test suite previously passed, and the production release passed Wrangler's dry run. No new voice retest has yet been run against production.
- Google Cloud fallback remains available. Twilio voice settings were not changed.

## Still blocked

- Cloudflare’s historical request event records the route, status, body size, and timing, but not the validator’s specific rejection reason. The production version that handled the requests predates safe-reason logging, so the exact rejection reason is unconfirmed. The description-cap fix is a likely cause correction, not yet a reproduced diagnosis.
- A Quiet Mode session started from the staging page still used the ElevenLabs agent configured with production model/tool URLs. That run is not an isolated staging test and is not counted as Task 6 verification. It returned no verified project-management program, then showed an email-entry flow without an explicit email-consent step. No address was entered and no recap was sent.
- The December 6 staging Voice Mode retest verified recap preparation, spoken address readback, explicit address confirmation, and successful email delivery. Production still needs a fresh end-to-end voice retest.
- Quiet Mode consent handling and structured-only persistence have not all been verified in an isolated staging session. The one-day expiration rule is now configured for unsent recaps, but the physical deletion behavior has not been verified after expiry.
- The exact cause of the December 4 production HTTP 400 responses remains unconfirmed because historical request records do not include the validator's specific rejection reason.

## Next steps

1. Deploy the generated-condition-tool allowlist fix to staging, then confirm the `unapproved_tool` 400s stop while lookup and recap calls still work.
2. Verify the one-day R2 expiration removes an expired recap object; complete isolated Quiet Mode consent and structured-only persistence checks.
3. Add staging-only Camp GitHub credentials and configure the GitHub webhook against the staging endpoint, then test enrollment, opt-out, matching, and calendar/email notifications with fictional guests.
4. Retest the deployed production Voice Mode flow after staging verification. Keep Camp out of production until its staging workflow and privacy checks pass; keep Google Cloud available until Task 6 verification is complete.

Task 6 remains **in progress**. The voice email-confirmation fix is in production; the generated-tool allowlist update still needs staging verification, and Quiet Mode, persistence, R2 expiry behavior, and Camp staging verification remain open.
