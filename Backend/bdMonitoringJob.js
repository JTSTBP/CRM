const { runMonitoring } = require("./services/bdMonitoringService");
function startBDMonitoringJob() {
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await Promise.all([
        runMonitoring().catch((error) =>
          console.error("[BD monitoring]", error.message),
        ),
        require("./services/bdAutomation")
          .runAutomation()
          .catch((error) => console.error("[BD automation]", error.message)),
      ]);
    } catch (error) {
      console.error("[BD monitoring]", error.message);
    } finally {
      running = false;
    }
  }
  void run();
  const timer = setInterval(run, 60000);
  timer.unref();
  return timer;
}
module.exports = { startBDMonitoringJob };
