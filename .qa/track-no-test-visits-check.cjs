// RULE (2026-11-30): a test is never a visitor. The home page's event script (assets/home/track.js) must never send to the
// live site-event endpoint from a page served on this computer, nor from a browser driven by automation.
// Why: on 24 and 25 Nov 2026 handoff-check.cjs, home-strip-check.cjs and the pre-push guard served the page on 127.0.0.1;
// track.js fell back to the LIVE endpoint there, and the beacon Chrome sends at page close slips past puppeteer request
// interception, so the test runs were counted as visits on illi.world.
// How it checks, with nothing leaving this computer: navigator.sendBeacon is replaced by a recorder before the page loads
// (no beacon is ever really sent), every request off 127.0.0.1 is aborted, and a pagehide flushes the queue.
//   A  page on 127.0.0.1, no ?track_endpoint       -> nothing sent at all
//   B  page on 127.0.0.1 with ?track_endpoint=mock -> sent to the mock only (the local test harnesses keep working)
//   C  page at illi.world (mapped to this computer), automated browser (navigator.webdriver) -> nothing sent
//   D  control: the same page, webdriver hidden as a real visitor's browser -> sent to the live endpoint (recorded, not sent)
//   node .qa/track-no-test-visits-check.cjs      (exit code 0 = all pass, 1 = a failure)
const puppeteer = require("C:/worktrees/illi-xbrowser-harness/node_modules/puppeteer-core");
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), assert = require("node:assert/strict");
const ROOT = path.resolve(__dirname, "..");
const PORT = 18937, LOCAL = "http://127.0.0.1:" + PORT, SITE = "http://illi.world:" + PORT;
const LIVE = "https://wbobpjzkasbnkxbiiioe.supabase.co/functions/v1/site-event";
const MOCK = LOCAL + "/collect";
const types = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".gif": "image/gif", ".ico": "image/x-icon" };
function serve(root, port) {
  const s = http.createServer((req, res) => {
    let p = path.resolve(root, "." + decodeURIComponent(new URL(req.url, "http://x").pathname));
    if (!p.startsWith(path.resolve(root))) return res.writeHead(403), res.end();
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, "index.html");
    if (!fs.existsSync(p)) return res.writeHead(404), res.end();
    res.setHeader("Content-Type", types[path.extname(p)] || "application/octet-stream");
    fs.createReadStream(p).pipe(res);
  });
  return new Promise((r) => s.listen(port, "127.0.0.1", () => r(s)));
}
const results = []; let browser;
async function check(name, fn) { try { await fn(); results.push({ name, ok: true }); console.log("PASS", name); } catch (e) { results.push({ name, ok: false }); console.log("FAIL", name, "\n   ", String(e && e.message || e).slice(0, 600)); } }

// load the page, flush the queue with a pagehide, and return every URL the page asked sendBeacon to reach
async function beaconsFrom(url, { hideWebdriver = false } = {}) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((hide) => {
    window.__beacons = [];
    Object.defineProperty(Navigator.prototype, "sendBeacon", { configurable: true, value: function (u) { window.__beacons.push(String(u)); return true; } });
    if (hide) Object.defineProperty(Navigator.prototype, "webdriver", { configurable: true, get: () => false });
  }, hideWebdriver);
  await page.setRequestInterception(true);
  page.on("request", (req) => { const u = req.url(); if ((u.startsWith(LOCAL + "/") || u.startsWith(SITE + "/")) && !/\.mp4/.test(u)) return req.continue(); req.abort(); });
  await page.goto(url, { waitUntil: "load" });
  await new Promise((r) => setTimeout(r, 400));
  const sent = await page.evaluate(() => { dispatchEvent(new Event("pagehide")); return window.__beacons.slice(); });
  await page.close();
  return sent;
}

(async () => {
  const s = await serve(ROOT, PORT);
  browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--no-first-run", "--disable-background-networking", "--host-resolver-rules=MAP illi.world 127.0.0.1, MAP chromewebstore.google.com ~NOTFOUND", "--unsafely-treat-insecure-origin-as-secure=" + SITE] });  // secure context, as on https://illi.world (crypto.randomUUID)

  await check("A: page on 127.0.0.1 without ?track_endpoint sends nothing (above all, nothing to the live endpoint)", async () => {
    const sent = await beaconsFrom(LOCAL + "/");
    assert.deepEqual(sent, [], "beacons sent: " + sent.join(", "));
  });
  await check("B: page on 127.0.0.1 with ?track_endpoint sends to that mock only", async () => {
    const sent = await beaconsFrom(LOCAL + "/?track_endpoint=" + encodeURIComponent(MOCK));
    assert.ok(sent.length >= 1, "nothing sent to the mock");
    assert.deepEqual(sent.filter((u) => u !== MOCK), [], "sent somewhere other than the mock");
  });
  await check("C: illi.world in an automated browser (navigator.webdriver) sends nothing", async () => {
    const sent = await beaconsFrom(SITE + "/");
    assert.deepEqual(sent, [], "beacons sent: " + sent.join(", "));
  });
  await check("D (control): illi.world in a visitor's browser does send to the live endpoint", async () => {
    const sent = await beaconsFrom(SITE + "/", { hideWebdriver: true });
    assert.ok(sent.length >= 1 && sent.every((u) => u === LIVE), "expected beacons to the live endpoint, got: " + JSON.stringify(sent));
  });

  await browser.close(); s.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} pass`);
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error(e); if (browser) await browser.close(); process.exit(1); });
