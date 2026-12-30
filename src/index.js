const { createBots, startBots } = require("./runtime");

// Keep the other bot alive when one handler fails somewhere async.
process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection:", error);
});

async function main() {
  const { bots } = createBots();
  const { started, failed } = await startBots(bots);
  console.log(`Bots started: ${started.join(", ")}${failed.length ? ` (failed: ${failed.join(", ")})` : ""}`);
}

main().catch((error) => {
  console.error("Fatal startup error:", error);
  process.exitCode = 1;
});
