// @env node
if (process.platform !== "win32") throw new Error("The Electron check requires Windows");
await import("./verify-desktop.mjs");
