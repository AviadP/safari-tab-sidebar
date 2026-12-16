// Sidebar UI. Renders the newest State and sends user actions to the background. Never changes State in place.

let lastRequest = 0;
let renderedRequest = 0;

async function refresh() {
  const request = ++lastRequest;
  const response = await send({ type: "state.get" });
  // Replies can arrive out of order: an old one must not replace a newer one.
  if (!response.ok || request < renderedRequest) return;
  renderedRequest = request;
  render(response.state);
}

// A successful action needs no refresh here: the background sends state.changed.
async function act(message) {
  const response = await send(message);
  if (response.error === "not_found") refresh();
}

function createButton(label, text, onClick) {
  const button = document.createElement("button");
  button.title = label;
  button.ariaLabel = label;
  button.textContent = text;
  button.addEventListener("click", onClick);
  return button;
}

function createRow(view, onOpen, actions) {
  // The second click of a double-click must not open an entry in a second tab.
  const open = createButton(view.title, "", event => {
    if (event.detail < 2) onOpen();
  });
  open.className = "open";
  const title = document.createElement("span");
  title.className = "title";
  title.textContent = view.title;
  open.append(iconElement(view), title);

  const row = document.createElement("li");
  row.ariaCurrent = view.active ? "true" : null;
  row.append(open, ...actions);
  return row;
}

function favoriteTile(entry) {
  return createRow(entry, () => act({ type: "entry.open", id: entry.id }), [
    createButton("Remove favorite", "−", () => act({ type: "entry.remove", id: entry.id })),
  ]);
}

function pinnedRow(entry) {
  const actions = [
    createButton("Rename", "✎", () => startRename(row.querySelector(".open"), entry)),
    createButton("Unpin", "−", () => act({ type: "entry.remove", id: entry.id })),
  ];
  if (entry.tabId !== null) {
    actions.push(createButton("Close tab", "×", () => act({ type: "tab.close", tabId: entry.tabId })));
  }
  const row = createRow(entry, () => act({ type: "entry.open", id: entry.id }), actions);
  return row;
}

function tabRow(tab) {
  const add = list => act({ type: "entry.add", list, tabId: tab.id });
  const actions = [createButton("Close tab", "×", () => act({ type: "tab.close", tabId: tab.id }))];
  // An entry for a new-tab page or for a tab without access has no URL that can be opened again.
  if (/^https?:/.test(tab.url)) {
    const favorite = createButton(tab.canFavorite ? "Favorite" : "Favorites are full", "☆", () => add("favorites"));
    favorite.disabled = !tab.canFavorite;
    actions.unshift(favorite, createButton("Pin", "📌", () => add("pinned")));
  }
  return createRow(tab, () => act({ type: "tab.activate", tabId: tab.id }), actions);
}

function startRename(open, entry) {
  const input = document.createElement("input");
  input.ariaLabel = "New title";
  input.value = entry.title;
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") input.value = entry.title;
    if (event.key === "Enter" || event.key === "Escape") input.blur();
  });
  input.addEventListener("blur", async () => {
    const title = input.value.trim();
    input.replaceWith(open);
    if (title && title !== entry.title) await act({ type: "entry.rename", id: entry.id, title });
    refresh(); // patchList skipped this list during the rename
  });
  open.replaceWith(input);
  input.focus();
  input.select();
}

// Replace only the rows whose data changed, so that a click or focus on the other rows is not lost.
function patchList(selector, views, createItem) {
  const list = document.querySelector(selector);
  if (list.querySelector("input")) return; // rename in progress
  views.forEach((view, index) => {
    const key = JSON.stringify(view);
    const current = list.children[index];
    if (current?.dataset.view === key) return;
    const item = createItem(view);
    item.dataset.view = key;
    if (current) {
      current.replaceWith(item);
    } else {
      list.append(item);
    }
  });
  while (list.children.length > views.length) list.lastElementChild.remove();
}

function render(state) {
  const withActive = entry => ({ ...entry, active: entry.tabId === state.activeTabId });
  const canFavorite = state.canFavorite;
  const tabs = state.tabs.filter(tab => tab.windowId === state.windowId);

  patchList("#favorites", state.favorites.map(withActive), favoriteTile);
  patchList("#pinned", state.pinned.map(withActive), pinnedRow);
  patchList("#tabs", tabs.map(tab => ({ ...tab, canFavorite })), tabRow);
  document.querySelector("main").hidden = false;
}

document.querySelector("#new-tab").addEventListener("click", () => act({ type: "tab.new" }));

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
