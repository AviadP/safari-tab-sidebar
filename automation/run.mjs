// Acceptance checks of the extension in a Safari automation window, through safaridriver (WebDriver, no npm package).
//
// Usage:   node automation/run.mjs > result.json        (about 5 minutes)
// Needs:   Safari > Settings > Developer > "Allow remote automation", and Safari closed before the start.
//          A person at the Mac for the website questions of Safari; the instructions go to stderr.
// Output:  one JSON object on stdout. Exit code 1 if the run stopped, or if a check failed or did not run; else 0.
//
// The runner loads a temporary copy of the extension. The copy has three additions (see makeCopy); all other files are equal.
// It opens only example.com, example.org, github.com and pages of the extension, and it answers no question of Safari.

import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../extension", import.meta.url));
const DRIVER = process.env.SAFARIDRIVER ?? "/usr/bin/safaridriver"; // a fake driver can test the runner without Safari
const EXTENSION_FILES = ["manifest.json", "background.js", "shared.js", "shared.css", "content.js", "sidebar.html",
  "sidebar.js", "sidebar.css", "newtab.html", "newtab.js", "newtab.css", "icons"];
const COM = "https://example.com/";
const ORG = "https://example.org/";
const GITHUB = "https://github.com/";
const BAR = "newtab.html?bar=1";
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf"; // element id key of the WebDriver specification
const KEY = { enter: "", escape: "", up: "", down: "" };
// Safari waits up to 2 minutes for the answer to a website question, and tabs.query waits with it.
const SCRIPT_TIMEOUT_MS = 140000;
const REQUEST_TIMEOUT_MS = 150000;
const IDLE_MS = Number(process.env.IDLE_MS ?? 150000);

// Runs in the background page of the copy, after background.js. Its listener returns nothing, so it answers no message.
const BACKGROUND_PROBE = `{
  const channel = new BroadcastChannel("automation");
  const post = (kind, data) => channel.postMessage({ t: Date.now(), kind, ...data });
  post("background.start", {});
  addEventListener("error", event => post("background.error", { text: String(event.message) }));
  addEventListener("unhandledrejection", event => post("background.error", { text: String(event.reason) }));
  browser.runtime.onMessage.addListener((msg, sender) => {
    post("background:" + msg?.type, { url: sender.url, frameId: sender.frameId, tabId: sender.tab?.id, tabUrl: sender.tab?.url });
  });
  browser.storage.session.get("automationOpened").then(async ({ automationOpened }) => {
    if (automationOpened) return;
    await browser.storage.session.set({ automationOpened: true });
    await browser.tabs.create({ url: browser.runtime.getURL("automation.html") });
  });
}
`;

// Runs in automation.html: records all messages and tab events that this page gets.
const RECORDER = `
  window.log = [];
  const add = (kind, data) => { window.log.push({ t: Date.now(), kind, ...data }); };
  window.channel = new BroadcastChannel("automation");
  window.channel.onmessage = event => { window.log.push(event.data); };
  browser.runtime.onMessage.addListener(msg => { add("page:" + msg?.type, {}); });
  browser.tabs.onCreated.addListener(tab => add("onCreated", { id: tab.id }));
  browser.tabs.onUpdated.addListener(id => add("onUpdated", { id }));
  browser.tabs.onActivated.addListener(info => add("onActivated", { id: info.tabId }));
  browser.tabs.onRemoved.addListener(id => add("onRemoved", { id }));
  browser.tabs.onReplaced.addListener((added, removed) => add("onReplaced", { added, removed }));
`;

// In a web page: the elements that the content script added next to <head> and <body>.
const ADDED_ELEMENTS = "[...document.documentElement.children].filter(element => !/^(HEAD|BODY)$/.test(element.tagName))";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const tellPerson = text => console.error(`\n>>> ${text}\n`);
const report = { t: new Date().toISOString(), checks: {}, screenshots: {} };
let origin = "";
let session = "";
let noAnswer = false; // true after a request with no answer; the session is then not usable
let base = ""; // safari-web-extension://…/ of the loaded copy
let control = ""; // window of automation.html; the messages "from an extension page without ?bar" come from it
let current = ""; // the selected window. To select a window activates its tab, so this is done only when it is necessary.
const access = []; // websites that the person allowed

// WebDriver

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer().on("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function request(method, path, body) {
  const name = `${method} ${session ? path.replace(session, "{id}") : path}`;
  let response;
  try {
    response = await fetch(origin + path, {
      method,
      headers: { "content-type": "application/json" },
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    noAnswer = true;
    throw new Error(`${name}: ${e}`, { cause: e });
  }
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${name}: ${value.error}: ${value.message}`);
  return value;
}

const wd = (method, path, body) => request(method, `/session/${session}${path}`, body);
const run = (script, ...args) => wd("POST", "/execute/sync", { script, args });
const handles = () => wd("GET", "/window/handles");

// For a request to a window that the extension can close at the same time.
function ignoreClosedWindow(e) {
  if (noAnswer) throw e;
}

async function switchTo(handle) {
  if (handle === current) return;
  current = "";
  await wd("POST", "/window", { handle });
  current = handle;
}

async function waitFor(read, accept = Boolean, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  let value = await read();
  while (!accept(value) && Date.now() < end) {
    await sleep(200);
    value = await read();
  }
  return value;
}

// The new window that shows "url".
async function findWindow(known, url) {
  const found = await waitFor(async () => {
    for (const handle of (await handles()).filter(h => !known.includes(h))) {
      const actual = await switchTo(handle).then(() => wd("GET", "/url")).catch(ignoreClosedWindow);
      if (actual === url) return handle;
    }
    return "";
  });
  if (!found) throw new Error(`no new tab shows ${url}`);
  return found;
}

async function find(selector) {
  return (await wd("POST", "/element", { using: "css selector", value: selector }))[ELEMENT];
}

async function type(selector, text) {
  await wd("POST", `/element/${await find(selector)}/value`, { text });
}

async function enterFrame(selector) {
  await wd("POST", "/frame", { id: { [ELEMENT]: await find(selector) } });
  current = ""; // the next switchTo must leave the frame
}

async function pointer(x, y, click = false) {
  const actions = [{ type: "pointerMove", duration: 50, x, y, origin: "viewport" }];
  if (click) actions.push({ type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 });
  await wd("POST", "/actions", { actions: [{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions }] });
}

async function screenshot(name) {
  const file = join(tmpdir(), `tab-sidebar-${name}.png`);
  writeFileSync(file, Buffer.from(await wd("GET", "/screenshot"), "base64"));
  report.screenshots[name] = file;
}

// Extension calls from the control page

async function ext(body, ...args) {
  await switchTo(control);
  const script = `const done = arguments[arguments.length - 1];
    (async (...args) => { ${body} })(...arguments).then(value => done({ value }), e => done({ error: String(e) }));`;
  const { value, error } = await wd("POST", "/execute/async", { script, args });
  if (error) throw new Error(error);
  return value;
}

const send = msg => ext("return await browser.runtime.sendMessage(args[0]);", msg);
const getState = async () => (await send({ type: "state.get" })).state;
const stored = key => ext("return (await browser.storage.local.get(args[0]))[args[0]];", key);
const store = values => ext("await browser.storage.local.set(args[0]);", values);
const logSince = t => ext("return window.log.filter(entry => entry.t >= args[0]);", t);
const removeTab = id => ext("await browser.tabs.remove(args[0]);", id);
const createTab = options => ext("return (await browser.tabs.create(args[0])).id;", options);
const getTabs = () => ext(`return (await browser.tabs.query({})).map(({ id, index, windowId, active, url, title, status }) =>
  ({ id, index, windowId, active, url, title, status }));`);

// Sends from the selected page and does not wait for the answer: the background can close this page.
const fire = msg => run("const msg = arguments[0]; setTimeout(() => { browser.runtime.sendMessage(msg).catch(() => {}); }, 50);", msg);

async function openSite(url) {
  const id = await createTab({ url });
  const isReady = tab => tab?.url === url && tab.status === "complete" && tab.title && tab.title !== url;
  const tab = await waitFor(async () => (await getTabs()).find(t => t.id === id), isReady, 20000);
  if (!isReady(tab)) throw new Error(`${url} did not load: ${JSON.stringify(tab)}`);
  return id;
}

async function openPage(path, { index, finalPath = path } = {}) {
  const known = await handles();
  await createTab({ url: base + path, ...(index === undefined ? {} : { index }) });
  const handle = await findWindow(known, base + finalPath);
  const id = (await getTabs()).find(tab => tab.url === base + finalPath)?.id;
  return { handle, id };
}

// Closes all tabs of the automation window but the control page, and deletes the saved data of the copy.
async function reset() {
  await ext(`const own = await browser.tabs.getCurrent();
    const tabs = await browser.tabs.query({ windowId: own.windowId });
    await browser.tabs.remove(tabs.map(tab => tab.id).filter(id => id !== own.id));
    await browser.storage.local.clear();
    await browser.storage.session.remove("bindings");`);
  await sleep(300);
}

// Checks

// "body" returns { pass, ...evidence }; pass null = a measurement. "sites" are the websites that the check needs access to;
// such a check starts with no other tab and no saved data.
async function check(name, covers, body, sites = []) {
  const missing = sites.filter(site => !access.includes(site));
  let result;
  if (noAnswer) {
    result = { pass: null, notRun: "the session does not answer" };
  } else if (missing.length) {
    result = { pass: null, notRun: `no website access: ${missing.join(", ")}` };
  } else {
    try {
      if (sites.length) await reset();
      result = await body();
    } catch (e) {
      result = { pass: false, error: String(e) };
    }
  }
  report.checks[name] = { covers, ...result };
  console.error(`${name}: ${result.notRun ? "not run" : result.pass ?? "measured"}`);
}

// The State shape of plan section 1.3. An empty list means that it is correct.
function stateProblems(state) {
  if (!state) return ["no state"];
  const problems = [];
  const expect = (ok, text) => {
    if (!ok) problems.push(text);
  };
  const isIcon = icon => icon === null || typeof icon === "string";
  expect(Number.isInteger(state.windowId), "windowId");
  expect(Number.isInteger(state.activeTabId), "activeTabId");
  expect(typeof state.hasAccess === "boolean", "hasAccess");
  expect(typeof state.canFavorite === "boolean", "canFavorite");
  for (const list of ["favorites", "pinned"]) {
    expect(Array.isArray(state[list]), list);
    for (const view of state[list] ?? []) {
      expect(typeof view.id === "string" && typeof view.url === "string" && Boolean(view.title), `${list}: id, url or title`);
      expect((view.tabId === null || Number.isInteger(view.tabId)) && isIcon(view.icon), `${list}: tabId or icon`);
    }
  }
  expect(Array.isArray(state.tabs), "tabs");
  for (const view of state.tabs ?? []) {
    expect(Number.isInteger(view.id) && Number.isInteger(view.windowId), "tabs: id or windowId");
    expect(typeof view.url === "string" && Boolean(view.title), "tabs: url or title");
    expect(isIcon(view.icon) && typeof view.active === "boolean", "tabs: icon or active");
  }
  return problems;
}

async function checkPermissions() {
  return ext(`const contains = pattern => browser.permissions.contains({ origins: [pattern] });
    return {
      pass: null,
      allUrls: await contains("<all_urls>"),
      anyScheme: await contains("*://*/*"),
      unknownHost: await contains("https://access-probe.invalid/*"),
      origins: (await browser.permissions.getAll()).origins,
    };`);
}

async function checkStateWithoutWebsite() {
  const response = await send({ type: "state.get" });
  const problems = stateProblems(response.state);
  return { pass: response.ok && !problems.length && !response.state.hasAccess, problems, response };
}

// V2: the probe in the background records the sender of each message.
async function checkSenderUrl() {
  const known = await handles();
  const start = Date.now();
  const response = await send({ type: "tab.new" });
  const bar = await findWindow(known, base + BAR);
  await sleep(1500);
  const page = await run(`return {
    hasFocus: document.hasFocus(), focusedId: document.activeElement?.id, banner: !document.querySelector("#access").hidden };`);
  await fire({ type: "tab.new" }); // in a command bar this must do nothing
  await sleep(1000);
  const tabNewInBarDidNothing = (await handles()).length === known.length + 1;
  await switchTo(bar);
  await wd("DELETE", "/window");
  current = "";
  const senders = (await logSince(start)).filter(entry => entry.kind.startsWith("background:"));
  const urls = [...new Set(senders.map(entry => entry.url))];
  return {
    pass: response.ok && [BAR, "sidebar.html?bar=1", "automation.html"].every(path => urls.includes(base + path))
      && tabNewInBarDidNothing && page.banner,
    urls, tabNewInBarDidNothing, page, senders,
  };
}

async function checkBarOpen() {
  const before = await getTabs();
  await openPage("newtab.html", { index: 1, finalPath: BAR });
  const after = await getTabs();
  const bars = after.filter(tab => tab.url === base + BAR);
  await ext("await browser.tabs.remove(args[0]);", bars.map(tab => tab.id));
  return { pass: after.length === before.length + 1 && bars.length === 1 && bars[0].index === 1, before, after };
}

// Plan A1 with a website tab and no grant: state.get makes Safari ask, and it waits for the answer.
async function checkStateWithWebsite(url) {
  tellPerson(`Safari can now ask about access to ${new URL(url).hostname}. Select "Always Allow on Every Website" if it is there; `
    + "if not, the answer that always allows this website. Click only in the question. You have 2 minutes.");
  const id = await createTab({ url });
  await sleep(3000);
  const asked = Date.now();
  const response = await send({ type: "state.get" });
  const answerMs = Date.now() - asked;
  const allowed = await ext("return await browser.permissions.contains({ origins: [args[0]] });", `${url}*`);
  if (allowed) access.push(url);
  await removeTab(id);
  const problems = stateProblems(response.state);
  return {
    pass: response.ok && !problems.length, answerMs, allowed, problems, error: response.error,
    row: response.state?.tabs.find(tab => tab.id === id), hasAccess: response.state?.hasAccess,
  };
}

// WP1 (d), M1. Two requests for one tab that arrive together must make one entry.
async function checkFirstFavorite() {
  const id = await openSite(COM);
  const answers = await ext(`const add = () => browser.runtime.sendMessage({ type: "entry.add", list: "favorites", tabId: args[0] });
    return await Promise.all([add(), add()]);`, id);
  const second = await send({ type: "entry.add", list: "pinned", tabId: id });
  const ownId = (await getTabs()).find(tab => tab.url === `${base}automation.html`).id;
  const extensionPage = await send({ type: "entry.add", list: "pinned", tabId: ownId });
  const { favorites, pinned, tabs } = await getState();
  return {
    pass: answers.filter(answer => answer.ok).length === 1 && second.error === "bad_request" && extensionPage.error === "bad_request"
      && favorites.length === 1 && favorites[0].tabId === id && pinned.length === 0 && !tabs.some(tab => tab.id === id)
      && !(await stored("pinned"))?.length,
    answers, second, extensionPage, favorites, pinned,
  };
}

// WP1 (c)
async function checkCloseBoundTab() {
  const id = await openSite(COM);
  const { entry } = await send({ type: "entry.add", list: "pinned", tabId: id });
  const bound = (await getState()).pinned[0];
  const closed = await send({ type: "tab.close", tabId: id });
  const unbound = (await getState()).pinned[0];
  const missing = await send({ type: "tab.close", tabId: id });
  return {
    pass: bound.tabId === id && closed.ok && unbound.id === entry.id && unbound.tabId === null && missing.error === "not_found",
    bound, unbound, missing,
  };
}

// WP1 (e), M2
async function checkRename() {
  const tabId = await openSite(COM);
  const { entry } = await send({ type: "entry.add", list: "pinned", tabId });
  const rename = async title => ({
    answer: await send({ type: "entry.rename", id: entry.id, title }),
    title: (await getState()).pinned[0].title,
  });
  const nonAscii = await rename("  Über 東京 ✓ ");
  const empty = await rename("   ");
  const long = await rename("東".repeat(300));
  const removed = await send({ type: "entry.remove", id: entry.id });
  const { pinned, tabs } = await getState();
  return {
    pass: nonAscii.answer.ok && nonAscii.title === "Über 東京 ✓" && empty.answer.error === "bad_request"
      && empty.title === "Über 東京 ✓" && long.answer.ok && long.title.length === 200 && removed.ok && pinned.length === 0
      && tabs.some(tab => tab.id === tabId),
    nonAscii, empty, long: { answer: long.answer, length: long.title.length }, removed,
  };
}

async function checkFavoritesLimit() {
  await store({ favorites: Array.from({ length: 12 }, (_, i) => ({ id: `test-${i}`, url: `${ORG}?${i}`, title: `Test ${i}` })) });
  const tabId = await openSite(COM);
  const { canFavorite, favorites } = await getState();
  const thirteenth = await send({ type: "entry.add", list: "favorites", tabId });
  return {
    pass: !canFavorite && favorites.length === 12 && thirteenth.error === "bad_request" && (await stored("favorites")).length === 12,
    canFavorite, thirteenth,
  };
}

// Plan A3
async function checkEntryOpen() {
  const urls = { pinned: COM, favorites: ORG };
  for (const [list, url] of Object.entries(urls)) {
    const tabId = await openSite(url);
    await send({ type: "entry.add", list, tabId });
    await send({ type: "tab.close", tabId });
  }
  const steps = [];
  for (const list of ["pinned", "pinned", "favorites", "favorites", "pinned"]) {
    const { id } = (await getState())[list][0];
    const answer = await send({ type: "entry.open", id });
    const tabs = await waitFor(getTabs, all => all.some(tab => tab.url === urls[list]));
    const { tabId } = (await getState())[list][0];
    steps.push({ list, answer, tabCount: tabs.length, tabId, tabUrl: tabs.find(tab => tab.id === tabId)?.url });
  }
  const [first, again, other, otherAgain, last] = steps;
  return {
    pass: steps.every(step => step.answer.ok && step.tabUrl === urls[step.list]) && first.tabId !== other.tabId
      && again.tabId === first.tabId && last.tabId === first.tabId && otherAgain.tabId === other.tabId
      && again.tabCount === first.tabCount && other.tabCount === first.tabCount + 1 && last.tabCount === other.tabCount,
    steps,
  };
}

// WP1 (f): from a command bar, the URL replaces it; from another page, the URL opens in one more tab.
async function checkTextOpen() {
  await openSite(ORG);
  const bar = await openPage(BAR, { index: 1 });
  const before = await getTabs();
  await switchTo(bar.handle);
  await fire({ type: "text.open", text: "example.com" });
  const after = await waitFor(getTabs, tabs => tabs.some(tab => tab.url === COM) && !tabs.some(tab => tab.id === bar.id));
  const empty = await send({ type: "text.open", text: "   " });
  await send({ type: "text.open", text: COM });
  const outside = await getTabs();
  return {
    pass: after.length === before.length && after.find(tab => tab.url === COM)?.index === 1 && !after.some(tab => tab.id === bar.id)
      && empty.error === "bad_request" && outside.length === after.length + 1
      && outside.some(tab => tab.url === `${base}automation.html`),
    before, after, empty, outside,
  };
}

// WP1 (g), WP3 (c): a click in the sidebar that the command bar embeds also removes the command bar.
async function checkEmbeddedSidebar() {
  const site = await openSite(COM);
  const bar = await openPage(BAR);
  const start = Date.now();
  await switchTo(bar.handle);
  await enterFrame("iframe");
  const clicked = await waitFor(() => run(`
    const row = [...document.querySelectorAll("#tabs li")].find(li => JSON.parse(li.dataset.view).id === arguments[0]);
    if (row) setTimeout(() => row.querySelector(".open").click(), 50);
    return Boolean(row);`, site));
  await sleep(1500);
  const log = await logSince(start);
  const sender = log.find(entry => entry.kind === "background:tab.activate");
  const activated = log.some(entry => entry.kind === "onActivated" && entry.id === site);
  const barRemoved = log.some(entry => entry.kind === "onRemoved" && entry.id === bar.id);
  return { pass: clicked && sender?.url === `${base}sidebar.html?bar=1` && activated && barRemoved, clicked, activated, barRemoved, sender };
}

// WP1 (h). The content script reports the icons: example.com has a "data:" icon, which must not be stored, and github.com has
// an icon on a different host, so its own /favicon.ico must be stored.
async function checkPageIcon() {
  const start = Date.now();
  await openSite(COM);
  const withGithub = access.includes(GITHUB);
  if (withGithub) await openSite(GITHUB);
  await sleep(1000);
  const icons = await stored("icons") ?? {};
  const senders = (await logSince(start)).filter(entry => entry.kind === "background:page.icon");
  return {
    pass: senders.some(sender => sender.url === COM) && !("example.com" in icons)
      && (!withGithub || icons["github.com"] === `${GITHUB}favicon.ico`),
    icons, withGithub, senders,
  };
}

// Plan A2. The control page can see an event a little later than the background, so the limits have a tolerance.
async function checkTabEvents() {
  const steps = [];
  async function measure(name, action, isCorrect) {
    const start = Date.now();
    const result = await action();
    await sleep(2500);
    const log = await logSince(start);
    const events = log.filter(entry => entry.kind.startsWith("on"));
    const broadcasts = log.filter(entry => entry.kind === "page:state.changed").map(entry => entry.t);
    const gaps = broadcasts.slice(1).map((t, i) => t - broadcasts[i]);
    const lastEventToBroadcastMs = events.length && broadcasts.length ? broadcasts.at(-1) - events.at(-1).t : null;
    const stateCorrect = isCorrect(await getState(), result);
    steps.push({
      name, broadcasts: broadcasts.length, events: events.map(entry => entry.kind), gaps, lastEventToBroadcastMs, stateCorrect,
      pass: lastEventToBroadcastMs !== null && lastEventToBroadcastMs > -30 && gaps.every(gap => gap > 80) && stateCorrect,
    });
    return result;
  }
  const id = await measure("open", () => openSite(COM), (state, tabId) => state.tabs.some(tab => tab.id === tabId && tab.url === COM));
  const activate = tabId => ext("await browser.tabs.update(args[0], { active: true });", tabId);
  await activate((await getTabs()).find(tab => tab.url === `${base}automation.html`).id);
  await sleep(500);
  await measure("activate", () => activate(id), state => state.activeTabId === id);
  await measure("close", () => removeTab(id), state => !state.tabs.some(tab => tab.id === id));
  return { pass: steps.every(step => step.pass), steps };
}

// Plan A4, V3. The frame is in a closed shadow root: the page and WebDriver cannot reach it. Evidence:
// 1. the background gets state.get from sidebar.html in a tab of the website;
// 2. a real click at the position of "+ New Tab" makes the frame send tab.new. The sidebar shows this button only after a
//    good answer to state.get. The command bar embeds the same page with the same width, so it gives the position.
async function checkSidebarInWebsite() {
  const bar = await openPage(BAR);
  await switchTo(bar.handle);
  await enterFrame("iframe");
  const button = await waitFor(() => run(`const rect = document.querySelector("#new-tab").getBoundingClientRect();
    return rect.width ? { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) } : null;`));
  await removeTab(bar.id);

  const start = Date.now();
  let known = await handles();
  await openSite(COM);
  await findWindow(known, COM);
  const page = await run(`const added = ${ADDED_ELEMENTS};
    const navigation = performance.getEntriesByType("navigation")[0];
    return {
      innerWidth, addedElements: added.length, visible: added.includes(document.elementFromPoint(120, 200)),
      marginLeft: getComputedStyle(document.documentElement).marginLeft,
      hiddenFromPage: !document.querySelector("iframe") && added.every(element => element.shadowRoot === null),
      domContentLoaded: performance.timeOrigin + navigation.domContentLoadedEventStart };`);
  await screenshot("website");
  known = await handles();
  await pointer(button.x, button.y, true);
  const clickOpenedBar = await findWindow(known, base + BAR).then(() => true, e => {
    if (noAnswer) throw e;
    return false;
  });

  const log = await logSince(start);
  const fromFrame = kind => log.find(entry => entry.kind === kind && entry.url === `${base}sidebar.html` && entry.tabUrl === COM);
  const stateGet = fromFrame("background:state.get");
  const tabNew = fromFrame("background:tab.new");
  return {
    pass: Boolean(stateGet && stateGet.frameId !== 0 && tabNew) && clickOpenedBar && page.addedElements === 1 && page.visible
      && page.hiddenFromPage && page.marginLeft === "240px",
    button, page, clickOpenedBar, stateGet, tabNew,
    stateGetMsAfterDomContentLoaded: stateGet ? Math.round(stateGet.t - page.domContentLoaded) : null, // negative = before it
  };
}

// WP2 (g)
async function checkSidebarMode() {
  const known = await handles();
  await openSite(COM);
  const site = await findWindow(known, COM);
  async function look(pointerX, sidebarMode) {
    if (sidebarMode) await store({ sidebarMode });
    await switchTo(site);
    await pointer(pointerX, 300);
    await sleep(500);
    return run(`return { marginLeft: getComputedStyle(document.documentElement).marginLeft,
      open: ${ADDED_ELEMENTS}.includes(document.elementFromPoint(120, 300)) };`);
  }
  const steps = {
    push: await look(700),
    hover: await look(700, "hover"),
    hoverAtEdge: await look(3),
    hoverAway: await look(700),
    pushAgain: await look(700, "push"),
  };
  const is = (step, marginLeft, open) => step.marginLeft === marginLeft && step.open === open;
  return {
    pass: is(steps.push, "240px", true) && is(steps.hover, "0px", false) && is(steps.hoverAtEdge, "0px", true)
      && is(steps.hoverAway, "0px", false) && is(steps.pushAgain, "240px", true),
    steps,
  };
}

// WP2 (b) to (f), with sidebar.html in a tab of its own.
async function checkSidebarUi() {
  const com = await openSite(COM);
  const org = await openSite(ORG);
  const { handle } = await openPage("sidebar.html");
  const start = Date.now();
  async function click(list, button, url) {
    await switchTo(handle);
    const clicked = await waitFor(() => run(`const [list, button, url] = arguments;
      const row = [...document.querySelectorAll(list + " li")].find(li => JSON.parse(li.dataset.view).url === url);
      const target = row?.querySelector(button);
      target?.click();
      return Boolean(target);`, list, button, url));
    if (!clicked) throw new Error(`no ${button} in ${list} for ${url}`);
  }
  const titled = title => `button[title="${title}"]`;
  const stateWith = accept => waitFor(getState, accept);

  await click("#tabs", titled("Favorite"), COM);
  const favorite = (await stateWith(state => state.favorites.length === 1)).favorites[0];
  await click("#tabs", titled("Pin"), ORG);
  const pinned = (await stateWith(state => state.pinned.length === 1)).pinned[0];
  await click("#pinned", titled("Rename"), ORG);
  await type("#pinned input", `Renamed ✓${KEY.enter}`);
  const renamed = (await stateWith(state => state.pinned[0].title === "Renamed ✓")).pinned[0];
  await click("#pinned", titled("Close tab"), ORG);
  const closedAt = Date.now();
  await waitFor(() => run("return document.querySelector('#pinned button[title=\"Close tab\"]') === null;"));
  const closeMs = Date.now() - closedAt;
  const closed = (await getState()).pinned[0];
  await click("#pinned", ".open", ORG);
  const reopened = (await stateWith(state => state.pinned[0].tabId !== null)).pinned[0];
  await click("#favorites", ".open", COM);
  await sleep(1000);
  const activated = (await logSince(start)).some(entry => entry.kind === "onActivated" && entry.id === com);
  await click("#favorites", titled("Remove favorite"), COM);
  const removed = await stateWith(state => state.favorites.length === 0);
  return {
    pass: favorite?.tabId === com && pinned?.tabId === org && renamed.title === "Renamed ✓" && closeMs < 1000 && closed.tabId === null
      && reopened.tabId !== null && activated && removed.favorites.length === 0 && removed.tabs.some(tab => tab.id === com),
    favorite, pinned, renamed, closeMs, closed, reopened, activated,
  };
}

// WP3 (d) to (i). Enter is never pressed on the "Search the web" row, because google.com is not an allowed website.
async function checkCommandBar() {
  const sites = { [COM]: await openSite(COM), [ORG]: await openSite(ORG) };
  const first = await openPage(BAR, { index: 1 });
  await switchTo(first.handle);
  const rows = () => run(`return [...document.querySelectorAll("#results li")].map(li => ({
    kind: li.querySelector(".kind").textContent, url: li.querySelector(".url").textContent, selected: li.ariaCurrent === "true" }));`);
  await waitFor(rows, list => list.length >= 2);
  const banner = await run("return !document.querySelector('#access').hidden;");
  await screenshot("command-bar");

  await type("#query", "example.org");
  const url = await rows();
  await type("#query", KEY.escape);
  const cleared = await run("return document.querySelector('#query').value;") === "";
  await type("#query", "example d");
  const text = await rows();
  await type("#query", KEY.down);
  const down = await rows();
  await type("#query", KEY.up);
  const up = await rows();
  const start = Date.now();
  await type("#query", KEY.enter).catch(ignoreClosedWindow);
  await sleep(1500);
  const log = await logSince(start);
  const activated = log.some(entry => entry.kind === "onActivated" && entry.id === sites[up[0].url]);
  const barRemoved = log.some(entry => entry.kind === "onRemoved" && entry.id === first.id);

  await removeTab(sites[COM]);
  const second = await openPage(BAR, { index: 1 });
  const before = await getTabs();
  await switchTo(second.handle);
  await type("#query", `example.com${KEY.enter}`).catch(ignoreClosedWindow);
  const after = await waitFor(getTabs, tabs => tabs.some(tab => tab.url === COM) && !tabs.some(tab => tab.id === second.id));
  const { hasAccess } = await getState();

  const isSelected = (list, index) => list.every((row, i) => row.selected === (i === index));
  return {
    pass: banner === !hasAccess && url.length === 2 && url[0].kind === "Open URL" && url[1].kind === "Tab" && url[1].url === ORG
      && cleared && text.length === 3 && text[0].kind === "Tab" && text[1].kind === "Tab" && text[2].kind === "Search the web"
      && isSelected(text, 0) && isSelected(down, 1) && isSelected(up, 0) && activated && barRemoved
      && after.length === before.length && after.find(tab => tab.url === COM)?.index === 1 && !after.some(tab => tab.id === second.id),
    banner, hasAccess, url, cleared, text, down, up, activated, barRemoved, before, after,
  };
}

// Plan A5, M4
async function checkIdle() {
  const start = Date.now();
  await sleep(IDLE_MS);
  const asked = Date.now();
  const response = await send({ type: "state.get" });
  const answerMs = Date.now() - asked;
  const backgroundWasUnloaded = (await logSince(start)).some(entry => entry.kind === "background.start");
  return { pass: response.ok && !stateProblems(response.state).length, answerMs, backgroundWasUnloaded };
}

// P8: errors that the background page did not handle, during the whole run
async function checkBackgroundErrors() {
  const errors = (await logSince(0)).filter(entry => entry.kind === "background.error");
  return { pass: errors.length === 0, errors };
}

// The run

function makeCopy() {
  const copy = mkdtempSync(join(tmpdir(), "tab-sidebar-"));
  for (const file of EXTENSION_FILES) cpSync(join(ROOT, file), join(copy, file), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(copy, "manifest.json"), "utf8"));
  manifest.background.scripts.push("automation.js");
  writeFileSync(join(copy, "manifest.json"), JSON.stringify(manifest));
  writeFileSync(join(copy, "automation.js"), BACKGROUND_PROBE);
  writeFileSync(join(copy, "automation.html"), "<!DOCTYPE html><html><meta charset=\"utf-8\"><title>Automation</title></html>");
  report.version = manifest.version;
  report.copyChanges = [
    "manifest.json: automation.js is added to background.scripts",
    "automation.js (new): reports each message sender and each background error, and opens automation.html one time",
    "automation.html (new): an empty page from which the runner sends messages",
  ];
  return copy;
}

// The background of the copy opens automation.html, and its address gives the base URL of the extension.
async function findControlPage() {
  const found = await waitFor(async () => {
    for (const handle of await handles()) {
      await switchTo(handle);
      const url = await wd("GET", "/url");
      if (url.endsWith("/automation.html")) return { handle, url };
    }
    return null;
  });
  if (!found) throw new Error("the background did not open automation.html");
  control = found.handle;
  base = new URL("automation.html", found.url).href.replace("automation.html", "");
  report.base = base;
  await switchTo(control);
  await run(RECORDER);
}

const copy = makeCopy();
const port = await freePort();
origin = `http://localhost:${port}`;
const driver = spawn(DRIVER, ["-p", String(port)], { stdio: "ignore" });

async function finish() {
  const path = `/session/${session}`;
  if (session) await request("DELETE", path).catch(e => { report.sessionDeleteError = String(e); });
  session = "";
  driver.kill();
  rmSync(copy, { recursive: true, force: true });
}
process.on("SIGINT", () => finish().then(() => process.exit(130)));
process.on("SIGTERM", () => finish().then(() => process.exit(143)));

try {
  await waitFor(() => fetch(`${origin}/status`).then(response => response.ok, () => false));
  const created = await request("POST", "/session", { capabilities: { alwaysMatch: { browserName: "Safari" } } });
  session = created.sessionId;
  report.browser = created.capabilities.browserVersion;
  await wd("POST", "/timeouts", { script: SCRIPT_TIMEOUT_MS });
  await wd("POST", "/window/rect", { width: 1200, height: 800 });
  await wd("POST", "/webextension", { type: "path", path: copy });
  await findControlPage();

  await check("permissionsBefore", "V1, WP1 (k) first part", checkPermissions);
  await check("stateWithoutWebsite", "A1, WP1 (b)", checkStateWithoutWebsite);
  await check("senderUrl", "V2, WP1 (g), tab.new, WP3 (i) before the grant", checkSenderUrl);
  await check("barOpen", "WP1 (f) bar.open", checkBarOpen);
  for (const url of [COM, ORG, GITHUB]) {
    await check(`stateWithWebsite ${new URL(url).hostname}`, "A1", () => checkStateWithWebsite(url));
  }
  report.access = access;
  await check("permissionsAfter", "V1 second part, only if the person allowed every website", checkPermissions);
  await check("firstFavorite", "WP1 (d), M1", checkFirstFavorite, [COM]);
  await check("closeBoundTab", "WP1 (c)", checkCloseBoundTab, [COM]);
  await check("rename", "WP1 (e), M2", checkRename, [COM]);
  await check("favoritesLimit", "entry.add limit, canFavorite", checkFavoritesLimit, [COM]);
  await check("entryOpen", "A3", checkEntryOpen, [COM, ORG]);
  await check("textOpen", "WP1 (f) text.open", checkTextOpen, [COM, ORG]);
  await check("embeddedSidebar", "WP1 (g), WP3 (c)", checkEmbeddedSidebar, [COM]);
  await check("pageIcon", "WP1 (h)", checkPageIcon, [COM]);
  await check("tabEvents", "A2", checkTabEvents, [COM]);
  await check("sidebarInWebsite", "A4, V3, WP2 (a)", checkSidebarInWebsite, [COM]);
  await check("sidebarMode", "WP2 (g)", checkSidebarMode, [COM]);
  await check("sidebarUi", "WP2 (b) to (f)", checkSidebarUi, [COM, ORG]);
  await check("commandBar", "WP3 (d), (e), (f), (h), (i)", checkCommandBar, [COM, ORG]);
  await check("idle", "A5, WP1 (j)", checkIdle);
  await check("backgroundErrors", "P8", checkBackgroundErrors);
} catch (e) {
  report.error = String(e);
} finally {
  await finish();
  const names = accept => Object.entries(report.checks).filter(([, result]) => accept(result)).map(([name]) => name);
  report.summary = {
    passed: names(result => result.pass === true),
    failed: names(result => result.pass === false),
    measured: names(result => result.pass === null && !result.notRun),
    notRun: names(result => result.notRun),
  };
  if (report.error || report.summary.failed.length || report.summary.notRun.length) process.exitCode = 1;
  console.log(JSON.stringify(report, null, 1));
}
