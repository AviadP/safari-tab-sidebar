// Runs background.js against a small fake of the Safari API. Usage: node --test test/
// The names (c), (d), ... are the WP1 acceptance criteria of docs/PLAN.md, and M1, M3, ... its measured facts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { compileFunction } from "node:vm";

// Safari loads background.js as a classic script. Here it is a function body with "browser" as the parameter.
const runBackground = compileFunction(readFileSync(new URL("../extension/background.js", import.meta.url), "utf8"), ["browser"], {
  filename: "background.js",
});
const BASE_URL = "safari-web-extension://0f3c/";
const BAR_URL = `${BASE_URL}newtab.html?bar=1`;

mock.timers.enable({ apis: ["setTimeout"] });

// Lets all pending promises finish. setImmediate is not mocked.
async function settle() {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
}

function createEvent() {
  const listeners = [];
  return {
    addListener: listener => listeners.push(listener),
    fire: (...args) => Promise.all(listeners.map(listener => listener(...args))),
  };
}

// M1: in one result, all empty arrays are one shared object, and all empty objects too.
function createStorageArea(name, onChanged) {
  const data = new Map();
  return {
    writes: [],
    async get(keys) {
      const emptyArray = [];
      const emptyObject = {};
      const shareEmpty = (key, value) => {
        if (value === null || typeof value !== "object" || Object.keys(value).length) return value;
        return Array.isArray(value) ? emptyArray : emptyObject;
      };
      const stored = [keys].flat().filter(key => data.has(key));
      return Object.fromEntries(stored.map(key => [key, JSON.parse(data.get(key), shareEmpty)]));
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, JSON.stringify(value));
        this.writes.push(key);
      }
      onChanged.fire(items, name);
    },
  };
}

function createBrowser() {
  const tabs = []; // in display order for each window
  let lastTabId = 100;
  const isExtensionUrl = url => url.startsWith(BASE_URL);
  const events = Object.fromEntries(["onCreated", "onRemoved", "onUpdated", "onActivated", "onMoved", "onReplaced"]
    .map(name => [name, createEvent()]));
  const storageChanged = createEvent();

  const view = tab => ({ ...tab, index: tabs.filter(other => other.windowId === tab.windowId).indexOf(tab) });
  const getTab = id => {
    const tab = tabs.find(other => other.id === id);
    if (!tab) throw new Error("Tab not found");
    return tab;
  };
  const activate = tab => {
    for (const other of tabs) if (other.windowId === tab.windowId) other.active = other === tab;
  };
  // M3: the tab gets a new id, and onReplaced fires before onRemoved of the old id.
  const replaceId = tab => {
    const removed = tab.id;
    tab.id = ++lastTabId;
    events.onCreated.fire(view(tab));
    events.onReplaced.fire(tab.id, removed);
    events.onRemoved.fire(removed, {});
  };

  const browser = {
    sent: [],
    allowedOrigins: [],
    focusedWindowId: 1,
    runtime: {
      getURL: path => BASE_URL + path,
      onMessage: createEvent(),
    },
    storage: {
      local: createStorageArea("local", storageChanged),
      session: createStorageArea("session", storageChanged),
      onChanged: storageChanged,
    },
    permissions: {
      async contains({ origins }) {
        return origins.every(origin => browser.allowedOrigins.includes(origin));
      },
    },
    commands: { onCommand: createEvent() },
    action: { onClicked: createEvent() },
    windows: {
      async update(id, { focused }) {
        if (focused) browser.focusedWindowId = id;
      },
    },
    tabs: {
      ...events,
      async query({ windowType }) {
        return tabs.filter(tab => !windowType || (tab.windowId === 99 ? "popup" : "normal") === windowType).map(view);
      },
      async create({ url, windowId = 1, index = Infinity, title = "", active = true, incognito = false }) {
        const tab = { id: ++lastTabId, windowId, url, title, active: false, incognito };
        const next = tabs.filter(other => other.windowId === windowId)[index];
        tabs.splice(next ? tabs.indexOf(next) : tabs.length, 0, tab);
        if (active) activate(tab);
        events.onCreated.fire(view(tab));
        if (isExtensionUrl(url)) replaceId(tab);
        return view(tab);
      },
      async update(id, { url, active }) {
        const tab = getTab(id);
        const oldView = view(tab);
        if (active) activate(tab);
        if (url) {
          const changesId = isExtensionUrl(tab.url) && !isExtensionUrl(url);
          tab.url = url;
          if (changesId) replaceId(tab);
        }
        return oldView;
      },
      async remove(id) {
        const [removed] = tabs.splice(tabs.indexOf(getTab(id)), 1);
        const neighbour = tabs.find(tab => tab.windowId === removed.windowId);
        if (removed.active && neighbour) activate(neighbour);
        events.onRemoved.fire(id, {});
      },
    },
  };
  return browser;
}

// Starts background.js. "send" sends a message as a page in the given tab.
function start() {
  const browser = createBrowser();
  browser.runtime.sendMessage = async msg => {
    browser.sent.push(msg);
    throw new Error("No receiver"); // as with no open UI page
  };
  runBackground(browser);

  const send = async (tab, msg, url = `${BASE_URL}sidebar.html`) => {
    const [response] = await browser.runtime.onMessage.fire(msg, { url, tab });
    await settle();
    return response;
  };
  const getState = async tab => (await send(tab, { type: "state.get" })).state;
  const openTab = (url, fields) => browser.tabs.create({ url, ...fields });
  const findTabs = async url => (await browser.tabs.query({})).filter(tab => tab.url === url);
  return { browser, send, getState, openTab, findTabs };
}

test("state.get lists the tabs of all normal windows, in window then index order", async () => {
  const { getState, openTab } = start();
  const c = await openTab("https://c.example/", { windowId: 2, title: "C" });
  const a = await openTab("https://a.example/", { title: "A" });
  const b = await openTab("https://b.example/x", { title: "https://b.example/x" });
  await openTab("https://popup.example/", { windowId: 99, title: "Popup" });

  const state = await getState(a);
  assert.deepEqual(state.tabs, [
    { id: a.id, windowId: 1, title: "A", url: "https://a.example/", icon: null, active: false },
    { id: b.id, windowId: 1, title: "b.example", url: "https://b.example/x", icon: null, active: true },
    { id: c.id, windowId: 2, title: "C", url: "https://c.example/", icon: null, active: true },
  ]);
  assert.equal(state.windowId, 1);
  assert.equal(state.activeTabId, b.id);
  assert.equal(state.canFavorite, true);
});

// This does not prove that Safari gives this answer after the all-websites grant (V1).
test("hasAccess is the answer of permissions.contains for <all_urls>", async () => {
  const { browser, getState, openTab } = start();
  const tab = await openTab("https://a.example/");
  assert.equal((await getState(tab)).hasAccess, false);
  browser.allowedOrigins.push("<all_urls>");
  assert.equal((await getState(tab)).hasAccess, true);
});

test("State.tabs has only tabs with the incognito value of the sender tab", async () => {
  const { getState, openTab } = start();
  const normal = await openTab("https://a.example/");
  const secret = await openTab("https://secret.example/", { windowId: 2, incognito: true });
  assert.deepEqual((await getState(normal)).tabs.map(row => row.id), [normal.id]);
  assert.deepEqual((await getState(secret)).tabs.map(row => row.id), [secret.id]);
});

test("a tab with an empty URL (M11) is a normal row and cannot be an entry", async () => {
  const { send, getState, openTab } = start();
  const blank = await openTab("");
  const [row] = (await getState(blank)).tabs;
  assert.deepEqual(row, { id: blank.id, windowId: 1, title: "Untitled", url: "", icon: null, active: true });

  assert.deepEqual(await send(blank, { type: "entry.add", list: "pinned", tabId: blank.id }), { ok: false, error: "bad_request" });
  assert.deepEqual(await send(blank, { type: "page.icon", url: "https://a.example/i.png" }, ""), { ok: true });
  assert.equal((await getState(blank)).tabs[0].icon, null);
  assert.deepEqual(await send(blank, { type: "tab.activate", tabId: blank.id }), { ok: true });
  assert.deepEqual(await send(blank, { type: "tab.close", tabId: blank.id }), { ok: true });
});

test("(c) an entry stays with tabId null after its tab is closed, and entry.open binds a new tab", async () => {
  const { browser, send, getState, openTab, findTabs } = start();
  const ui = await openTab("https://ui.example/");
  const tab = await openTab("https://a.example/", { title: "A" });
  const { entry } = await send(ui, { type: "entry.add", list: "pinned", tabId: tab.id });
  assert.equal(entry.title, "A");

  let state = await getState(ui);
  assert.deepEqual(state.pinned, [{ ...entry, tabId: tab.id, icon: null }]);
  assert.deepEqual(state.tabs.map(row => row.id), [ui.id], "a bound tab is not in the list of tabs");

  await browser.tabs.remove(tab.id);
  state = await getState(ui);
  assert.deepEqual(state.pinned, [{ ...entry, tabId: null, icon: null }]);

  await send(ui, { type: "entry.open", id: entry.id });
  await send(ui, { type: "entry.open", id: entry.id });
  const opened = await findTabs("https://a.example/");
  assert.equal(opened.length, 1, "the second entry.open activates the bound tab");
  assert.equal((await getState(ui)).pinned[0].tabId, opened[0].id);
});

test("(d) a favorite added when both stored lists are empty shows only in favorites", async () => {
  const { browser, send, getState, openTab } = start();
  await browser.storage.local.set({ favorites: [], pinned: [], icons: {} });
  const tab = await openTab("https://a.example/");
  await send(tab, { type: "entry.add", list: "favorites", tabId: tab.id });

  const state = await getState(tab);
  assert.equal(state.favorites.length, 1);
  assert.deepEqual(state.pinned, []);
  assert.deepEqual((await browser.storage.local.get("pinned")).pinned, []);
});

test("(e) entry.rename with non-ASCII text, then entry.remove", async () => {
  const { browser, send, getState, openTab } = start();
  const tab = await openTab("https://a.example/", { title: "A" });
  const { entry } = await send(tab, { type: "entry.add", list: "pinned", tabId: tab.id });

  assert.deepEqual(await send(tab, { type: "entry.rename", id: entry.id, title: "  Über 東京 ✓ " }), { ok: true });
  assert.equal((await getState(tab)).pinned[0].title, "Über 東京 ✓");
  for (const title of ["  ", 5, undefined]) {
    assert.deepEqual(await send(tab, { type: "entry.rename", id: entry.id, title }), { ok: false, error: "bad_request" });
  }

  await send(tab, { type: "entry.rename", id: entry.id, title: `  ${"x".repeat(199)}🎉` });
  assert.equal((await getState(tab)).pinned[0].title, `${"x".repeat(199)}\uFFFD`, "cut to 200, half of the emoji repaired");

  assert.deepEqual(await send(tab, { type: "entry.remove", id: entry.id }), { ok: true });
  const state = await getState(tab);
  assert.deepEqual(state.pinned, []);
  assert.deepEqual(state.tabs.map(row => row.id), [tab.id], "the tab stays open");
  assert.deepEqual((await browser.storage.session.get("bindings")).bindings, {});
});

test("(f) bar.open and text.open from a ?bar=1 page replace the sender tab at the same index (M3)", async () => {
  const { send, openTab, findTabs, browser } = start();
  await openTab("https://first.example/");
  const override = await openTab(`${BASE_URL}newtab.html`, { index: 1 });
  await openTab("https://last.example/");
  assert.equal(override.index, 1);

  await send(override, { type: "bar.open" }, `${BASE_URL}newtab.html`);
  const [bar] = await findTabs(BAR_URL);
  assert.equal(bar.index, 1);
  assert.deepEqual(await findTabs(`${BASE_URL}newtab.html`), []);

  await send(bar, { type: "text.open", text: "example.com" }, BAR_URL);
  const urls = (await browser.tabs.query({})).map(tab => tab.url);
  assert.deepEqual(urls, ["https://first.example/", "https://example.com", "https://last.example/"]);
});

test("entry.open from the sidebar in the command bar replaces the bar and binds the new id", async () => {
  const { browser, send, getState, openTab, findTabs } = start();
  const ui = await openTab("https://ui.example/");
  const tab = await openTab("https://a.example/");
  const { entry } = await send(ui, { type: "entry.add", list: "favorites", tabId: tab.id });
  await browser.tabs.remove(tab.id);
  const frameUrl = `${BASE_URL}sidebar.html?bar=1`;

  await send(await openTab(BAR_URL), { type: "entry.open", id: entry.id }, frameUrl);
  const [opened] = await findTabs("https://a.example/");
  assert.equal((await getState(ui)).favorites[0].tabId, opened.id);
  assert.deepEqual(await findTabs(BAR_URL), []);

  await send(await openTab(BAR_URL, { windowId: 2 }), { type: "entry.open", id: entry.id }, frameUrl);
  assert.equal((await findTabs("https://a.example/")).length, 1);
  assert.deepEqual(await findTabs(BAR_URL), [], "to activate a tab also removes the bar");
  assert.equal(browser.focusedWindowId, 1);
});

test("a web page that embeds sidebar.html?bar=1 is not a command bar", async () => {
  const { browser, send, openTab } = start();
  const page = await openTab("https://evil.example/");
  const other = await openTab("https://a.example/");
  const frameUrl = `${BASE_URL}sidebar.html?bar=1`;
  await send(page, { type: "tab.activate", tabId: other.id }, frameUrl);
  await send(page, { type: "text.open", text: "example.com" }, frameUrl);
  const urls = (await browser.tabs.query({})).map(tab => tab.url);
  assert.deepEqual(urls, ["https://evil.example/", "https://a.example/", "https://example.com"]);
});

test("tab.new opens a command bar, but does nothing in a command bar", async () => {
  const { send, openTab, findTabs } = start();
  const page = await openTab("https://a.example/");
  assert.deepEqual(await send(page, { type: "tab.new" }), { ok: true });
  const bars = await findTabs(BAR_URL);
  assert.equal(bars.length, 1);
  assert.deepEqual(await send(bars[0], { type: "tab.new" }, `${BASE_URL}sidebar.html?bar=1`), { ok: true });
  assert.deepEqual(await findTabs(BAR_URL), bars);
});

test("text.open makes a URL or a search from the text, in a new tab if the sender is not the bar", async () => {
  const { browser, send, openTab } = start();
  const ui = await openTab("https://ui.example/");
  const cases = {
    "example.com": "https://example.com",
    " http://a.example/x ": "http://a.example/x",
    localhost: "https://localhost",
    "hello world": "https://www.google.com/search?q=hello%20world",
    "what is example.com": "https://www.google.com/search?q=what%20is%20example.com",
    "HTTPS://a.example": "HTTPS://a.example",
    "javascript://x": "https://www.google.com/search?q=javascript%3A%2F%2Fx",
    "file:///etc/hosts": "https://www.google.com/search?q=file%3A%2F%2F%2Fetc%2Fhosts",
    "example.com:99999": "https://www.google.com/search?q=example.com%3A99999",
    "std::vector.push": "https://www.google.com/search?q=std%3A%3Avector.push",
    "c++&x=1": "https://www.google.com/search?q=c%2B%2B%26x%3D1",
  };
  for (const [text, url] of Object.entries(cases)) {
    assert.deepEqual(await send(ui, { type: "text.open", text }), { ok: true });
    assert.equal((await browser.tabs.query({})).at(-1).url, url);
  }
  assert.equal((await browser.tabs.query({})).length, 1 + Object.keys(cases).length);
  for (const text of ["  ", null, undefined]) {
    assert.deepEqual(await send(ui, { type: "text.open", text }), { ok: false, error: "bad_request" });
  }
});

test("page.icon stores an icon only for the https page that sent it, and only from its own host", async () => {
  const { browser, send, openTab } = start();
  const getIcons = async () => (await browser.storage.local.get("icons")).icons;
  const tab = await openTab("https://next.example/"); // the tab already shows the next page
  const sendIcon = (url, pageUrl) => send(tab, { type: "page.icon", url }, pageUrl);

  assert.deepEqual(await sendIcon("https://a.example/i.png", "https://a.example/page"), { ok: true });
  assert.deepEqual(await getIcons(), { "a.example": "https://a.example/i.png" });

  for (const url of ["https://tracker.example/?id=1", "http://tracker.example/", "https://a.example.tracker.example/"]) {
    await browser.storage.local.set({ icons: {} });
    assert.deepEqual(await sendIcon(url, "https://a.example/page"), { ok: true });
    assert.deepEqual(await getIcons(), { "a.example": "https://a.example/favicon.ico" }, url);
  }

  await browser.storage.local.set({ icons: {} });
  assert.deepEqual(await sendIcon("http://a.example/i.png", "https://a.example/"), { ok: true });
  assert.deepEqual(await sendIcon("https://a.example/i.png", "http://a.example/"), { ok: true });
  const secret = await openTab("https://a.example/", { windowId: 2, incognito: true });
  assert.deepEqual(await send(secret, { type: "page.icon", url: "https://a.example/i.png" }, secret.url), { ok: true });
  assert.deepEqual(await getIcons(), {});
});

test("(h) page.icon ignores a URL without a host or with more than 2048 characters, and keeps at most 500 hosts", async () => {
  const { browser, send, getState, openTab } = start();
  const tab = await openTab("https://a.example/page");
  const sendIcon = url => send(tab, { type: "page.icon", url }, tab.url);

  for (const url of ["data:image/png;base64,AAAA", "javascript:alert(1)", `https://a.example/${"x".repeat(2048)}`, 5, undefined]) {
    assert.deepEqual(await sendIcon(url), { ok: true });
  }
  assert.deepEqual(browser.storage.local.writes, []);

  await sendIcon("https://a.example/i.png");
  await sendIcon("https://a.example/i.png");
  assert.deepEqual(browser.storage.local.writes, ["icons"], "an equal value is not written again");
  assert.equal((await getState(tab)).tabs[0].icon, "https://a.example/i.png");

  const full = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`h${i}.example`, "https://x.example/i.png"]));
  await browser.storage.local.set({ icons: full });
  await sendIcon("https://a.example/i.png");
  const { icons } = await browser.storage.local.get("icons");
  assert.equal(Object.keys(icons).length, 500);
  assert.equal(icons["a.example"], "https://a.example/i.png");
  assert.equal(icons["h0.example"], undefined);
});

test("two icons that arrive together are both stored", async () => {
  const { browser, send, openTab } = start();
  const a = await openTab("https://a.example/");
  const b = await openTab("https://b.example/");
  await Promise.all([a, b].map(tab => send(tab, { type: "page.icon", url: `${tab.url}i.png` }, tab.url)));
  const { icons } = await browser.storage.local.get("icons");
  assert.deepEqual(Object.keys(icons), ["a.example", "b.example"]);
});

test("a content script may send only page.icon", async () => {
  const { browser, send, openTab } = start();
  const tab = await openTab("https://evil.example/");
  const messages = [
    { type: "state.get" },
    { type: "bar.open" },
    { type: "tab.new" },
    { type: "tab.activate", tabId: tab.id },
    { type: "tab.close", tabId: tab.id },
    { type: "entry.add", list: "pinned", tabId: tab.id },
    { type: "entry.remove", id: "x" },
    { type: "entry.rename", id: "x", title: "x" },
    { type: "entry.open", id: "x" },
    { type: "text.open", text: "example.com" },
  ];
  for (const url of [tab.url, `https://evil.example/?${BASE_URL}`, undefined]) {
    for (const msg of messages) {
      const [response] = await browser.runtime.onMessage.fire(msg, { url, tab });
      assert.deepEqual(response, { ok: false, error: "bad_request" }, `${msg.type} from ${url}`);
    }
  }
  assert.equal((await browser.tabs.query({})).length, 1);
  assert.deepEqual(await send(tab, { type: "page.icon", url: "https://evil.example/i.png" }, tab.url), { ok: true });
});

test("not_found and bad_request", async () => {
  const { send, openTab } = start();
  const tab = await openTab("https://a.example/");
  const bar = await openTab(BAR_URL);
  const notFound = [
    { type: "tab.activate", tabId: 1 },
    { type: "tab.close", tabId: String(tab.id) },
    { type: "entry.add", list: "pinned", tabId: 1 },
    { type: "entry.remove", id: "x" },
    { type: "entry.rename", id: "x", title: "x" },
    { type: "entry.open", id: "x" },
  ];
  for (const msg of notFound) assert.deepEqual(await send(tab, msg), { ok: false, error: "not_found" }, msg.type);

  const badRequests = [
    { type: "unknown" }, { type: "constructor" }, {}, null, "state.get",
    { type: "entry.add", list: "icons", tabId: tab.id },
    { type: "entry.add", list: "pinned", tabId: bar.id },
  ];
  for (const msg of badRequests) {
    assert.deepEqual(await send(tab, msg), { ok: false, error: "bad_request" }, JSON.stringify(msg));
  }
});

test("favorites are full after 12", async () => {
  const { send, getState, openTab } = start();
  const tabs = [];
  for (let i = 0; i < 13; i++) tabs.push(await openTab(`https://h${i}.example/`));
  for (const tab of tabs.slice(0, 12)) {
    assert.equal((await getState(tab)).canFavorite, true);
    assert.equal((await send(tab, { type: "entry.add", list: "favorites", tabId: tab.id })).ok, true);
  }
  assert.equal((await getState(tabs[12])).canFavorite, false);
  const message = { type: "entry.add", list: "favorites", tabId: tabs[12].id };
  assert.deepEqual(await send(tabs[12], message), { ok: false, error: "bad_request" });
  assert.equal((await send(tabs[12], { ...message, list: "pinned" })).ok, true, "the limit is only for favorites");
});

test("two entry.add requests for one tab that arrive together make one entry", async () => {
  const { send, getState, openTab } = start();
  const tab = await openTab("https://a.example/");
  const message = { type: "entry.add", list: "pinned", tabId: tab.id };
  const [first, second] = await Promise.all([send(tab, message), send(tab, message)]);
  assert.equal(first.ok, true);
  assert.deepEqual(second, { ok: false, error: "bad_request" });
  assert.deepEqual(await send(tab, { ...message, list: "favorites" }), { ok: false, error: "bad_request" });
  const state = await getState(tab);
  assert.deepEqual(state.pinned, [{ ...first.entry, tabId: tab.id, icon: null }]);
  assert.deepEqual(state.favorites, []);

  await send(tab, { type: "entry.remove", id: first.entry.id });
  assert.equal((await send(tab, message)).ok, true, "a tab without an entry can be added again");
});

test("two entry.add requests that arrive together at 11 favorites make 12", async () => {
  const { send, getState, openTab } = start();
  const tabs = [];
  for (let i = 0; i < 13; i++) tabs.push(await openTab(`https://h${i}.example/`));
  const add = tab => send(tab, { type: "entry.add", list: "favorites", tabId: tab.id });
  for (const tab of tabs.slice(0, 11)) await add(tab);
  const responses = await Promise.all(tabs.slice(11).map(add));
  assert.deepEqual(responses.map(response => response.ok), [true, false]);

  const state = await getState(tabs[12]);
  assert.equal(state.favorites.length, 12);
  assert.deepEqual(state.tabs.map(row => row.id), [tabs[12].id], "the refused tab is not bound");
});

test("a binding follows its tab when the id changes (M3)", async () => {
  const { browser, send, getState, openTab, findTabs } = start();
  const ui = await openTab("https://ui.example/");
  const tab = await openTab("https://a.example/");
  const { entry } = await send(ui, { type: "entry.add", list: "pinned", tabId: tab.id });

  await browser.tabs.update(tab.id, { url: `${BASE_URL}newtab.html` });
  const { id: returnedId } = await browser.tabs.update(tab.id, { url: "https://b.example/" });
  await settle();
  const [moved] = await findTabs("https://b.example/");
  assert.equal(returnedId, tab.id);
  assert.notEqual(moved.id, tab.id);
  assert.deepEqual((await getState(ui)).pinned, [{ ...entry, tabId: moved.id, icon: null }]);
});

test("an id change without a binding writes nothing", async () => {
  const { browser, openTab } = start();
  await openTab(BAR_URL);
  await settle();
  assert.deepEqual(browser.storage.session.writes, []);
});

test("state.changed is sent at most one time in 100 ms, and after the last event", async () => {
  const { browser } = start();
  const { onUpdated } = browser.tabs;
  for (let i = 0; i < 5; i++) onUpdated.fire();
  mock.timers.tick(99);
  assert.equal(browser.sent.length, 0);
  mock.timers.tick(1);
  assert.deepEqual(browser.sent, [{ type: "state.changed" }]);

  onUpdated.fire();
  mock.timers.tick(100);
  assert.equal(browser.sent.length, 2);
  mock.timers.tick(1000);
  assert.equal(browser.sent.length, 2);
});

test("the command and the toolbar button change sidebarMode", async () => {
  const { browser } = start();
  const getMode = async () => (await browser.storage.local.get("sidebarMode")).sidebarMode;
  await browser.commands.onCommand.fire("other-command");
  assert.equal(await getMode(), undefined);
  await browser.commands.onCommand.fire("toggle-sidebar");
  assert.equal(await getMode(), "hover");
  await browser.action.onClicked.fire({});
  assert.equal(await getMode(), "push");
});
