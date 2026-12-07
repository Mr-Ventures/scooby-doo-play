// Usage: node scripts/dev/cdp_frames.mjs <url> <wait-ms> <setup-js> <count> <every-ms> <prefix>
// Opens url, runs setup-js in the page, then saves <count> screenshots of the karaoke area
// (clip x 200, y 380, 880x160 of a 1280x720 window) <every-ms> apart while media plays.
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url, waitMs, setup, count, every, prefix] = process.argv.slice(2);
const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", `--remote-debugging-port=${port}`, "--autoplay-policy=no-user-gesture-required",
  "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows", "--window-size=1280,720", "--hide-scrollbars",
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "cdp-"))}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
await send("Page.enable"); await send("Emulation.setFocusEmulationEnabled", { enabled: true }); await send("Page.bringToFront");
await send("Page.navigate", { url }); await sleep(Number(waitMs));
await send("Runtime.evaluate", { expression: `(async () => { ${setup} })()`, awaitPromise: true });
for (let i = 0; i < Number(count); i++) {
  const png = await send("Page.captureScreenshot", { format: "png", clip: { x: 200, y: 380, width: 880, height: 160, scale: 1 } });
  writeFileSync(`${prefix}${String(i).padStart(2, "0")}.png`, Buffer.from(png.result.data, "base64"));
  await sleep(Number(every));
}
ws.close(); chrome.kill();
