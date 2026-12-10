#!/usr/bin/env node
// Deploys to a Cloudflare Worker that already runs live, changing ONE part and keeping the rest:
//
//   node cf-deploy.mjs assets --worker xt-spending --dir dist [--dry-run]
//     New static files; the live script, every binding (vars, secrets, D1, R2, rate limits...)
//     and the assets settings (run_worker_first, not-found handling, html handling) stay.
//
//   node cf-deploy.mjs script --workers xt-crowd,xt-lingo --dir workers/invite-gate --main gate.js [--dry-run]
//     New script (main + every module it imports with ./); the live files, every binding and
//     the assets settings (headers included) stay.
//
// Each new version is uploaded first (not live), checked (same bindings, same assets settings)
// and only then sent to 100%. The previous version id is printed for a rollback:
//   npx wrangler rollback <id> --name <worker>   (or Cloudflare dashboard > Worker > Deployments)
//
// Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Node 20+, no install needed except
// blake3-wasm (the asset hash wrangler uses) for the assets mode: npm i --no-save blake3-wasm@2.1.5
// The same file is copied into each app repo (.github/scripts/cf-deploy.mjs); keep them equal.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname, relative, sep } from "node:path";

const [mode, ...rest] = process.argv.slice(2);
const opt = (name) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
const DRY = rest.includes("--dry-run");
const TOKEN = process.env.CLOUDFLARE_API_TOKEN;
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID;
const SHA = (process.env.GITHUB_SHA || "").slice(0, 7);
const MESSAGE = (process.env.DEPLOY_MESSAGE || `GitHub ${process.env.GITHUB_REPOSITORY || ""} ${SHA}`).trim().slice(0, 100);

if (!["assets", "script"].includes(mode)) {
  console.error("usage: cf-deploy.mjs assets --worker <name> --dir <folder> | script --workers <a,b> --dir <folder> --main <file>  [--dry-run]");
  process.exit(2);
}
if (!TOKEN || !ACCOUNT) {
  console.error("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set.");
  process.exit(2);
}

const API = process.env.CLOUDFLARE_API_BASE_URL || "https://api.cloudflare.com/client/v4"; // override only for tests
const BASE = `${API}/accounts/${ACCOUNT}`;
async function api(method, path, { body, headers = {}, raw = false, auth = TOKEN } = {}) {
  const url = BASE + path;
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(url, { method, headers: { Authorization: `Bearer ${auth}`, ...headers }, body });
    if (raw && r.ok) return r;
    const text = await r.text();
    if (r.ok) return text ? JSON.parse(text) : {};
    if ((r.status === 429 || r.status >= 500) && attempt < 4) { await new Promise((s) => setTimeout(s, attempt * 3000)); continue; }
    throw new Error(`${method} ${path} -> HTTP ${r.status}: ${text.slice(0, 600)}`);
  }
}
const json = (o) => ({ body: JSON.stringify(o), headers: { "Content-Type": "application/json" } });

// Binding types kept as they are on the live Worker (secrets included; their values never leave Cloudflare).
const KEEP = ["plain_text", "secret_text", "json", "ratelimit", "kv_namespace", "r2_bucket", "d1", "send_email", "service",
  "durable_object_namespace", "queue", "analytics_engine", "version_metadata", "hyperdrive", "vectorize", "ai", "browser",
  "workflow", "dispatch_namespace", "mtls_certificate", "secrets_store_secret", "secret_key", "images", "pipelines", "assets"];

const bindingList = (bs) => (bs || []).map((b) => `${b.type}:${b.name}`).sort().join(",");

async function live(name) {
  const settings = (await api("GET", `/workers/scripts/${name}/settings`)).result;
  const deps = (await api("GET", `/workers/scripts/${name}/deployments`)).result.deployments;
  const vs = deps[0]?.versions || [];
  if (vs.length !== 1 || vs[0].percentage !== 100) throw new Error(`${name}: the live deployment is split between versions (${JSON.stringify(vs)}); finish or roll back that rollout first`);
  const id = vs[0].version_id;
  const v = (await api("GET", `/workers/scripts/${name}/versions/${id}`)).result;
  return { id, settings, bindings: bindingList(v.resources?.bindings || settings.bindings), assets: v.resources?.script_runtime?.assets || null };
}

// The live script's modules, as uploaded (main module first).
async function liveModules(name) {
  const r = await api("GET", `/workers/scripts/${name}/content/v2`, { raw: true });
  const main = r.headers.get("cf-entrypoint");
  const form = await new Response(await r.arrayBuffer(), { headers: { "Content-Type": r.headers.get("content-type") } }).formData();
  const modules = [];
  for (const [field, value] of form.entries()) {
    if (typeof value === "string") continue;
    modules.push({ name: value.name || field, type: value.type || "application/javascript+module", data: new Uint8Array(await value.arrayBuffer()) });
  }
  if (!modules.length) throw new Error(`${name}: could not read the live script`);
  return { main: main || modules[0].name, modules };
}

// main and every ./module it imports or re-exports, followed from file to file.
function localModules(dir, main) {
  const todo = [main], seen = new Set(), modules = [];
  while (todo.length) {
    const f = todo.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    const p = join(dir, f);
    if (!existsSync(p)) throw new Error(`${p} is missing (imported from the gate)`);
    const src = readFileSync(p);
    modules.push({ name: f, type: "application/javascript+module", data: src });
    for (const m of src.toString("utf8").matchAll(/(?:^|\n)\s*(?:import|export)\b[^;]*?from\s*["']\.\/([\w.-]+\.m?js)["']/g)) todo.push(m[1]);
    for (const m of src.toString("utf8").matchAll(/(?:^|\n)\s*import\s*["']\.\/([\w.-]+\.m?js)["']/g)) todo.push(m[1]);
  }
  return { main, modules };
}

// Assets settings as the upload API wants them, from the live version's settings.
function assetsConfig(a, files) {
  const c = {};
  if (a?.html_handling) c.html_handling = a.html_handling;
  if (a?.not_found_handling) c.not_found_handling = a.not_found_handling;
  if (a && "raw_run_worker_first" in a) c.run_worker_first = a.raw_run_worker_first;
  else if (a && "run_worker_first" in a) c.run_worker_first = a.run_worker_first;
  // _headers / _redirects: from the new files when they bring them, otherwise the live ones.
  const h = files?._headers ?? a?.raw_headers;
  const r = files?._redirects ?? a?.raw_redirects;
  if (h) c._headers = h;
  if (r) c._redirects = r;
  return c;
}
const SAME_KEYS = ["html_handling", "not_found_handling", "raw_run_worker_first", "run_worker_first", "serve_directly"];
const sameAssets = (a, b, all) => all ? JSON.stringify(a) === JSON.stringify(b) : SAME_KEYS.every((k) => JSON.stringify(a?.[k]) === JSON.stringify(b?.[k]));

const MIME = { html: "text/html", htm: "text/html", js: "application/javascript", mjs: "application/javascript", css: "text/css",
  json: "application/json", webmanifest: "application/manifest+json", map: "application/json", txt: "text/plain", xml: "application/xml",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf", wasm: "application/wasm",
  mp3: "audio/mpeg", mp4: "video/mp4", webm: "video/webm", ogg: "audio/ogg", wav: "audio/wav", pdf: "application/pdf", csv: "text/csv",
  geojson: "application/geo+json", pbf: "application/x-protobuf", md: "text/markdown" };
const mimeOf = (p) => MIME[extname(p).slice(1).toLowerCase()] || "application/octet-stream";

async function readAssets(dir) {
  const { hash } = await import("blake3-wasm");
  if (!existsSync(join(dir, "index.html"))) throw new Error(`${dir}/index.html is missing: build first`);
  const ignore = new Set([".assetsignore", ".DS_Store", "node_modules", ".git", "_headers", "_redirects", "_worker.js", "_routes.json"]);
  if (existsSync(join(dir, ".assetsignore"))) for (const l of readFileSync(join(dir, ".assetsignore"), "utf8").split(/\r?\n/)) if (l.trim() && !l.startsWith("#")) ignore.add(l.trim().replace(/^\/|\/$/g, ""));
  const files = {};
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e), rel = relative(dir, p).split(sep).join("/");
      if (ignore.has(e) || ignore.has(rel)) continue;
      const st = statSync(p);
      if (st.isDirectory()) { walk(p); continue; }
      if (st.size > 25 * 1024 * 1024) throw new Error(`${rel} is over 25 MiB, the Workers asset limit`);
      const buf = readFileSync(p);
      files["/" + rel] = { buf, size: st.size, hash: hash(buf.toString("base64") + extname(p).slice(1)).toString("hex").slice(0, 32), type: mimeOf(p) };
    }
  };
  walk(dir);
  const extra = {};
  for (const f of ["_headers", "_redirects"]) if (existsSync(join(dir, f))) extra[f] = readFileSync(join(dir, f), "utf8");
  return { files, extra };
}

async function uploadAssets(name, files) {
  const manifest = Object.fromEntries(Object.entries(files).map(([p, f]) => [p, { hash: f.hash, size: f.size }]));
  const sess = (await api("POST", `/workers/scripts/${name}/assets-upload-session`, json({ manifest }))).result;
  const byHash = new Map(Object.values(files).map((f) => [f.hash, f]));
  let jwt = sess.jwt, sent = 0;
  for (const bucket of sess.buckets || []) {
    const form = new FormData();
    for (const h of bucket) { const f = byHash.get(h); form.append(h, new Blob([f.buf.toString("base64")], { type: f.type }), h); sent++; }
    const res = await api("POST", `/workers/assets/upload?base64=true`, { body: form, auth: sess.jwt });
    if (res.result?.jwt) jwt = res.result.jwt;
  }
  console.log(`  files: ${Object.keys(files).length}, new or changed: ${sent}`);
  return jwt;
}

async function release(name, before, metadata, modules, checkAllAssets) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  for (const m of modules) form.append(m.name, new Blob([m.data], { type: m.type }), m.name);
  const vid = (await api("POST", `/workers/scripts/${name}/versions`, { body: form })).result.id;
  const v = (await api("GET", `/workers/scripts/${name}/versions/${vid}`)).result;
  const nb = bindingList(v.resources?.bindings), na = v.resources?.script_runtime?.assets || null;
  const okB = nb === before.bindings, okA = sameAssets(na, before.assets, checkAllAssets);
  console.log(`  uploaded version ${vid}; bindings same: ${okB}; assets settings same: ${okA}`);
  if (!okB || !okA) {
    console.log(`  NOT deployed (the live version stays).\n  live bindings: ${before.bindings}\n  new bindings:  ${nb}\n  live assets: ${JSON.stringify(before.assets)}\n  new assets:  ${JSON.stringify(na)}`);
    return false;
  }
  await api("POST", `/workers/scripts/${name}/deployments`, json({ strategy: "percentage", versions: [{ version_id: vid, percentage: 100 }], annotations: { "workers/message": MESSAGE } }));
  const now = (await api("GET", `/workers/scripts/${name}/deployments`)).result.deployments[0].versions;
  if (now.length !== 1 || now[0].version_id !== vid) throw new Error(`${name}: deployment did not take (${JSON.stringify(now)})`);
  console.log(`  LIVE: ${name} ${vid}   (rollback: npx wrangler rollback ${before.id} --name ${name})`);
  return true;
}

let failed = 0;
const annotations = { "workers/message": MESSAGE, ...(SHA ? { "workers/tag": SHA } : {}) };

if (mode === "assets") {
  const name = opt("worker"), dir = opt("dir");
  if (!name || !dir) throw new Error("--worker and --dir are required");
  const before = await live(name);
  if (!before.assets) throw new Error(`${name} has no static files today; deploy it with wrangler first`);
  const { main, modules } = await liveModules(name);
  const { files, extra } = await readAssets(dir);
  const assetsBinding = (await api("GET", `/workers/scripts/${name}/versions/${before.id}`)).result.resources.bindings.find((b) => b.type === "assets");
  console.log(`\n${name}: live ${before.id}; script ${main} (${modules.length} module(s)) kept; bindings ${before.bindings}`);
  console.log(`  assets settings: ${JSON.stringify(assetsConfig(before.assets, extra))}`);
  if (DRY) { console.log(`  files: ${Object.keys(files).length} (dry run: nothing uploaded)`); }
  else {
    const jwt = await uploadAssets(name, files);
    const metadata = {
      main_module: main, compatibility_date: before.settings.compatibility_date, compatibility_flags: before.settings.compatibility_flags || [],
      bindings: assetsBinding ? [{ type: "assets", name: assetsBinding.name }] : [],
      keep_bindings: KEEP.filter((t) => t !== "assets"),
      assets: { jwt, config: assetsConfig(before.assets, extra) }, annotations,
    };
    if (!(await release(name, before, metadata, modules, false))) failed++;
  }
} else {
  const names = (opt("workers") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const dir = opt("dir"), mainFile = opt("main") || "gate.js";
  if (!names.length || !dir) throw new Error("--workers and --dir are required");
  const { main, modules } = localModules(dir, mainFile);
  console.log(`script: ${main} + ${modules.length - 1} module(s): ${modules.map((m) => m.name).join(", ")}`);
  for (const name of names) {
    try {
      const before = await live(name);
      console.log(`\n${name}: live ${before.id}; assets ${JSON.stringify(before.assets)}; bindings ${before.bindings}`);
      if (DRY) { console.log("  dry run: nothing uploaded"); continue; }
      const metadata = {
        main_module: main, compatibility_date: before.settings.compatibility_date, compatibility_flags: before.settings.compatibility_flags || [],
        keep_bindings: KEEP, annotations,
      };
      if (before.assets) { metadata.keep_assets = true; metadata.assets = { config: assetsConfig(before.assets, null) }; }
      if (!(await release(name, before, metadata, modules, true))) failed++;
    } catch (e) { console.error(`  ${name}: ${e.message}`); failed++; }
  }
}
console.log(DRY ? "\nDry run done; nothing changed." : failed ? `\n${failed} Worker(s) NOT deployed, see above.` : "\nDone.");
if (failed) process.exitCode = 1;
