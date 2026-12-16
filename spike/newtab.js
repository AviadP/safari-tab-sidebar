// Spike dashboard (new-tab override). It reads the evidence from storage.local; only the background writes it.

const NOT_RUN = "NOT RUN YET";
// S2b: what the user does before each scripted Cmd+T open.
const STEPS = [
  "click the GitHub tab, click empty space in the page, press Cmd+T",
  "click the GitHub tab, press Cmd+L, press Cmd+T",
  "stay in this tab, do not click, press Cmd+T",
  "click the GitHub tab in the tab bar, do not click the page, press Cmd+T",
  "click the GitHub tab, press Cmd+L, type x, press Cmd+T",
  "do not use Safari for 90 seconds, then press Cmd+T",
];
const params = new URLSearchParams(location.search);
const via = params.get("via") ?? "override";
const input = document.querySelector("#typed");
const label = document.querySelector("#strategy");
const time = t => (t ? new Date(t).toLocaleTimeString() : "-");
let latest = null; // the last evidence read from storage
let storageError = null; // the last storage error that the background recorded

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function callResult(call) {
  try {
    await call();
    return "ok";
  } catch (e) {
    return String(e);
  }
}

// S2b: an open without page focus goes on to the next link: override -> navigate -> redirect -> stop.
// "via" in the URL says which link this page is, so there is no loop. The chain so far is also in the URL.
const scripted = ["override", "navigate", "redirect"].includes(via);
const openId = params.get("open") ?? String(Date.now());
const chain = JSON.parse(params.get("chain") ?? "[]");
const link = { via, command: params.get("cmd"), startedHidden: document.hidden, probes: [], pageKeys: "", action: null };
chain.push(link);
const typing = { typed: "", clickedFirst: false, firstInputMs: null, windowFocusMs: null };
let settled = false; // true when no further link follows; only then does this page save the result
let saveTimer = 0;

function putOpen(fields) {
  return browser.runtime.sendMessage({ type: "s2b.put", id: openId, scripted, fields });
}

function saveOpen() {
  if (settled) putOpen({ ...typing, chain });
}

// At most one storage write for each burst of keys (round 1 X2).
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    saveOpen();
  }, 1500);
}

function probe(ms) {
  link.probes.push({
    ms,
    atMs: Math.round(performance.now()),
    hasFocus: document.hasFocus(),
    hidden: document.hidden,
    inputActive: document.activeElement === input,
  });
}

function linkUrl(nextVia) {
  return browser.runtime.getURL(`newtab.html?${new URLSearchParams({ via: nextVia, open: openId, chain: JSON.stringify(chain) })}`);
}

async function runChain() {
  if (document.hidden) {
    const visible = new Promise(resolve => document.addEventListener("visibilitychange", resolve, { once: true }));
    await Promise.race([visible, sleep(1000)]);
  }
  for (const ms of [50, 100, 150]) {
    await sleep(50);
    probe(ms);
  }
  const focused = link.probes.at(-1).hasFocus;
  if (!focused && via === "override") {
    location.replace(linkUrl("navigate"));
    return;
  }
  if (!focused && via === "navigate") {
    const { result } = await browser.runtime.sendMessage({ type: "s2b.redirect", url: linkUrl("redirect") });
    if (result === "ok") return; // the new tab continues; this one closes
    link.action = result;
  }
  settled = true;
  label.textContent = via === "command" ? `Opened by shortcut ${link.command}` : "NOW: type abc (no click, no Return)";
  saveOpen();
  listTabs();
  await sleep(850);
  probe(1000);
  saveOpen();
}

async function listTabs() {
  const { tabs } = await browser.runtime.sendMessage({ type: "s7.query" });
  document.querySelector("#tabs").textContent = tabs
    .map(tab => `tab ${tab.id} window ${tab.windowId}${tab.active ? " active" : ""}: ${tab.title || "[EMPTY TITLE]"} | ${tab.url || "[EMPTY URL]"}`)
    .join("\n");
}

putOpen({});
runChain();

addEventListener("focus", () => {
  typing.windowFocusMs ??= Math.round(performance.now());
});
addEventListener("pointerdown", () => {
  if (!typing.typed) typing.clickedFirst = true;
});
document.addEventListener("keydown", event => {
  link.pageKeys = (link.pageKeys + event.key).slice(-20);
  saveSoon();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  browser.runtime.sendMessage({ type: "page.hidden", t: Date.now(), kind: "extension page", host: via, openId });
  saveOpen();
});
input.addEventListener("input", () => {
  typing.firstInputMs ??= Math.round(performance.now());
  typing.typed = input.value.slice(0, 20);
  saveSoon();
});
setInterval(() => {
  document.querySelector("#focus").textContent =
    `Live: page has focus ${document.hasFocus()} | field has focus ${document.activeElement === input} | typed "${input.value}" | opened via ${via}`;
}, 250);

// Rows: each returns [id, status, evidence lines].
// S1: "first" is the first dashboard open after the last install, before the user changes a setting.
function s1Row({ s1 }) {
  const storage = s1.previousMarkers.length > 0;
  const selection = s1.first?.via === "override";
  const grant = Boolean(s1.first?.origins?.length);
  const last = s1.access.at(-1);
  const accessText = a => `contains <all_urls> ${a.allUrls}, *://*/* ${a.anyScheme}, https://github.com/* ${a.github} | getAll origins ${JSON.stringify(a.origins)}`;
  let status = NOT_RUN;
  if (s1.first) status = storage && selection && grant ? "PASS" : "FAIL";
  return ["S1", status, [
    `storage survived: ${storage} | markers of older rounds: ${s1.previousMarkers.map(t => new Date(t).toLocaleString()).join(", ") || "none"} | this round: ${new Date(s1.marker).toLocaleString()}`,
    ...s1.installs.map(i => `  install event ${new Date(i.t).toLocaleString()} ${i.reason} ${i.base}`),
    `new-tab selection survived: ${selection} (first dashboard open after the install: ${time(s1.first?.t)} via ${s1.first?.via ?? "-"})`,
    `website grant survived: ${grant}${s1.first ? ` (${accessText(s1.first)})` : ""}`,
    last ? `last check ${time(last.t)}: ${accessText(last)}` : "last check: none",
  ]];
}

function s2bRow({ s2b }) {
  const opens = Object.entries(s2b.opens);
  const typedOk = o => o.typed?.toLowerCase() === "abc" && !o.clickedFirst;
  const steps = opens.map(([, o]) => o).filter(o => o.step);
  let status = NOT_RUN;
  if (steps.length >= STEPS.length) status = steps.every(typedOk) ? "PASS" : "FAIL";
  const focusAt = l => l.probes.map(p => `${p.ms} ms ${p.hasFocus}${p.hidden ? " (hidden)" : ""}`).join(", ");
  return ["S2b", status, opens.map(([id, o]) => [
    `${time(Number(id))} ${o.step ? `step ${o.step} of ${STEPS.length}` : "not scripted"}`,
    `before: ${o.previous}`,
    `${o.msSinceBackgroundStart} ms after the background start`,
    ...(o.chain ?? []).map(l => `${l.via}: page focus ${focusAt(l)}${l.action ? `, ${l.action}` : ""}`),
    `typed "${o.typed ?? ""}", click first ${o.clickedFirst ?? "-"}`,
  ].join(" | "))];
}

function s3Row({ s3, s3pdf }) {
  const ok = r => Boolean(r?.frame && r.frame.tabId !== null && r.broadcast);
  const github = s3["github.com"];
  const http = Object.values(s3).filter(r => r.protocol === "http:");
  let status = NOT_RUN;
  if ((github && !ok(github)) || (http.length && !http.some(ok))) status = "FAIL";
  if (ok(github) && http.some(ok)) status = "PASS";
  const pdfRan = Object.values(s3).some(r => r.cs?.contentType === "application/pdf");
  return ["S3", status, [
    ...Object.entries(s3).map(([host, r]) => [
      `${host} (${r.protocol})`,
      `content script ${r.cs ? `yes, tab ${r.cs.tabId}, ${r.cs.contentType}` : "no"}`,
      `frame message ${r.frame ? `yes, sender.tab.id ${r.frame.tabId}, frameId ${r.frame.frameId}, tab url seen ${r.frame.tabUrlSeen}` : "no"}`,
      `broadcast ${r.broadcast ? "received" : "no"}`,
    ].join(" | ")),
    `PDF tabs seen: ${s3pdf.map(p => p.url).join(", ") || "none"} | content script ran on a PDF: ${pdfRan ? "yes" : "no"}`,
  ]];
}

function s4Row({ s4, log }) {
  const best = s4.best;
  const status = best && best.gap >= 300000 ? "PASS" : NOT_RUN;
  return ["S4", status, [
    best
      ? `longest idle gap before an event: ${Math.round(best.gap / 1000)} s, then ${best.kind} ${best.detail} at ${time(best.t)}, background started again in the gap: ${best.afterStart}`
      : "longest idle gap: none yet",
    `last background start: ${time(s4.lastStartAt)}`,
    "last 15 log entries:",
    ...log.slice(-15).map(e => `  ${time(e.t)} +${Math.round(e.gap / 1000)}s ${e.kind} ${e.detail ?? ""}`),
  ]];
}

// S5: the manifest shortcut, the shortcut that Safari registered (commands.getAll), and how often each one fired.
function shortcutLines({ s5, s5registered }) {
  return Object.entries(browser.runtime.getManifest().commands).map(([name, command]) => {
    const registered = s5registered.find(r => r.name === name)?.shortcut;
    const fired = s5.filter(c => c.command === name).length;
    return `${name}: manifest "${command.suggested_key?.mac}", registered "${registered ?? "?"}", fired ${fired} times`;
  });
}

function s5Row(ev) {
  const fired = new Set(ev.s5.map(c => c.command));
  const status = fired.has("screenshot") && fired.size >= 2 ? "PASS" : NOT_RUN;
  return ["S5", status, [
    ...shortcutLines(ev),
    ...ev.s5.map(c => `${time(c.t)} ${c.command} on ${c.activeUrl || "(empty url)"} (tab argument url: ${c.argUrl ?? "none"})`),
  ]];
}

function s6Row({ s6 }) {
  const shotOk = s6.captures.some(c => c.result === "ok");
  const confirmed = s6.copies.some(c => c.result === "confirmed in Preview");
  const tried = new Set(s6.copies.map(c => c.method));
  let status = NOT_RUN;
  if ((s6.captures.length && !shotOk) || tried.size === 3) status = "FAIL";
  if (shotOk && confirmed) status = "PASS";
  return ["S6", status, [
    ...s6.captures.map(c => `${time(c.t)} capture on ${c.url || "(empty url)"}: ${c.result}, ${c.prefix}, ${c.chars} chars`),
    ...s6.fetches.map(f => `${time(f.t)} fetch(dataUrl) at load: ${f.result}`),
    ...s6.copies.map(c => `${time(c.t)} copy ${c.method}: ${c.result}`),
  ]];
}

// S7: the query in the S10 run is the important one: tabs of other websites are open then.
function s7Row({ s1, s7 }) {
  const query = s7.queries.findLast(q => q.duringS10);
  const access = s1.access.at(-1)?.allUrls;
  let status = NOT_RUN;
  if (query && access) status = query.emptyTitle || query.emptyUrl ? "FAIL" : "PASS";
  return ["S7", status, [
    query
      ? `tabs.query({}) in the S10 run at ${time(query.t)}: ${query.count} tabs, other tabs with empty title ${query.emptyTitle}, empty url ${query.emptyUrl} (contains <all_urls>: ${access})`
      : "tabs.query({}) in the S10 run: not run",
    ...(query?.empty ?? []).map(e => `  empty: tab ${e.id} title "${e.title ?? ""}" url "${e.url ?? ""}"`),
    `title changes from tabs.onUpdated: ${s7.titles.length}`,
    ...s7.titles.map(e => `  ${time(e.t)} tab ${e.tabId}: ${e.title}`),
  ]];
}

// S8 (round 1 X1): PASS = storage.local.get returns separate objects for equal empty values.
function s8Row({ s8 }) {
  const last = s8.at(-1);
  let status = NOT_RUN;
  if (last) status = last.emptyArraysSame || last.emptyObjectsSame || last.pushToAShowsInB ? "FAIL" : "PASS";
  return ["S8", status, s8.map(r => [
    `${time(r.t)} empty arrays same ${r.emptyArraysSame}`,
    `empty objects same ${r.emptyObjectsSame}`,
    `non-empty arrays same ${r.nonEmptyArraysSame}`,
    `push to a shows in b ${r.pushToAShowsInB}`,
  ].join(" | "))];
}

// S9 (X4): PASS = the permission is present and the write that makes the value small gave no error.
function s9Row({ s9 }) {
  const last = s9.at(-1);
  let status = NOT_RUN;
  if (last) status = last.permission && last.largeWrite === "ok" && last.smallWrite === "ok" ? "PASS" : "FAIL";
  return ["S9", status, s9.map(r => [
    `${time(r.t)} unlimitedStorage permission ${r.permission}`,
    `200,000-character write: ${r.largeWrite}`,
    `2-character write: ${r.smallWrite}`,
  ].join(" | "))];
}

// S10: PASS = in each case the tab keeps the id that the call was given, or that tabs.create returned.
function s10Row({ s10 }) {
  const run = s10.runs.at(-1);
  const stable = c => c.finalId !== null && c.finalId === (c.inputId ?? c.returnedId);
  let status = NOT_RUN;
  if (run) status = run.cases.every(stable) ? "PASS" : "FAIL";
  const ids = e => (e.kind === "onReplaced" ? `added ${e.added} removed ${e.removed}` : e.id);
  return ["S10", status, [
    `tabs.onReplaced exists: ${s10.onReplacedExists} | fired ${s10.replaced.length} times${s10.replaced.map(r => `, ${r.removed} -> ${r.added}`).join("")}`,
    ...(run?.cases ?? []).flatMap(c => [
      `${c.name}: ${stable(c) ? "id stable" : "ID CHANGED OR TAB NOT FOUND"} | call ${c.result} | input ${c.inputId ?? "-"}, returned ${c.returnedId ?? "-"}, final ${c.finalId ?? "not found"} | tabs.get(${c.returnedId ?? c.inputId}): ${c.getResult}`,
      `    ${c.events.filter(e => e.kind !== "onUpdated").map(e => `${e.ms} ms ${e.kind} ${ids(e)}`).join(", ") || "no created, removed or replaced event"}`,
    ]),
  ]];
}

// S10 runs in this page and not in the background, because Safari can unload the background during the run.
// Each test URL has its own marker, so a tab is found by its URL and not by its id.
async function runS10() {
  const out = document.querySelector("#s10");
  const runId = Date.now().toString(36);
  const start = Date.now();
  const events = [];
  const cases = [];
  const log = (kind, fields) => events.push({ ms: Date.now() - start, kind, ...fields });
  const listeners = [
    [browser.tabs.onCreated, tab => log("onCreated", { id: tab.id, url: tab.url })],
    [browser.tabs.onRemoved, id => log("onRemoved", { id })],
    [browser.tabs.onReplaced, (added, removed) => log("onReplaced", { added, removed })],
    [browser.tabs.onUpdated, (id, change) => log("onUpdated", { id, status: change.status, url: change.url })],
  ].filter(([event]) => event);
  const findTab = async marker => (await browser.tabs.query({})).find(tab => tab.url?.includes(marker));

  async function runCase(name, marker, inputId, call) {
    out.textContent = `S10 running: ${name}. Do not touch Safari.`;
    const firstEvent = events.length;
    let returnedId = null;
    const result = await callResult(async () => { returnedId = (await call())?.id ?? null; });
    await sleep(500);
    for (let i = 0; i < 20 && (await findTab(marker))?.status !== "complete"; i++) await sleep(250);
    await sleep(1000); // late id changes
    const finalId = (await findTab(marker))?.id ?? null;
    const knownId = returnedId ?? inputId;
    let got = null;
    const getStatus = await callResult(async () => { got = await browser.tabs.get(knownId); });
    const getResult = getStatus === "ok" ? `ok, id ${got?.id}, ${got?.url}` : getStatus;
    cases.push({ name, inputId, returnedId, result, finalId, getResult, events: events.slice(firstEvent) });
    return finalId ?? knownId;
  }

  for (const [event, listener] of listeners) event.addListener(listener);
  const [a, b, c, d] = ["a", "b", "c", "d"].map(letter => `s10=${runId}${letter}`);
  const { tabId: selfId } = await browser.runtime.sendMessage({ type: "s1.check", via: "s10" });
  const site1 = await runCase("(a) tabs.create website", a, null, () => browser.tabs.create({ url: `https://example.com/?${a}` }));
  const site2 = await runCase("(b) tabs.update website to website", b, site1, () => browser.tabs.update(site1, { url: `https://example.org/?${b}` }));
  const page = await runCase("(c) tabs.create extension page", c, null, () => browser.tabs.create({ url: browser.runtime.getURL(`newtab.html?via=s10&${c}`) }));
  const site3 = await runCase("(d) tabs.update extension page to website", d, page, () => browser.tabs.update(page, { url: `https://example.com/?${d}` }));
  const site4 = await runCase("(e) tabs.reload website", b, site2, () => browser.tabs.reload(site2));
  for (const [event, listener] of listeners) event.removeListener(listener);

  await browser.runtime.sendMessage({ type: "s7.query", duringS10: true }); // S7, while the test tabs are open
  const open = (await browser.tabs.query({})).filter(tab => tab.url?.includes(`s10=${runId}`)).map(tab => tab.id);
  for (const id of new Set([...open, site3, site4])) await callResult(() => browser.tabs.remove(id));
  await callResult(() => browser.tabs.update(selfId, { active: true }));
  await browser.runtime.sendMessage({ type: "s10.result", run: { t: start, cases } });
  out.textContent = "S10 done. Continue with the capture step.";
}

function showStorageError(error) {
  storageError = error ?? null;
  document.querySelector("#error").textContent = error ? `Last storage error, ${time(error.t)}: ${error.text}` : "";
}

function render(ev) {
  if (!ev?.s10) return; // no evidence yet, or evidence of an older version that the background did not replace
  latest = ev;
  const rows = [s1Row(ev), s2bRow(ev), s3Row(ev), s4Row(ev), s5Row(ev), s6Row(ev), s7Row(ev), s8Row(ev), s9Row(ev), s10Row(ev)];
  document.querySelector("#rows").replaceChildren(...rows.map(([id, status, lines]) => {
    const tr = document.createElement("tr");
    tr.className = status.split(" ")[0];
    for (const text of [id, status, lines.join("\n")]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    return tr;
  }));
  const { next } = ev.s2b;
  let nextText = "S2b: click Start S2b when the step in docs/SPIKES.md says so.";
  if (next) nextText = next <= STEPS.length ? `THEN (${next} of ${STEPS.length}): ${STEPS[next - 1]}` : "THEN: S2b is done. Click Run S10.";
  document.querySelector("#next").textContent = nextText;
  document.querySelector("#keys").textContent = shortcutLines(ev).join("\n");
}

// The JSON box changes only on load and on Refresh, so a selection in it stays (round 1 X2).
function jsonText() {
  return JSON.stringify({ ...latest, storageError }, null, 1);
}

function fillJson() {
  document.querySelector("#json").value = jsonText();
}

Promise.all([browser.storage.local.get("ev"), browser.storage.session.get("storageError")]).then(([local, session]) => {
  showStorageError(session.storageError);
  render(local.ev);
  fillJson();
});
browser.storage.onChanged.addListener(changes => {
  if (changes.storageError) showStorageError(changes.storageError.newValue);
  if (changes.ev) render(changes.ev.newValue);
});

browser.runtime.sendMessage({ type: "s1.check", via });
document.querySelector("#start").addEventListener("click", () => {
  browser.runtime.sendMessage({ type: "s2b.start" });
});
document.querySelector("#run").addEventListener("click", () => {
  runS10().catch(e => { document.querySelector("#s10").textContent = `S10 stopped: ${e}`; });
});
document.querySelector("#refresh").addEventListener("click", fillJson);
document.querySelector("#copy").addEventListener("click", async () => {
  const result = await callResult(() => navigator.clipboard.writeText(jsonText()));
  document.querySelector("#copied").textContent = `Copy: ${result}`;
});
