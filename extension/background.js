// The only caller of tabs and windows, and the only writer of storage. Answers the messages of the UI pages.
// Safari unloads this page when it is idle: all state is in storage, and all listeners are registered at the top level.

const SEARCH_URL = "https://www.google.com/search?q=";
const BAR_URL = browser.runtime.getURL("newtab.html?bar=1");
const EXTENSION_URL = browser.runtime.getURL("");
const MAX_FAVORITES = 12;
const MAX_TITLE_LENGTH = 200;
const MAX_ICON_HOSTS = 500;
const MAX_ICON_URL_LENGTH = 2048;
const BROADCAST_INTERVAL_MS = 100;

const LISTS = ["favorites", "pinned"];
// The value of each key that is not in storage yet.
const DEFAULTS = { favorites: [], pinned: [], icons: {}, sidebarMode: "push", bindings: {} };

const OK = { ok: true };
const NOT_FOUND = { ok: false, error: "not_found" };
const BAD_REQUEST = { ok: false, error: "bad_request" };

// Storage

async function read(area, keys) {
  return { ...DEFAULTS, ...await area.get(keys) };
}

// Runs the steps that write storage one at a time, so that two events that arrive together do not overwrite each other.
// A step must not wait for another call of enqueue or update: that call waits for the step.
let lastStep = Promise.resolve();

function enqueue(step) {
  const result = lastStep.then(step);
  lastStep = result.catch(() => {}); // the caller gets the error; the next step must still run
  return result;
}

// Writes change(old value) if it is different. Call it only in a step of enqueue.
// "change" must return a new value and never change the old one in place: in a Safari storage result,
// all empty arrays are one shared object, and all empty objects too.
async function write(area, key, change) {
  const oldValue = (await read(area, key))[key];
  const newValue = change(oldValue);
  if (JSON.stringify(newValue) !== JSON.stringify(oldValue)) await area.set({ [key]: newValue });
}

function update(area, key, change) {
  return enqueue(() => write(area, key, change));
}

function toggleSidebar() {
  return update(browser.storage.local, "sidebarMode", mode => (mode === "hover" ? "push" : "hover"));
}

async function findEntry(id) {
  const { favorites, pinned } = await read(browser.storage.local, LISTS);
  return [...favorites, ...pinned].find(entry => entry.id === id);
}

// Tabs

// A tab without access has an empty URL.
function hostOf(url) {
  return URL.canParse(url) ? new URL(url).host : "";
}

function isWebUrl(url) {
  return typeof url === "string" && /^https?:\/\//.test(url);
}

function isHttpsUrl(url) {
  return typeof url === "string" && url.startsWith("https://");
}

// During a load, a tab can have its URL as its title.
function titleOf(tab) {
  if (tab.title && tab.title !== tab.url) return tab.title;
  return hostOf(tab.url) || "Untitled";
}

// The cut can split an emoji in two; toWellFormed repairs the half that stays.
function cutTitle(title) {
  return title.slice(0, MAX_TITLE_LENGTH).toWellFormed();
}

async function findTab(id) {
  const tabs = await browser.tabs.query({});
  return tabs.find(tab => tab.id === id);
}

// The command-bar page and the sidebar that it embeds both have "?bar=1". Their tab is used up by the next action.
// A web page can also embed "sidebar.html?bar=1", so the tab itself must show an extension page.
function isInBar(sender) {
  return sender.tab.url.startsWith(EXTENSION_URL) && new URL(sender.url).searchParams.has("bar");
}

// A tab gets a new id when it goes from an extension page to a website, so a URL is never loaded into an existing tab.
async function replaceTab(tab, url) {
  const newTab = await browser.tabs.create({ url, windowId: tab.windowId, index: tab.index });
  await browser.tabs.remove(tab.id);
  return newTab;
}

function openFrom(sender, url) {
  if (isInBar(sender)) return replaceTab(sender.tab, url);
  return browser.tabs.create({ url, windowId: sender.tab.windowId });
}

async function activateFrom(sender, tab) {
  await browser.tabs.update(tab.id, { active: true });
  await browser.windows.update(tab.windowId, { focused: true });
  if (isInBar(sender) && tab.id !== sender.tab.id) await browser.tabs.remove(sender.tab.id);
}

// Only http and https URLs are opened; all other text is a search.
// newtab.js must use exactly this test for the label of its last row (plan 1.3).
function urlFromText(text) {
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  const url = hasScheme ? text : `https://${text}`;
  const isUrl = !/\s/.test(text) && (hasScheme || text.includes(".") || text === "localhost")
    && URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol);
  return isUrl ? url : SEARCH_URL + encodeURIComponent(text);
}

// State

// To verify in Safari with the "Always Allow on Every Website" grant (plan D9, V1).
function hasAllWebsitesAccess() {
  return browser.permissions.contains({ origins: ["<all_urls>"] });
}

async function buildState({ windowId, incognito }) {
  const [tabs, normalTabs, hasAccess, { favorites, pinned, icons }, { bindings }] = await Promise.all([
    browser.tabs.query({}),
    browser.tabs.query({ windowType: "normal" }),
    hasAllWebsitesAccess(),
    read(browser.storage.local, [...LISTS, "icons"]),
    read(browser.storage.session, "bindings"),
  ]);

  const openTabIds = new Set(tabs.map(tab => tab.id));
  // hasOwn: a host can have the name of an Object.prototype property, for example "constructor".
  const iconOf = url => (Object.hasOwn(icons, hostOf(url)) ? icons[hostOf(url)] : null);
  const viewEntry = entry => ({
    ...entry,
    tabId: openTabIds.has(bindings[entry.id]) ? bindings[entry.id] : null,
    icon: iconOf(entry.url),
  });
  const viewTab = tab => ({
    id: tab.id,
    windowId: tab.windowId,
    title: titleOf(tab),
    url: tab.url,
    icon: iconOf(tab.url),
    active: tab.active,
  });

  const favoriteViews = favorites.map(viewEntry);
  const pinnedViews = pinned.map(viewEntry);
  const boundTabIds = new Set([...favoriteViews, ...pinnedViews].map(view => view.tabId));
  return {
    windowId,
    activeTabId: tabs.find(tab => tab.windowId === windowId && tab.active).id,
    hasAccess,
    canFavorite: favorites.length < MAX_FAVORITES,
    favorites: favoriteViews,
    pinned: pinnedViews,
    tabs: normalTabs
      .filter(tab => !boundTabIds.has(tab.id) && tab.incognito === incognito)
      .sort((a, b) => a.windowId - b.windowId || a.index - b.index)
      .map(viewTab),
  };
}

// Sent at the end of each interval that had an event, so the last event always gets a broadcast.
let broadcastTimer = null;

function broadcast() {
  if (broadcastTimer !== null) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    browser.runtime.sendMessage({ type: "state.changed" }).catch(() => {}); // rejects when no UI page is open
  }, BROADCAST_INTERVAL_MS);
}

// Messages

const handlers = {
  async "state.get"(msg, sender) {
    return { ok: true, state: await buildState(sender.tab) };
  },

  async "bar.open"(msg, sender) {
    await replaceTab(sender.tab, BAR_URL);
    return OK;
  },

  async "tab.new"(msg, sender) {
    if (isInBar(sender)) return OK; // the sender is already a command bar
    await browser.tabs.create({ url: BAR_URL, windowId: sender.tab.windowId });
    return OK;
  },

  async "tab.activate"({ tabId }, sender) {
    const tab = await findTab(tabId);
    if (!tab) return NOT_FOUND;
    await activateFrom(sender, tab);
    return OK;
  },

  async "tab.close"({ tabId }) {
    if (!await findTab(tabId)) return NOT_FOUND;
    await browser.tabs.remove(tabId);
    return OK;
  },

  async "entry.add"({ list, tabId }) {
    if (!LISTS.includes(list)) return BAD_REQUEST;
    const tab = await findTab(tabId);
    if (!tab) return NOT_FOUND;
    if (!isWebUrl(tab.url)) return BAD_REQUEST;

    // The checks and both writes are one step, so that two requests that arrive together cannot both pass.
    return enqueue(async () => {
      const { favorites, pinned } = await read(browser.storage.local, LISTS);
      const { bindings } = await read(browser.storage.session, "bindings");
      if (list === "favorites" && favorites.length >= MAX_FAVORITES) return BAD_REQUEST;
      if ([...favorites, ...pinned].some(entry => bindings[entry.id] === tab.id)) return BAD_REQUEST;

      const entry = { id: crypto.randomUUID(), url: tab.url, title: cutTitle(titleOf(tab)) };
      // The binding is first, so that no State shows the new entry without its tab.
      await write(browser.storage.session, "bindings", old => ({ ...old, [entry.id]: tab.id }));
      await write(browser.storage.local, list, entries => [...entries, entry]);
      return { ok: true, entry };
    });
  },

  async "entry.remove"({ id }) {
    if (!await findEntry(id)) return NOT_FOUND;
    for (const list of LISTS) {
      await update(browser.storage.local, list, entries => entries.filter(entry => entry.id !== id));
    }
    await update(browser.storage.session, "bindings", bindings =>
      Object.fromEntries(Object.entries(bindings).filter(([entryId]) => entryId !== id)));
    return OK;
  },

  async "entry.rename"({ id, title }) {
    const newTitle = typeof title === "string" ? cutTitle(title.trim()) : "";
    if (!newTitle) return BAD_REQUEST;
    if (!await findEntry(id)) return NOT_FOUND;
    for (const list of LISTS) {
      await update(browser.storage.local, list, entries =>
        entries.map(entry => (entry.id === id ? { ...entry, title: newTitle } : entry)));
    }
    return OK;
  },

  async "entry.open"({ id }, sender) {
    const entry = await findEntry(id);
    if (!entry) return NOT_FOUND;
    const { bindings } = await read(browser.storage.session, "bindings");
    const boundTab = await findTab(bindings[id]);
    if (boundTab) {
      await activateFrom(sender, boundTab);
    } else {
      const newTab = await openFrom(sender, entry.url);
      await update(browser.storage.session, "bindings", old => ({ ...old, [id]: newTab.id }));
    }
    return OK;
  },

  async "text.open"({ text }, sender) {
    const query = typeof text === "string" ? text.trim() : "";
    if (!query) return BAD_REQUEST;
    await openFrom(sender, urlFromText(query));
    return OK;
  },

  // The website controls "url", and the sidebar loads it on other pages. So only the host of the page itself can get
  // these requests, and the hosts of private tabs are not stored.
  async "page.icon"({ url }, sender) {
    if (sender.tab.incognito || !isHttpsUrl(sender.url)) return OK;
    const host = hostOf(sender.url);
    const iconHost = hostOf(url); // "" for a data: URL
    const isOwnHost = iconHost === host;
    if (!iconHost || (isOwnHost && (!isHttpsUrl(url) || url.length > MAX_ICON_URL_LENGTH))) return OK;

    const icon = isOwnHost ? url : `https://${host}/favicon.ico`;
    await update(browser.storage.local, "icons", icons =>
      Object.fromEntries(Object.entries({ ...icons, [host]: icon }).slice(-MAX_ICON_HOSTS)));
    return OK;
  },
};

browser.runtime.onMessage.addListener(async (msg, sender) => {
  const type = msg?.type;
  // Content scripts run inside web pages, so they may only report an icon.
  if (type !== "page.icon" && !sender.url?.startsWith(EXTENSION_URL)) return BAD_REQUEST;
  if (!Object.hasOwn(handlers, type)) return BAD_REQUEST;

  const response = await handlers[type](msg, sender);
  if (response.ok && type.startsWith("entry.")) broadcast();
  return response;
});

// Events

browser.tabs.onCreated.addListener(broadcast);
browser.tabs.onRemoved.addListener(broadcast);
browser.tabs.onUpdated.addListener(broadcast);
browser.tabs.onActivated.addListener(broadcast);
browser.tabs.onMoved.addListener(broadcast);
browser.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  broadcast();
  return update(browser.storage.session, "bindings", bindings =>
    Object.fromEntries(Object.entries(bindings)
      .map(([entryId, tabId]) => [entryId, tabId === removedTabId ? addedTabId : tabId])));
});
browser.storage.onChanged.addListener(broadcast);

browser.commands.onCommand.addListener(command => {
  if (command === "toggle-sidebar") return toggleSidebar();
});
browser.action.onClicked.addListener(toggleSidebar);
