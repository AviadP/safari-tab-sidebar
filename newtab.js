// New-tab page. As the override page it only asks for the redirect, because it gets no keyboard focus.
// As newtab.html?bar=1 it is the command bar. Never changes State in place.
let state = { activeTabId: null, favorites: [], pinned: [], tabs: [] }; // until the first reply
let items = [];
let selected = 0;
let acting = false;
let lastRequest = 0;
let renderedRequest = 0;

async function refresh() {
  const request = ++lastRequest;
  const response = await send({ type: "state.get" });
  // Replies can arrive out of order: an old one must not replace a newer one.
  if (!response.ok || request < renderedRequest) return;
  renderedRequest = request;
  state = response.state;
  document.querySelector("#access").hidden = state.hasAccess;
  updateResults();
}

async function act(message) {
  // The background can need time to wake: a second Enter must not open a second tab.
  if (acting) return;
  acting = true;
  const response = await send(message);
  acting = false;
  if (response.error !== "not_found") return;
  document.querySelector("#query").focus(); // a click on a row took the focus
  refresh();
}

// Keep the same rule as urlFromText() in background.js: the label must tell what the background does with the text.
function isUrl(text) {
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  const url = hasScheme ? text : `https://${text}`;
  return !/\s/.test(text) && (hasScheme || text.includes(".") || text === "localhost")
    && URL.canParse(url) && ["http:", "https:"].includes(new URL(url).protocol);
}

// Lower case, without scheme and "www.", so that "git" is a prefix of "https://www.github.com".
function normalize(text) {
  return text.toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, "");
}

function findMatches(kind, views, text, createMessage) {
  const needle = normalize(text);
  const isPrefix = view => view.title.toLowerCase().startsWith(needle) || normalize(view.url).startsWith(needle);
  return views
    .filter(view => view.title.toLowerCase().includes(needle) || normalize(view.url).includes(needle))
    .sort((a, b) => isPrefix(b) - isPrefix(a))
    .map(view => ({ kind, title: view.title, url: view.url, icon: view.icon, message: createMessage(view) }));
}

function rankItems(text) {
  const tabs = state.tabs.filter(tab => tab.id !== state.activeTabId);
  const openEntry = entry => ({ type: "entry.open", id: entry.id });
  const matches = [
    ...findMatches("Tab", tabs, text, tab => ({ type: "tab.activate", tabId: tab.id })),
    ...findMatches("Pinned", state.pinned, text, openEntry),
    ...findMatches("Favorite", state.favorites, text, openEntry),
  ];
  if (!text) return matches;

  const textItem = { title: text, url: "", icon: null, message: { type: "text.open", text } };
  return isUrl(text)
    ? [{ kind: "Open URL", ...textItem }, ...matches]
    : [...matches, { kind: "Search the web", ...textItem }];
}

function createRow(item) {
  const createSpan = (className, text) => {
    const span = document.createElement("span");
    span.className = className;
    span.textContent = text;
    return span;
  };
  const row = document.createElement("li");
  row.append(iconElement(item), createSpan("title", item.title), createSpan("url", item.url), createSpan("kind", item.kind));
  row.addEventListener("click", () => act(item.message));
  return row;
}

function select(index) {
  selected = index;
  [...document.querySelector("#results").children].forEach((row, i) => {
    row.ariaCurrent = i === index ? "true" : null;
  });
}

function showItems(newItems, index) {
  // Most broadcasts change nothing here. New rows would lose a click that is in progress.
  if (JSON.stringify(newItems) !== JSON.stringify(items)) {
    document.querySelector("#results").replaceChildren(...newItems.map(createRow));
  }
  items = newItems;
  select(index);
}

// For new state: the first row stays the selection, and a row that the user selected with the arrow keys stays selected.
function updateResults() {
  const newItems = rankItems(document.querySelector("#query").value.trim());
  const isSelected = item => item?.kind === items[selected].kind && item.url === items[selected].url;
  const keepIndex = selected === 0 || isSelected(newItems[selected]);
  showItems(newItems, keepIndex ? selected : Math.max(0, newItems.findIndex(isSelected)));
}

function showResultsForQuery() {
  showItems(rankItems(document.querySelector("#query").value.trim()), 0);
  document.querySelector("#results").scrollTop = 0;
}

function onKeyDown(event) {
  if (event.keyCode === 229) return; // the key belongs to an input method, for example for Japanese

  if (event.key === "Enter" && items.length) {
    act(items[selected].message);
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.target.value = "";
    showResultsForQuery();
  } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && items.length) {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    select((selected + step + items.length) % items.length);
    document.querySelector("#results").children[selected].scrollIntoView({ block: "nearest" });
  }
}

function startCommandBar() {
  document.body.append(document.querySelector("template").content);
  const query = document.querySelector("#query");
  query.addEventListener("input", showResultsForQuery);
  query.addEventListener("keydown", onKeyDown);
  query.focus();

  // This listener must return nothing: a return value would answer the messages that are for the background.
  browser.runtime.onMessage.addListener(message => {
    if (message.type === "state.changed" && !document.hidden) refresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  // A page that comes back with the Back button missed all broadcasts.
  window.addEventListener("pageshow", event => {
    if (event.persisted) refresh();
  });

  refresh();
}

if (new URLSearchParams(location.search).has("bar")) {
  startCommandBar();
} else {
  send({ type: "bar.open" });
}
