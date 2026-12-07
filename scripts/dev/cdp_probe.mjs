// Usage: node scripts/dev/cdp_probe.mjs <url> <wait-ms> <screenshot.png> [js-expression]
// Launches headless Chrome (with media and timer throttling off, so videos really play), opens
// <url>, waits, prints the JSON value of the expression (awaited if it is a promise), saves a
// screenshot, and prints any page exceptions or console errors. The expression runs in the page,
// so it can use app.js globals such as manifest, audios, toggleSound and loadLyrics.
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [url, waitMs = "4000", shot = "probe.png", expr = "null"] = process.argv.slice(2);
const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", `--remote-debugging-port=${port}`, "--autoplay-policy=no-user-gesture-required",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows", "--window-size=1280,720", "--hide-scrollbars",
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "cdp-"))}`, "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    target = list.find((t) => t.type === "page");
  } catch {}
}
if (!target) { chrome.kill(); throw new Error("no chrome page"); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === "Runtime.exceptionThrown") console.log("EXCEPTION", msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") console.log("CONSOLE", JSON.stringify(msg.params.args.map(a => a.value ?? a.description)));
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") console.log("LOG", msg.params.entry.text, msg.params.entry.url ?? "");
});
const send = (method, params = {}) => new Promise((r) => {
  pending.set(++id, r);
  ws.send(JSON.stringify({ id, method, params }));
});

await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
await send("Emulation.setFocusEmulationEnabled", { enabled: true });
await send("Page.bringToFront");
await send("Page.navigate", { url });
await sleep(Number(waitMs));
const result = await send("Runtime.evaluate", { expression: `(async () => JSON.stringify(await (${expr})))()`, returnByValue: true, awaitPromise: true });
console.log(result.result?.result?.value ?? JSON.stringify(result.result));
const png = await send("Page.captureScreenshot", { format: "png" });
writeFileSync(shot, Buffer.from(png.result.data, "base64"));
ws.close();
chrome.kill();
