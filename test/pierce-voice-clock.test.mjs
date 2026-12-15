import test from "node:test";
import assert from "node:assert/strict";
import { startVoiceClock } from "../public/pierce-voice-clock.js";

test("voice reminders occur once at 15, 16, 19 and 19:30 and stop after disconnect", t => {
  t.mock.timers.enable({apis:["setTimeout","Date"]});
  const events = [];
  const start = () => startVoiceClock(seconds => events.push(seconds));
  const stop = start();
  t.mock.timers.tick(899999);
  assert.deepEqual(events, []);
  t.mock.timers.tick(1);
  t.mock.timers.tick(60000);
  t.mock.timers.tick(180000);
  t.mock.timers.tick(30000);
  assert.deepEqual(events,[900,960,1140,1170]);
  stop();
  start()();
  t.mock.timers.tick(1200000);
  assert.equal(events.length,4);
});
