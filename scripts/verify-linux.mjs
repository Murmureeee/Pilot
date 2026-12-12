// @env node
if (process.platform !== "linux") throw new Error("The Electron check requires Linux");
await import("./verify-desktop.mjs");
