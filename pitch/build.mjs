// Builds pitch/Leftur-pitch.pdf from pitch/deck.html.
//
// Run from the repository root (or anywhere):
//
//     node pitch/build.mjs
//
// What it does:
//   1. Reads deployments/preprod.json and deployments/mainnet.json and fills
//      the {{PREPROD_*}} / {{MAINNET_*}} placeholders in deck.html (addresses,
//      script hashes, transaction hashes for the Cardanoscan links).
//   2. Counts the Aiken tests in on-chain/validators, reads the first commit
//      from git (read-only), and fills {{TESTS_*}} and {{FIRST_COMMIT*}}.
//   3. Inlines the fonts (pitch/fonts), logos (frontend/public/logos) and
//      images (pitch/images: screenshots, team photo, QR code) as data URIs,
//      so rendering needs no network access.
//   4. Renders one 1920x1080 page per slide with Playwright driving Chrome.
//
// It stops with an error, and writes no PDF, if any value is missing or
// malformed or if any {{PLACEHOLDER}} is left unfilled.
//
// Playwright is not a dependency of this repository. The script looks for it
// in this order:
//   - PLAYWRIGHT_DIR=/path/to/a/folder/with/node_modules/playwright
//   - a normal `import("playwright")` (e.g. after `npm i -D playwright`)
// Chrome: CHROME_PATH, default the macOS Google Chrome app.
//
// Options:
//   --png <dir>   also write one PNG per slide into <dir> (for checking layout)
//   --out <file>  write the PDF somewhere else

import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// The team name shown on the last slide.
const TEAM = "Netlayer Labs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const OUT = resolve(opt("--out") ?? join(HERE, "Leftur-pitch.pdf"));
const PNG_DIR = opt("--png") && resolve(opt("--png"));

function fail(msg) {
  console.error(`\npitch/build.mjs: ${msg}\nNo PDF was written.\n`);
  process.exit(1);
}

// ---------------------------------------------------------------- deployments

const HEX56 = /^[0-9a-f]{56}$/;
const HEX64 = /^[0-9a-f]{64}$/;

function deployment(network, addrPrefix) {
  const file = join(ROOT, "deployments", `${network}.json`);
  if (!existsSync(file)) fail(`missing ${file}`);
  let d;
  try {
    d = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    fail(`${file} is not valid JSON (is the redeploy still writing it?): ${e.message}`);
  }
  if (d.network !== network) fail(`${file}: "network" is ${JSON.stringify(d.network)}, expected "${network}"`);

  const P = network.toUpperCase();
  const out = {};
  const need = (key, value, test, what) => {
    if (typeof value !== "string" || !test(value)) {
      fail(`${file}: ${what} is missing or malformed (got ${JSON.stringify(value)})`);
    }
    out[`${P}_${key}`] = value;
  };
  const isAddr = (v) => v.startsWith(addrPrefix) && v.length > 50;

  need("VAULT", d.vaultAddress, isAddr, "vaultAddress");
  need("MARKET", d.marketAddress, isAddr, "marketAddress");
  need("SETTINGS", d.settingsAddress, isAddr, "settingsAddress");
  need("VAULT_HASH", d.vaultHash, (v) => HEX56.test(v), "vaultHash");
  need("MARKET_HASH", d.marketHash, (v) => HEX56.test(v), "marketHash");
  need("SETTINGS_POLICY", d.settingsPolicyId, (v) => HEX56.test(v), "settingsPolicyId");

  for (const [key, step] of [
    ["TX_SETTINGS", "settings"],
    ["TX_CREATE", "create"],
    ["TX_CLAIM_PARTIAL", "claim-partial"],
    ["TX_LIST", "list"],
    ["TX_BUY", "buy"],
    ["TX_CLAIM_FINAL", "claim-final"],
  ]) {
    const h = d.txs?.[step];
    need(key, h, (v) => HEX64.test(v), `txs["${step}"]`);
    out[`${P}_${key}_SHORT`] = `${h.slice(0, 10)}…${h.slice(-6)}`;
  }
  return out;
}

// ------------------------------------------------------------------ repo facts

function testCounts() {
  const dir = join(ROOT, "on-chain", "validators");
  let total = 0;
  let prop = 0;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ak"))) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (/^test\s/.test(line)) {
        total++;
        if (/^test\s+prop_/.test(line)) prop++;
      }
    }
  }
  if (total === 0) fail(`found no Aiken tests in ${dir}`);
  return { TESTS_TOTAL: String(total), TESTS_PROP: String(prop), TESTS_UNIT: String(total - prop) };
}

function firstCommit() {
  let line;
  try {
    const root = execFileSync("git", ["-C", ROOT, "rev-list", "--max-parents=0", "HEAD"], { encoding: "utf8" }).trim();
    if (root.includes("\n")) fail("the repository has more than one root commit");
    line = execFileSync("git", ["-C", ROOT, "log", "-1", "--format=%h%x09%s", root], { encoding: "utf8" }).trim();
  } catch (e) {
    fail(`could not read the first commit from git: ${e.message}`);
  }
  const [hash, subject] = line.split("\t");
  if (!hash || !subject || !/cardano-init/.test(subject)) {
    fail(`the first commit (${line}) does not mention cardano-init; slide 9 would be wrong`);
  }
  return { FIRST_COMMIT: hash, FIRST_COMMIT_SUBJECT: subject };
}

// --------------------------------------------------------------------- assets

const MIME = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", woff2: "font/woff2" };
function dataUri(file) {
  if (!existsSync(file)) fail(`missing asset ${file}`);
  const ext = file.split(".").pop();
  if (!MIME[ext]) fail(`unsupported asset type: ${file}`);
  return `data:${MIME[ext]};base64,${readFileSync(file).toString("base64")}`;
}

const MARK =
  '<svg viewBox="5 4 92 92" fill="none" stroke-width="9" stroke-linecap="round"><path d="M14 10V48A40 40 0 0 0 54 88H90" stroke="#2f5bff"/><path d="M30 10V48A24 24 0 0 0 54 72H78" stroke="#eceae4"/><path d="M46 10V48A8 8 0 0 0 54 56H64" stroke="#eceae4"/></svg>';

// ----------------------------------------------------------------------- fill

if (!TEAM.trim()) fail("TEAM is empty");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const values = {
  TEAM: esc(TEAM),
  MARK,
  ...deployment("preprod", "addr_test1"),
  ...deployment("mainnet", "addr1"),
  ...testCounts(),
  ...Object.fromEntries(Object.entries(firstCommit()).map(([k, v]) => [k, esc(v)])),
};

let html = readFileSync(join(HERE, "deck.html"), "utf8");
// Drop HTML comments first, so the note at the top of deck.html is not parsed.
html = html.replace(/<!--[\s\S]*?-->/g, "");
html = html.replace(/\{\{([A-Z]+):([^}]+)\}\}|\{\{([A-Z0-9_]+)\}\}/g, (m, kind, file, key) => {
  if (kind === "FONT") return dataUri(join(HERE, "fonts", file));
  if (kind === "ASSET") return dataUri(join(ROOT, "frontend", "public", "logos", file));
  if (kind === "IMG") return dataUri(join(HERE, "images", file));
  if (kind) fail(`unknown placeholder ${m}`);
  if (!(key in values) || !values[key]) fail(`no value for placeholder ${m}`);
  return values[key];
});
if (html.includes("{{") || html.includes("}}")) {
  const at = html.indexOf("{{") >= 0 ? html.indexOf("{{") : html.indexOf("}}");
  fail(`unfilled placeholder left in the deck near: ${html.slice(Math.max(0, at - 40), at + 60)}`);
}

// --------------------------------------------------------------------- render

async function loadPlaywright() {
  const tries = [];
  if (process.env.PLAYWRIGHT_DIR) {
    tries.push(pathToFileURL(join(resolve(process.env.PLAYWRIGHT_DIR), "node_modules", "playwright", "index.mjs")).href);
  }
  tries.push("playwright");
  for (const t of tries) {
    try {
      return await import(t);
    } catch {
      /* try the next one */
    }
  }
  fail(
    "could not load Playwright. Install it (npm i -D playwright) or point PLAYWRIGHT_DIR at a folder that has node_modules/playwright.",
  );
}

if (!existsSync(CHROME)) fail(`Chrome not found at ${CHROME}. Set CHROME_PATH.`);
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  // Everything is inlined, so block any request that would leave the machine.
  await page.route(/^https?:/, (r) => r.abort());
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);

  // Refuse to ship a slide whose content runs past its frame.
  const overflow = await page.evaluate(() =>
    [...document.querySelectorAll(".slide")]
      .map((s, i) => {
        const frame = s.getBoundingClientRect();
        const foot = s.querySelector(".foot").getBoundingClientRect();
        const why = [];
        if (s.scrollHeight > s.clientHeight + 1 || s.scrollWidth > s.clientWidth + 1) why.push("slide scrolls");
        for (const el of s.querySelectorAll(".body *")) {
          const r = el.getBoundingClientRect();
          if (r.width && (r.bottom > foot.top - 4 || r.right > frame.right - 40)) {
            why.push(`<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}"> bottom ${Math.round(r.bottom - frame.top)} right ${Math.round(r.right - frame.left)}`);
          }
        }
        return why.length ? `slide ${i + 1}: ${why.slice(0, 3).join("; ")}` : "";
      })
      .filter(Boolean),
  );
  if (overflow.length) {
    await browser.close();
    fail(`content overflows:\n  ${overflow.join("\n  ")}`);
  }

  if (PNG_DIR) {
    mkdirSync(PNG_DIR, { recursive: true });
    const slides = await page.$$(".slide");
    for (let i = 0; i < slides.length; i++) {
      await slides[i].screenshot({ path: join(PNG_DIR, `slide-${String(i + 1).padStart(2, "0")}.png`) });
    }
  }

  const pdf = await page.pdf({ width: "1920px", height: "1080px", printBackground: true, preferCSSPageSize: true });
  if (pdf.length > 5 * 1024 * 1024) fail(`the PDF is ${(pdf.length / 1048576).toFixed(1)} MB, over the 5 MB limit`);
  writeFileSync(OUT, pdf);
  console.log(`wrote ${OUT} (${(pdf.length / 1024).toFixed(0)} KB, team "${TEAM}")`);
} finally {
  await browser.close();
}
