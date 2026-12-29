// The staging agent owns the spoken warning and hard limit. Never simulate
// guest input to trigger a reminder or interrupt an address confirmation.
export function startVoiceClock(notify, now = Date.now) {
  const started = now();
  const phases = [
    [900, "About five minutes left. What would you like to cover before we wrap up?"],
    [960, "About four minutes left. Let’s review your next step and any recap you’d like."],
    [1140, "One minute left. Let’s finish any corrections now."],
    [1170, "Thank you for talking with Pierce. Our session is ending shortly."]
  ];
  let timer;
  let stopped = false;
  function tick() {
    if (stopped) return;
    const elapsed = (now() - started) / 1000;
    let due;
    while (phases.length && elapsed >= phases[0][0]) due = phases.shift();
    if (due && elapsed < 1200) notify(...due);
    if (phases.length && !stopped) timer = setTimeout(tick, (phases[0][0] - elapsed) * 1000);
  }
  tick();
  return () => { stopped = true; clearTimeout(timer); };
}
