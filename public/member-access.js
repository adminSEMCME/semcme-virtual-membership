export function createMemberAccessMonitor({ check, onDenied, schedule = setInterval, cancel = clearInterval }) {
  let timer, active = false, checking = false, generation = 0;
  function stop() { active = false; generation++; cancel(timer); }
  async function verify() {
    if (!active || checking) return;
    checking = true;
    const requestGeneration = generation;
    try {
      if (!await check() && active && requestGeneration === generation) {
        stop();
        onDenied('Your membership is no longer active. Please contact SEMCME if you need assistance.');
      }
    } catch {
      if (active && requestGeneration === generation) {
        stop();
        onDenied('We cannot verify your membership right now. Please try again shortly.');
      }
    } finally { checking = false; }
  }
  return { start() { stop(); active = true; timer = schedule(verify, 30000); }, stop, verify };
}
