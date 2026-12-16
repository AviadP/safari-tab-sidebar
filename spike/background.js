// Throwaway spike for docs/PLAN.md section 4. Only this page writes the evidence (storage.local key "ev").

let lastShot = ""; // in memory on purpose, as in production (PLAN 1.2)
let queue = Promise.resolve();

const ROUND = 3;
const S2B_STEPS = 6; // number of scripted Cmd+T opens, see STEPS in newtab.js
// Dashboard messages that are not events; they stay out of the S4 log (round 1 X3).
const QUIET = new Set(["s2b.put", "page.hidden", "frame.ack"]);

const blank = () => ({
  round: ROUND,
  s1: { marker: Date.now(), previousMarkers: [], installs: [], access: [], first: null },
  s2b: { next: null, opens: {} },
  hidden: [],
  s3: {},
  s3pdf: [],
  s4: { lastStartAt: 0, lastEventAt: 0, best: null },
  s5: [],
  s5registered: [],
  s6: { captures: [], fetches: [], copies: [] },
  s7: { queries: [], titles: [] },
  s8: [],
  s9: [],
  s10: { onReplacedExists: Boolean(browser.tabs.onReplaced), replaced: [], runs: [] },
  log: [],
});

// Run read-modify-write steps one at a time, so events that arrive together do not overwrite each other.
// The JSON copy breaks the shared empty arrays and objects that Safari returns from get (round 1 X1);
// structuredClone would keep them shared. Evidence of an older round is dropped, except its S1 markers.
// The old key is removed first: a set that makes a non-ASCII value much smaller exceeds the quota (X4).
// A failed write is recorded and does not reject, so the caller continues.
function update(change) {
  queue = queue.then(async () => {
    const { ev } = await browser.storage.local.get("ev");
    const stored = JSON.parse(JSON.stringify(ev ?? {}));
    const data = stored.round === ROUND ? { ...blank(), ...stored } : blank();
    if (stored.round !== ROUND) data.s1.previousMarkers = [stored.s1?.previousRoundMarker, stored.s1?.marker].filter(Boolean);
    change(data);
    if (stored.round !== ROUND) await browser.storage.local.remove("ev");
    await browser.storage.local.set({ ev: data });
  }).catch(recordError);
  return queue;
}

// storage.session has its own quota, so the dashboard can show the error when storage.local fails.
async function recordError(e) {
  console.error(e);
  const result = await callResult(() => browser.storage.session.set({ storageError: { t: Date.now(), text: String(e) } }));
  if (result !== "ok") console.error(result);
}

function push(list, item, cap) {
  list.push(item);
  list.splice(0, list.length - cap);
}

function put(map, key, fields, cap) {
  const merged = { ...map[key], ...fields };
  delete map[key];
  map[key] = merged;
  for (const old of Object.keys(map).slice(0, -cap)) delete map[old];
}

function site(url) {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  return { host: parsed?.host || String(url), protocol: parsed?.protocol ?? "" };
}

// S4: gap = time since the previous event; afterStart = the background started again during that gap.
function logEvent(kind, detail) {
  return update(ev => {
    const t = Date.now();
    const gap = ev.s4.lastEventAt ? t - ev.s4.lastEventAt : 0;
    const entry = { t, kind, detail, gap, afterStart: ev.s4.lastStartAt > ev.s4.lastEventAt };
    push(ev.log, entry, 50);
    ev.s4.lastEventAt = t;
    if (!ev.s4.best || gap > ev.s4.best.gap) ev.s4.best = entry;
  });
}

async function capture(url) {
  const t = Date.now();
  lastShot = "";
  const result = await callResult(async () => {
    lastShot = await browser.tabs.captureVisibleTab(null, { format: "png" });
  });
  await update(ev => push(ev.s6.captures, { t, url, result, prefix: lastShot.slice(0, 22), chars: lastShot.length }, 10));
  await browser.tabs.create({ url: browser.runtime.getURL("shot.html") });
}

// S8 (round 1 X1): are empty arrays and objects from storage.local.get one shared object?
async function storageQuirk() {
  await browser.storage.local.set({ s8probe: { a: [], b: [], c: {}, d: {}, e: [0], f: [0] } });
  const { s8probe: probe } = await browser.storage.local.get("s8probe");
  const result = {
    t: Date.now(),
    emptyArraysSame: probe.a === probe.b,
    emptyObjectsSame: probe.c === probe.d,
    nonEmptyArraysSame: probe.e === probe.f,
  };
  probe.a.push(1);
  result.pushToAShowsInB = probe.b.length === 1;
  await update(ev => push(ev.s8, result, 5));
}

// S9 (X4): does unlimitedStorage prevent the quota error when a large non-ASCII value becomes small?
// U+2318 is outside Latin-1, so WebKit must hold the value as a 16-bit string.
async function quotaProbe() {
  const result = {
    t: Date.now(),
    permission: await browser.permissions.contains({ permissions: ["unlimitedStorage"] }),
    largeWrite: await callResult(() => browser.storage.local.set({ s9probe: `${"x".repeat(199999)}\u2318` })),
    smallWrite: await callResult(() => browser.storage.local.set({ s9probe: "ok" })),
  };
  await browser.storage.local.remove("s9probe");
  await update(ev => push(ev.s9, result, 5));
}

async function callResult(call) {
  try {
    await call();
    return "ok";
  } catch (e) {
    return String(e);
  }
}

// S2b: the page that became hidden when this open appeared was the active tab before it.
// The pages report this themselves, because tab ids are not stable (X5).
function previousTab(ev, openId) {
  const openedAt = Number(openId);
  const page = ev.hidden.findLast(h => h.openId !== openId && h.t > openedAt - 3000 && h.t < openedAt + 1500);
  return page ? `${page.kind} ${page.host}` : "other or unknown";
}

const handlers = {
  "cs.hello": (msg, sender) => update(ev => put(ev.s3, site(msg.url).host, {
    protocol: site(msg.url).protocol,
    cs: { t: Date.now(), contentType: msg.contentType, tabId: sender.tab?.id ?? null },
  }, 20)),
  "frame.hello": async (msg, sender) => {
    const tabId = sender.tab?.id ?? null;
    const { host, protocol } = site(msg.origin);
    const frame = { t: Date.now(), tabId, frameId: sender.frameId ?? null, tabUrlSeen: Boolean(sender.tab?.url) };
    await update(ev => put(ev.s3, host, { protocol, frame }, 20));
    browser.runtime.sendMessage({ type: "ping" }).catch(e => logEvent("ping.error", String(e)));
    return { tabId };
  },
  "frame.ack": msg => update(ev => put(ev.s3, site(msg.origin).host, { broadcast: Date.now() }, 20)),
  "s1.check": async (msg, sender) => {
    const access = {
      t: Date.now(),
      allUrls: await browser.permissions.contains({ origins: ["<all_urls>"] }),
      anyScheme: await browser.permissions.contains({ origins: ["*://*/*"] }),
      github: await browser.permissions.contains({ origins: ["https://github.com/*"] }),
      origins: (await browser.permissions.getAll()).origins ?? null,
    };
    await update(ev => {
      push(ev.s1.access, access, 10);
      // The first dashboard open after an install shows what survived, before the user changes a setting.
      const lastInstall = ev.s1.installs.at(-1)?.t ?? 0;
      if (!ev.s1.first || ev.s1.first.t < lastInstall) ev.s1.first = { ...access, via: msg.via };
    });
    return { access, tabId: sender.tab?.id ?? null };
  },
  "page.hidden": msg => update(ev => push(ev.hidden, { t: msg.t, kind: msg.kind, host: msg.host, openId: msg.openId ?? null }, 20)),
  "s2b.start": () => update(ev => { ev.s2b.next = 1; }),
  // S2b: one record for each Cmd+T open. The id is the open time; all pages of one chain use the same id.
  "s2b.put": msg => update(ev => {
    const { opens, next } = ev.s2b;
    const fields = { ...msg.fields, previous: previousTab(ev, msg.id) };
    if (!opens[msg.id]) {
      const step = msg.scripted && next >= 1 && next <= S2B_STEPS ? next : null;
      if (step) ev.s2b.next += 1;
      // Negative = the background started after the page, so this open woke it.
      Object.assign(fields, { step, msSinceBackgroundStart: Number(msg.id) - ev.s4.lastStartAt });
    }
    put(opens, msg.id, fields, 30);
  }),
  "s2b.redirect": async (msg, sender) => ({
    result: await callResult(async () => {
      const { index, windowId, id } = sender.tab;
      await browser.tabs.create({ url: msg.url, index, windowId, active: true });
      await browser.tabs.remove(id);
    }),
  }),
  "s6.fetch": msg => update(ev => push(ev.s6.fetches, { t: Date.now(), result: msg.result }, 10)),
  "s6.copy": msg => update(ev => push(ev.s6.copies, { t: Date.now(), method: msg.method, result: msg.result }, 10)),
  "shot.get": async () => ({ dataUrl: lastShot }),
  "s7.query": async (msg, sender) => {
    const tabs = await browser.tabs.query({});
    // The dashboard tab itself can still be loading, so it does not count as empty.
    const others = tabs.filter(tab => tab.id !== sender.tab?.id);
    const empty = others.filter(tab => !tab.title || !tab.url).map(({ id, title, url }) => ({ id, title, url }));
    await update(ev => push(ev.s7.queries, {
      t: Date.now(),
      duringS10: Boolean(msg.duringS10),
      count: tabs.length,
      senderTabId: sender.tab?.id ?? null,
      emptyTitle: others.filter(tab => !tab.title).length,
      emptyUrl: others.filter(tab => !tab.url).length,
      empty,
    }, 10));
    return { tabs };
  },
  "s10.result": msg => update(ev => push(ev.s10.runs, msg.run, 2)),
};

update(ev => {
  ev.s4.lastStartAt = Date.now();
  push(ev.log, { t: ev.s4.lastStartAt, kind: "bg.start", gap: 0 }, 50);
});

browser.runtime.onInstalled.addListener(({ reason }) => update(ev => {
  push(ev.s1.installs, { t: Date.now(), reason, base: browser.runtime.getURL("") }, 10);
}));

storageQuirk().catch(recordError);
quotaProbe().catch(recordError);
browser.commands.getAll().then(commands => update(ev => { ev.s5registered = commands; }));

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!QUIET.has(msg.type)) logEvent(`msg.${msg.type}`, site(sender.tab?.url ?? sender.url).host);
  return handlers[msg.type]?.(msg, sender);
});

browser.commands.onCommand.addListener(async (command, tab) => {
  logEvent("command", command);
  const [active] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  await update(ev => push(ev.s5, { t: Date.now(), command, activeUrl: active?.url ?? null, argUrl: tab?.url ?? null }, 20));
  if (command === "screenshot") {
    await capture(active?.url ?? null);
    return;
  }
  // Each candidate shortcut is also an open-command-bar fallback for S2.
  await browser.tabs.create({ url: browser.runtime.getURL(`newtab.html?${new URLSearchParams({ via: "command", cmd: command })}`) });
});

browser.action.onClicked.addListener(tab => logEvent("action.onClicked", site(tab?.url).host));

browser.tabs.onCreated.addListener(tab => logEvent("tabs.onCreated", tab.id));
browser.tabs.onRemoved.addListener(tabId => logEvent("tabs.onRemoved", tabId));
browser.tabs.onActivated.addListener(info => logEvent("tabs.onActivated", info.tabId));
browser.tabs.onMoved.addListener(tabId => logEvent("tabs.onMoved", tabId));
// Optional call: an API that Safari does not have must not stop this script.
browser.tabs.onReplaced?.addListener((added, removed) => {
  logEvent("tabs.onReplaced", `added ${added} removed ${removed}`);
  update(ev => push(ev.s10.replaced, { t: Date.now(), added, removed }, 20));
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  logEvent("tabs.onUpdated", `${tabId} ${Object.keys(change).join(",")}`);
  if (change.title) update(ev => push(ev.s7.titles, { t: Date.now(), tabId, title: change.title.slice(0, 60) }, 10));
  if (/\.pdf($|[?#])/i.test(change.url ?? "")) update(ev => push(ev.s3pdf, { t: Date.now(), url: change.url }, 5));
});
