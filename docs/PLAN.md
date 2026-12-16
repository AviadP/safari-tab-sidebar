# Tab Sidebar, a Safari Web Extension: Implementation Plan

Status: revision 4, 2026-12-16. Revision 3 (2026-12-15) was after the spikes (`docs/SPIKES.md`) and two user decisions (screenshot later; all websites). Revision 4 changes only section 8 and the open questions: the packaging decisions of the user (Q6) and the work package WP5a, "local package" (8.2). Target: Safari 27.2 on macOS 27, loaded with "Add Temporary Extension"; after WP5a also as a local Xcode build.
Scope of version 1: (1) in-page sidebar with Favorites, Pinned and open tabs, (2) new-tab command bar. The screenshot is out of version 1 (section 7).
Work state (2026-12-16): WP0 (spikes) done. WP1, WP2 and WP3 built, reviewed and checked in Safari (`docs/SPIKES.md`, acceptance run 1 and the manual results). WP5a part 1 (layout) done: the extension files are in `extension/`. WP5a part 2 (project in `xcode/`, local build) done: C1 to C9 pass (`docs/SPIKES.md`, "WP5a results"). V5a and V5b measured (`docs/SPIKES.md`): the ad hoc build needs "Allow unsigned extensions" after each Safari start; the Personal Team build stays on with that setting off. The user's daily install is the Personal Team build (the team id is a local change of `project.xcproj`, not committed). Open: the 8-day check of V5b.

## 0. Safari facts

### 0.1 From documentation (read 2026-12-13)

"BCD" is MDN browser-compat-data, path under `https://github.com/mdn/browser-compat-data/blob/main/webextensions/`.
A measured fact (0.2) wins over a row here. Rows F2, F3, F5, F6 and F12 of revision 1 are removed: measured or not used.

| # | Fact | Source |
|---|------|--------|
| F1 | New-tab override key is `chrome_url_overrides.newtab`. It has no effect until the user selects the extension in Safari Settings > General. | BCD `manifest/chrome_url_overrides.json`; https://developer.apple.com/videos/play/wwdc2021/10027/ |
| F4 | `tabs.Tab.favIconUrl` is NOT supported. `tab.url` and `tab.title` are empty strings without host permission for that tab. | BCD `api/tabs.json` |
| F7 | `storage.sync` does not sync. `storage.session` is supported from 16.4. CORRECTED: the `storage.local` quota is 10 MB in the WebKit source, not 5 MB (M2). | BCD `api/storage.json`; WebKit `WebExtensionContext::quotaForStorageType` |
| F8 | `history`, `bookmarks`, `search`, `topSites`, `sessions`, `sidePanel`, `sidebarAction` are NOT supported. | BCD `api/history.json`, `bookmarks.json`, `search.json`, `sidePanel.json`; https://webkit.org/b/276833 |
| F9 | Safari 26+ lets the user change shortcuts in Safari Settings. `commands.update()` is not supported. | https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes; BCD `api/commands.json` |
| F10 | `tabs.captureVisibleTab`: default format is JPEG; `<all_urls>` is not required. CORRECTED: the 2021 report that it fails on extension pages is out of date (M8). | BCD `api/tabs.json`; https://developer.apple.com/forums/thread/677897 |
| F11 | `navigator.clipboard.write` needs a user gesture and a secure context. | https://webkit.org/blog/10855/async-clipboard-api/ |
| F13 | Content scripts do not run on a site until the user grants access from the toolbar button (one time, one day, or all websites). Safari shows a badge on the toolbar button when access is missing. `permissions.request` cannot grant all sites. | https://developer.apple.com/documentation/safariservices/managing-safari-web-extension-permissions; BCD `api/permissions.json` |
| F14 | Safari removes a temporary extension after 24 hours or when Safari quits. "Allow unsigned extensions" resets on quit. | https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension |

### 0.2 Measured in Safari 27.2 (evidence: `docs/SPIKES.md`)

| # | Measured fact | Spike |
|---|---------------|-------|
| M1 | In a `storage.local.get` result, all empty arrays are ONE shared object, and all empty objects too. A `push` to one shows in the others. `structuredClone` keeps them shared; a JSON copy does not. | X1, S8 |
| M2 | `storage.local.set` fails with "Exceeded storage quota" when a write makes a key with non-ASCII text much smaller (WebKit bug). The `unlimitedStorage` permission prevents it. `storage.session` has the same check and no such permission. | X4, S9 |
| M3 | A tab gets a new id only when it goes from an extension page to a website. `tabs.update` then returns the old id and `tabs.get(oldId)` fails. `tabs.onReplaced(added, removed)` fires each time, before `onRemoved` of the old id, also for each new tab that loads an extension page. `tabs.create` returns the final id. Website to website and reload keep the id. | X5, S10 |
| M4 | The background page is unloaded after about 40 to 120 s idle. It wakes for `tabs` events and messages (proven after 547 s). | S4 |
| M5 | The extension iframe works under a strict CSP (github.com). It gets `sender.tab.id`. One broadcast reaches the frames in all tabs, also tabs that are not active. | S3 |
| M6 | The override new-tab page has NO keyboard focus (0 of 6; only the first Cmd+T after a Safari start had it). A navigation of the same tab does not help (0 of 6). A page that the background opens with `tabs.create` has focus from 50 ms (6 of 6 as a redirect, 4 of 4 from a shortcut), and typed text arrives with no click. | S2, S2b |
| M7 | These shortcuts fire, also from the address bar and on extension pages: `Command+Shift+2`, `Alt+Shift+K`, `Ctrl+Shift+9` (= Command), `MacCtrl+Shift+K`. `MacCtrl+S` and `MacCtrl+Shift+T` did not fire (not explained). WebKit allows at most 4 commands with a shortcut. | S5 |
| M8 | `captureVisibleTab(null, {format: "png"})` works from `onCommand`, on `https:` pages and on extension pages. `clipboard.write` with a `ClipboardItem` whose value is a Promise from `fetch(dataUrl)` never settled. | S6 |
| M9 | After a Safari quit and a re-add of the folder: `storage.local`, the new-tab selection and a website grant are all kept. `onInstalled` gives reason `update`. | S1 |
| M10 | `permissions.getAll().origins` lists single-site grants (for example `*://*.github.com/*`). With only such grants, `contains` for `<all_urls>` is `false`. NOT measured: the result with the "Always Allow on Every Website" grant (V1). | S1, S7 |
| M11 | With a grant, `tabs.query` gives title and URL for all website tabs. During a load, `onUpdated` can give the URL as the title for a short time. A blank or Start Page tab has an empty URL. | S7 |
| M12 | `safaridriver` can load the unpacked folder and test background, messages, tab events and the sidebar frame. It cannot fire shortcuts or a real Cmd+T, and cannot answer permission questions. The user's Safari must be closed first. Do not use one tab for an extension page and then a website. | Round 3 automated |

Still to verify (each has an owner step in section 3 or 6):
- V1: which `permissions` call tells that the all-websites grant is there (D9; WP1 criterion (k)).
- V2: `sender.url` of a message contains the query string (`?bar=1`), for the top page and for the embedded frame.
- V3: `content.js` at `document_start` adds the sidebar (the spike used the default `document_idle`).

## 1. Architecture

### 1.1 Components

| Component | Runs in | Job |
|-----------|---------|-----|
| Background (`background.js`) | MV3 non-persistent page | Only caller of `tabs` and `windows`, and only writer of `storage`. Answers UI messages. Sends `state.changed`. Handles `commands` and the toolbar button. |
| Content script (`content.js`, built) | Each web page, top frame | Adds the sidebar iframe, applies `sidebarMode`, reports the page icon. Gets no messages. |
| Sidebar (`sidebar.html`, built) | Extension page in the iframe | Shows Favorites, Pinned, Tabs. Sends user actions. |
| Command bar (`newtab.html`) | Extension page | As override page (no `?bar`): asks for the redirect and shows nothing. As `newtab.html?bar=1`: search field, results, and `sidebar.html?bar=1` in a 240 px iframe. |

Background model: `"background": {"scripts": ["background.js"]}`. Proven by S4 (M4). It can be unloaded at any time, so all state is in `storage`.
Normal state (user decision): the user gives the "Always Allow on Every Website" grant one time from the toolbar button. The extension cannot give it (F13). Single-site grants are not a supported mode, but they must not cause an error.
Limits that stay with the grant: no content script, and thus no sidebar, on the Safari Start Page, Safari's own pages, PDF tabs and pages of other extensions. `content.js` also skips SVG and XML documents.
Without the grant: a site with no access has no sidebar and Safari shows its badge on the toolbar button. The sidebar itself shows no banner; the command-bar page does (D9). A tab without access is a normal row: title by the title rule, letter tile, Close, no Pin and no Favorite button. It can be activated and closed.

### 1.2 State model

`storage.local`:

```js
favorites: Entry[]            // display order, maximum 12 (the limit is only in background.js)
pinned:    Entry[]            // display order
sidebarMode: "push" | "hover" // default "push": a missing value is "push"
icons: { [host: string]: string }  // http(s) icon URL for each host, maximum 500 hosts (drop the oldest key)
// Entry = { id: string /* crypto.randomUUID() */, url: string, title: string }
```

`storage.session`: `bindings: { [entryId: string]: number /* tabId */ }`. ASCII only (M2); it is.

Rules for `background.js`:
1. Never change a value from `storage.get` in place (M1). Build a new value: `[...list, entry]`, `list.filter(...)`, `list.map(...)`, `{ ...map, [key]: value }`. No `push`, `splice`, `delete` or property assignment on it. `structuredClone` is not a fix.
2. An entry has zero or one bound tab. A bound tab is not in the Tabs list. A binding to a tab that `tabs.query` does not return reads as "unbound".
3. `tabs.onReplaced(added, removed)`: if a binding has the value `removed`, write it again with `added` (M3). `tabs.onRemoved` does NOT write `bindings` (rule 2 covers it), so the two handlers cannot overwrite each other.
4. The background never loads a URL into an existing tab. To open a URL "in place" it calls `tabs.create({ url, windowId, index })` first and then `tabs.remove(oldTabId)` (M3, M6). It uses the id that `tabs.create` returns.
5. Write a storage key only when its value changes (each write causes a broadcast).
6. No in-memory state: the page can be unloaded at any time (M4).
7. Constants: `SEARCH_URL = "https://www.google.com/search?q="`, `MAX_FAVORITES = 12`, `BAR_URL = browser.runtime.getURL("newtab.html?bar=1")`.

### 1.3 Message contracts

All code uses the `browser.*` promise API. No `tabs.sendMessage`. No ports.

Request: `browser.runtime.sendMessage({ type, ...fields })`. The background listener returns a Promise of
`{ ok: true, ...result }` or `{ ok: false, error: "not_found" | "bad_request" }`. An unknown `type` gives `bad_request`.
`not_found`: the tab or entry is gone; the UI then sends `state.get`. Handlers do not catch API rejections.
Sender rule (approved 2026-12-15): `page.icon` is the only type that a content script may send. All other types must come from an extension page, that is, `sender.url` starts with `browser.runtime.getURL("")`; if not, the answer is `bad_request`. Content scripts run inside web pages, so they are the less trusted side.
If V2 shows that `sender.url` is not usable: a content script is a sender with `sender.frameId === 0` and a `sender.tab.url` that is not an extension URL.

`inBar` is decided by the background, not by the sender: `inBar = new URL(sender.url).searchParams.has("bar")` (V2), and `sender.tab.url` must start with the extension base URL (a web page that embeds `sidebar.html?bar=1` is not a command bar).
It is true for `newtab.html?bar=1` and for the sidebar that this page embeds as `sidebar.html?bar=1`. No message has a `replace` field.
"Open `url` from the sender" means: if `inBar`, open in place of `sender.tab` (rule 4, same `windowId` and `index`); if not, `tabs.create({ url, windowId: sender.tab.windowId })`.
"Activate tab T from the sender" means: `tabs.update(T, { active: true })`, `windows.update(its windowId, { focused: true })`; then, if `inBar` and T is not `sender.tab.id`, `tabs.remove(sender.tab.id)`.

| `type` | Fields | Result | Background action |
|--------|--------|--------|-------------------|
| `state.get` | none | `state: State` | Build `State` for `sender.tab.windowId`. |
| `bar.open` | none | none | Sent only by the override page. `tabs.create({ url: BAR_URL, windowId, index })` from `sender.tab`, then `tabs.remove(sender.tab.id)`. |
| `tab.new` | none | none | `tabs.create({ url: BAR_URL, windowId: sender.tab.windowId })`. If `inBar`: do nothing (the sender is already a command bar). |
| `tab.activate` | `tabId` | none | Activate the tab from the sender. Missing tab: `not_found`. |
| `tab.close` | `tabId` | none | `tabs.remove`. Missing tab: `not_found`. |
| `entry.add` | `list: "favorites" \| "pinned"`, `tabId` | `entry: Entry` | Make an entry from the tab (URL, and title by the title rule). Bind it to the tab. `bad_request` if the URL is not `http(s)`, if favorites are full, or if the tab is already bound to an entry. These checks run inside the queued write, so two requests that arrive together cannot both pass. |
| `entry.remove` | `id` | none | Delete the entry and its binding. The tab stays open. |
| `entry.rename` | `id`, `title` | none | Set the title (trimmed, then cut to 200 characters; an empty title: `bad_request`). |
| `entry.open` | `id` | none | Bound tab exists: activate it from the sender. If not: open `entry.url` from the sender and bind the new tab. |
| `text.open` | `text` | none | URL test: no space, and it has a `.` or a scheme or is `localhost`. A URL: add `https://` if there is no scheme. The result must parse (`URL.canParse`) and have the scheme `http` or `https`. If not a URL: `SEARCH_URL + encodeURIComponent(text)`. Open it from the sender. `newtab.js` uses exactly the same test for the label of its last row. |
| `page.icon` | `url` | none | Sent by `content.js`. The host is the host of `sender.url` (the page that sent it), not of `sender.tab.url`. Store `icons[host] = url` only if `url` is `https`, has that same host and has at most 2048 characters. If the icon is on a different host, store `https://<host>/favicon.ico`. Store nothing for a private tab (`sender.tab.incognito`) or a page that is not `https`. In each of these cases the answer is `ok: true`. Reason: a website controls this URL, and the sidebar loads it on other pages (security review, option A). |

```js
// State
{ windowId: number, activeTabId: number,          // active tab of the sender's window
  hasAccess: boolean,                             // true if the all-websites grant is there, see D9
  canFavorite: boolean,                           // favorites.length < MAX_FAVORITES
  favorites: EntryView[], pinned: EntryView[],    // EntryView = Entry + { tabId: number|null, icon: string|null }
  tabs: TabView[] }                               // unbound tabs of ALL normal windows, in window then index order
// TabView = { id, windowId, title, url, icon: string|null, active: boolean }   // url can be ""
```

Title rule (M11): `title = tab.title` if it is not empty and not equal to `tab.url`; if not, the host of `tab.url`; if there is no host, `"Untitled"`.
Host rule: the host is `""` when `URL.canParse(url)` is false (a tab without access has `url: ""`). No handler may throw for such a tab; `entry.add` gives `bad_request`.
Private windows: `State.tabs` has only the tabs whose `incognito` value is equal to that of `sender.tab`, so private tabs do not show in normal windows.
`icon` is `icons[host]` or `null`. The sidebar shows `tabs` of `state.windowId`. The command bar searches all tabs but not `state.activeTabId` (itself).

Push: the background sends `browser.runtime.sendMessage({ type: "state.changed" })` with no payload, at most one time in 100 ms, and always after the last event.
Triggers: `tabs.onCreated`, `onRemoved`, `onUpdated`, `onActivated`, `onMoved`, `onReplaced`, `storage.onChanged` (all areas), and the end of each successful `entry.*` handler.
The broadcast has no receiver when no UI page is open; the background ignores that rejection.
A UI page answers `state.changed` with `state.get` if it is visible. It also sends `state.get` on load, on `visibilitychange` and on `pageshow`.
A message listener in a UI page must return nothing (a returned Promise or `true` would answer messages that are for the background).

### 1.4 Commands, toolbar button, manifest

| Command | `suggested_key.default` | Action |
|---------|-------------------------|--------|
| `toggle-sidebar` | `MacCtrl+Shift+K` (exact form proven in M7; the user can change it, F9) | `sidebarMode`: `"hover"` becomes `"push"`, all other values become `"hover"`. |

`action.onClicked` does the same as `toggle-sidebar`. One of the four possible shortcuts is used (M7).

`manifest.json` (WP1), all keys:
- `manifest_version: 3`, `name`, `version`, `icons`, `action: { default_title, default_icon }`.
- `permissions: ["tabs", "storage", "unlimitedStorage"]` (M2), `host_permissions: ["<all_urls>"]`.
- `background: { "scripts": ["background.js"] }`, `chrome_url_overrides: { "newtab": "newtab.html" }`, `commands` as above.
- `content_scripts: [{ "matches": ["<all_urls>"], "js": ["content.js"], "run_at": "document_start", "all_frames": false }]`. If V3 fails, remove `run_at`.
- `web_accessible_resources: [{ "resources": ["sidebar.html", "sidebar.js", "sidebar.css", "shared.js", "shared.css"], "matches": ["<all_urls>"] }]`.

## 2. File tree

```
extension/           all files of the extension, and only these (WP5a, E1)
  manifest.json      see 1.4
  background.js      message handlers, tab events, command, toolbar button
  shared.js          send(msg); iconElement(view)                    (used by sidebar.js, newtab.js)
  shared.css         colour variables, `color-scheme: light dark`     (used by both pages)
  content.js  sidebar.html  sidebar.js  sidebar.css
  newtab.html   newtab.js   newtab.css
  icons/icon.png
test/background.test.mjs   unit tests of the background (`node --test test/`)
automation/run.mjs         safaridriver runner (main session)
xcode/                     Xcode project (WP5a part 2, not made yet)
```

No framework, no bundler, no dependency, no build step. Style: ES2022, `const`/`let`, 2 spaces, double quotes, semicolons, `async`/`await`.

## 3. Work packages

All packages code against 1.2 to 1.4. No package edits a file of another package. WP1 and WP3 run in parallel.

| WP | Owns | State | Input / output |
|----|------|-------|----------------|
| WP0 Spikes | `spike/**`, `docs/SPIKES.md` | Done | Section 4. Do not delete `spike/` yet: section 7 needs `spike/shot.js`. |
| WP1 Core | `manifest.json`, `background.js`, `shared.js`, `shared.css`, `icons/` | To do | In: messages of 1.3. Out: responses, `state.changed`, storage writes. |
| WP2 Sidebar | `content.js`, `sidebar.html`, `sidebar.js`, `sidebar.css` | Built; one follow-up change | In: `State`, `sidebarMode`. Out: `tab.*`, `entry.*`, `page.icon`. |
| WP3 Command bar | `newtab.html`, `newtab.js`, `newtab.css` | To do | In: `State`. Out: `bar.open`, `tab.activate`, `entry.open`, `text.open`. |
| WP5 Packaging and release | WP5a: the folder `extension/`, `.gitignore`, the Xcode project in `xcode/`. WP5b: the help window, `extension/icons/`, and the name, description and version in `extension/manifest.json` | WP5a part 1 done 2026-12-16; part 2 next; WP5b after enrollment | Section 8. |
| Automation | `automation/**` | Main session | The automated checks of section 6. |

`shared.js` and `shared.css` (WP1) are read-only for the other packages. Their API is fixed here:
- `shared.js` is a classic script with global functions (no `export`). Pages load it with `<script src="shared.js" defer>` before their own script.
- `send(msg) -> Promise<response>`. `send` never rejects: on a failure it resolves to `{ ok: false, error }`.
- `iconElement({ icon, title, url }) -> HTMLElement`: one element with no fixed size (the page CSS sets it). It contains an `<img>` for `icon`, or a letter tile (first letter of `title`) when `icon` is `null` or the image fails. The letter tile takes the place of the image inside the same element.
- `shared.css`: variables `--bg`, `--fg`, `--muted`, `--accent`, `--hover` on `:root`, and `color-scheme: light dark`.

WP2 follow-up change (the only one; the WP2 session or the main session makes it):
- `sidebar.js`: delete `const MAX_FAVORITES = 12;` (line 2) and change line 118 to `const canFavorite = state.canFavorite;` (D11).
- No other change: `inBar` needs no code in the sidebar, the background filters `page.icon`, and the sidebar listener already returns nothing.

WP3 notes: `newtab.js` starts with: if `location.search` has no `bar`, then `send({ type: "bar.open" })` and stop (D7). The override page shows only the background colour.
With `?bar=1`: focus the field at load, embed `<iframe src="sidebar.html?bar=1">`, rank by D3, and send no tab calls of its own.

Acceptance criteria (in Safari, with the all-websites grant if a test does not say a different state):

- WP1: (a) The folder loads without an error in Settings > Extensions. (b) From an extension page, `await browser.runtime.sendMessage({type:"state.get"})` lists all open tabs with titles. Before the grant it also answers with no error, with `hasAccess: false`.
  (c) `entry.add`, then close the tab in Safari: `state.get` shows the entry with `tabId: null`. (d) Add one favorite when both lists are empty: `pinned` stays empty (M1).
  (e) Rename a pinned entry to `Über 東京 ✓` (`entry.rename`), then remove it: no storage error (M2). (f) `bar.open` and `text.open` from a `?bar=1` page: the new tab is at the same index and the sender tab is gone.
  (g) `sender.url` has `?bar=1` for the page and for its embedded sidebar (V2). If not: see D8 fallback. (h) `page.icon` with a `data:` URL does not change `icons`.
  (i) The toolbar button and Control+Shift+K change `sidebarMode`. (j) After 3 minutes idle, a click in the sidebar still works (M4).
  (k) V1: run the four calls of D9 in Web Inspector on the command-bar page, one time before and one time after the all-websites grant. Write the eight results in `docs/SPIKES.md` (main session) and set `hasAccess` by D9.
- WP2 (built; check again with WP1): (a) The sidebar shows on `https://example.com` and on `https://github.com`. (b) A click on a tab row activates that tab.
  (c) The close button closes the tab and the row goes away in less than one second with no reload. (d) "Pin" moves a tab to Pinned; "Favorite" adds a tile.
  (e) A pinned entry stays after its tab is closed; a click opens it again. (f) The "Rename" button of a pinned entry renames it; a click on the entry opens it with no delay.
  (g) Mode `hover`: the sidebar is hidden and shows when the pointer touches the left edge. Mode `push`: the page content starts right of the sidebar.
  (h) Page CSS does not change the sidebar look (test on a site with heavy global CSS).
  (i) A narrow window (for example a sign-in pop-up) uses `hover` also when the mode is `push`. (j) A printed page has no sidebar and no added margin.
  (k) After the extension is added again, an open page has one sidebar, and it works. (l) The sidebar is there before the page paints (V3).
- WP3: (a) Press Cmd+T and type at once, with no click: the text is in the command bar field (do it 6 times, not only after a Safari start). (b) The tab bar shows one new tab, not two.
  (c) The sidebar is at the left. A click on a tab row or an entry in it also removes the command-bar tab. (d) Typing filters open tabs, Pinned and Favorites.
  (e) Enter on a tab row activates that tab and the command-bar tab is gone. (f) `example.com` + Enter: the site opens at the same tab position and the command-bar tab is gone.
  (g) `hello world` + Enter: the Google search opens in the same way. (h) Arrow keys move the selection; Esc clears the field.
  (i) If `hasAccess` is false, a banner above the field says: "The sidebar is not on for all websites. Open a website, click the toolbar button of this extension, and select Always Allow on Every Website. You do this one time."
  The banner does not take the focus and does not block the page. It is gone at the next Cmd+T after the grant.

## 4. Spike results

All evidence, steps and raw results are in `docs/SPIKES.md`. Section 0.2 has the facts.

| # | Assumption | Result | Effect on the plan |
|---|------------|--------|--------------------|
| S1 | State survives a quit and a re-add | PASS | No export/import, no `seed.json`. R1 goes down. |
| S2 | Typed keys go to the override page | FAIL; PASS with a redirect | `bar.open` (D7). |
| S3 | Extension iframe under a strict CSP, broadcast | PASS (`http:` and PDF not tested) | D1 option A stays. `content.js` skips PDF itself. |
| S4 | Background wakes after idle | PASS | No service worker. |
| S5 | Shortcuts fire | PASS for 4 forms; `MacCtrl+S` failed | `toggle-sidebar` is `MacCtrl+Shift+K`. |
| S6 | Capture; Copy | Capture PASS; Copy FAIL for one method, three not tested | Out of version 1; section 7. |
| S7 | `tabs.query` titles, `tabs.update`, `tabs.remove` | PASS, with X5 | Title rule; rule 4 in 1.2. |
| S8 to S10 (X1, X4, X5) | Shared empty values in storage results; quota bug; tab id changes | Confirmed; `unlimitedStorage` fix confirmed | Rules 1, 3 and 4 in 1.2; manifest permission. |

## 5. Design choices

### 5.1 Decided before the spikes (unchanged; D4 and D10 were screenshot choices, now in section 7)

| # | Choice | Decision | Why (other options) |
|---|--------|----------|---------------------|
| D1 | Sidebar isolation | Extension-page iframe | The page cannot read tab titles or restyle it; proven in S3. (Shadow DOM: UI in the page DOM, needs `tabs.sendMessage`. No in-page sidebar: misses priority 1.) |
| D2 | Page shift | `sidebarMode`, default `push` (user decision) | No mode is correct for all sites. (`push` only: covers fixed headers. `hover` only: not always visible.) |
| D3 | Ranking | Substring filter on title and URL; groups Tabs, Pinned, Favorites, then one "Open URL" or "Search the web" row; prefix matches first; a URL text puts "Open URL" first | About 15 lines, predictable. (Fuzzy score: more tuning. No ranking: not a command bar.) |
| D5 | Tab icons | `content.js` reports the icon; letter tile as fallback | Safari has no `favIconUrl` (F4). (Letter only: weak tiles. `/favicon.ico` always: wrong for many sites.) |
| D6 | Entry-to-tab link | `bindings` in `storage.session` | One tab for each entry, also after it navigates. (URL match: wrong tab when two tabs share a site.) |

### 5.2 New choices after the spikes

**D7. Keyboard focus for Cmd+T (M6).** Severity: high; without a fix, priority 2 does not work.

| Option | Pros | Cons |
|--------|------|------|
| A. Always redirect: the override page sends `bar.open` | One code path. Proven 6 of 6. No timer. | One more tab is made and removed for each Cmd+T (short flicker), also for the first Cmd+T after a start, which had focus. |
| B. Redirect only if `document.hasFocus()` is false after 50 ms | No flicker in the one case that has focus. | Two paths and a timer. The saved case is one Cmd+T for each Safari start. A late focus change gives a wrong decision. |
| C. No redirect; a third shortcut opens the command bar (focus 4 of 4) | Cheapest: no new message. | Cmd+T stays without focus. This is against the user decision for Cmd+T. |

Recommendation: A. B saves 50 ms one time for each Safari start and costs a second path. C can be added later as a third command if the user wants it.

**D8. Who decides that the sender tab is used up (gap: a click in the embedded sidebar left the blank tab open).** Severity: medium, cosmetic (one stray tab for each click).

| Option | Pros | Cons |
|--------|------|------|
| A. The background reads `?bar=1` from `sender.url` | No `replace` field, no change in WP2, one rule for the page and the embedded frame. | Depends on V2 (query string in `sender.url`). |
| B. Each UI sends `replace: true` when it is in the command-bar tab | No dependency on `sender.url`. | `sidebar.js` must find out where it is embedded (`location.search`), and send the flag in three messages. |
| C. Do nothing | Cheapest. | The stray tab stays. |

Recommendation: A. Fallback if V2 fails: B in its smallest form: `send()` in `shared.js` adds `inBar: location.search.includes("bar")` to each message and the background reads `msg.inBar` (WP1 only; still no WP2 change).

**D9. How the UI knows that the all-websites grant is missing (M10, V1).** Severity: medium for the first run (without the grant most of the product is absent), zero after it.

| Option | Pros | Cons |
|--------|------|------|
| A. `hasAccess` from one `permissions` call; banner on the command-bar page only | One call. The user sees the banner at each Cmd+T until the grant. No WP2 change. | The correct call is not measured (V1). No notice inside the sidebar (a page that has the sidebar already has access). |
| B. No `hasAccess`; a banner that the user closes (`accessHintClosed` in storage, one more message) | Needs no measurement. | Shows also after the grant until the user closes it. One more key, message and button. |
| C. Nothing | Cheapest. Safari shows a badge on the toolbar button (F13). | A new user gets no explanation for an almost empty product. |

Recommendation: A. V1 decides the call. WP1 criterion (k) measures these four, before and after the grant:
1. `permissions.contains({ origins: ["<all_urls>"] })` (measured `false` with single-site grants, M10)
2. `permissions.contains({ origins: ["*://*/*"] })`
3. `permissions.contains({ origins: ["https://access-probe.invalid/*"] })` (a host that has no single-site grant)
4. `(await permissions.getAll()).origins`

`hasAccess` uses the first of 1 to 3 that is `false` before and `true` after the grant. If none is, it uses a pattern that 4 shows only after the grant.
If 4 also shows no difference: option B (a follow-up change in WP1 and WP3). WP1 starts with call 1; the `State` field does not change in any of these cases.

**D11. Favorites limit in two places.** Recommendation: `State.canFavorite` from the background; the sidebar keeps no number (two-line WP2 change).
Options not taken: keep both constants (cheapest, but they can drift); no limit (the tile grid then grows without end).

**D12. Long `data:` icon URLs in `page.icon`.** Recommendation: the background ignores a URL that is not `http(s)` or is longer than 2048 characters; that host gets the letter tile.
Options not taken: store all (each `state.get` then carries the data for each tab); filter in `content.js` (a WP2 change, and the background must still defend itself).

## 6. Risks and test checklist

| # | Risk | Severity | Mitigation |
|---|------|----------|------------|
| R1 | Temporary install: after each Safari quit the user must turn on "Allow unsigned extensions" and add the folder `extension/` again (two actions; the time is not measured). Data, new-tab selection and grants are kept (M9). Removal after 24 hours with Safari open (F14) is not measured. | Medium (was high). | None in code. WP5a (8.2) is expected to remove the second action (V5a, not measured); the first one needs the paid program (K4). |
| R2 | The Cmd+T redirect shows a short flicker, and a Safari update can change the focus behaviour again. A command-bar tab that stays open has an extension address; with a temporary install that address is dead after a Safari restart (the base URL changes at each re-add) and the tab shows an error. | Low to medium. | WP3 criterion (a) is in the person checklist for each Safari update. Option C of D7 as a second way. |
| R3 | The sidebar loads again on each navigation. It is absent on the Start Page, Safari's own pages, PDF tabs and pages of other extensions, also with the grant. | Medium, cosmetic, permanent. | Accepted. The command-bar page embeds the sidebar. |
| R4 | Before the all-websites grant, most pages have no sidebar and tabs can have no title (F4). The extension cannot give the grant. | Medium, one user action, one time (the grant is kept, M9). | Banner on the command-bar page (D9). A tab without access causes no error (host rule). |
| R5 | Push mode hides the left part of fixed page headers. | Low, cosmetic. | Control+Shift+K changes to `hover`. |
| R6 | A hostile page covers or moves the iframe to steal a click, for example on "Remove favorite". | Low to medium. No data leaves the frame, but a click can delete an entry. | `content.js` puts the frame in a closed shadow root, so a page cannot read the extension address or make hidden copies. A confirm step for removal is a later option. |
| R7 | Tab id changes (M3) make a binding stale. | Low after rules 3 and 4; the background never causes the change itself. | `onReplaced`; a stale binding reads as unbound. |
| R8 | A future edit of `background.js` changes a storage value in place (M1): one list then shows in the other. | Medium if it occurs (wrong data is saved). | Rule 1; WP1 criterion (d) as an automated check. |

Automated checks (`node automation/run.mjs` approach, M12; Safari closed first; a person answers the website questions):

- A1. The folder loads. Before a grant, with a website tab open: `state.get` gives the `State` shape of 1.3 with no error and `hasAccess: false`. Then WP1 criteria (c), (d), (e), (f), (g), (h).
- A2. Tab events: open, activate and close a website tab; each change gives one `state.changed` and a correct `State`.
- A3. `entry.open` two times for one entry: one tab only. Then a second entry: bindings do not mix.
- A4. After the grant, the sidebar frame is in `example.com` and its `state.get` works (also V3, with a note if a person had to answer).
- A5. Wait 150 s, then send `state.get`: the background answers (M4).

Person checklist:

- P1. Safari > Settings > Advanced: "Show features for web developers". Developer tab: "Allow unsigned extensions".
  Then "Add Temporary Extension…", select the folder `extension/` of the repository. No error in Settings > Extensions.
- P2. Settings > General: select the extension for new tabs. (After the first time it is kept, M9.)
- P3. Press Cmd+T: the banner of WP3 criterion (i) shows. Do WP1 criterion (k), first part. Open `https://example.com`, click the toolbar button, select "Always Allow on Every Website" (not a single website).
  Do WP1 criterion (k), second part. Press Cmd+T: the banner is gone. Open two more websites: each has the sidebar with no question from Safari.
- P4. Sidebar: WP2 criteria (a) to (l), with the page reload and the print preview.
- P5. Press Control+Shift+K and the toolbar button: the mode changes each time.
- P6. Command bar: WP3 criteria (a) to (i). Do (a) six times.
- P7. Open a PDF and the Start Page: no sidebar, no error; Cmd+T and Control+Shift+K work.
- P8. Develop menu > Web Inspector for the extension background page: no uncaught errors.
- P9. Quit Safari, start it, do P1: favorites, pinned entries, new-tab selection and grants are still there.

## 7. Later (not in version 1)

Screenshot (user decision, 2026-12-15: put aside). To start again, use this:
- Proven (M8): `tabs.captureVisibleTab(null, { format: "png" })` works from `commands.onCommand`, on `https:` pages and on extension pages. `Command+Shift+2` fires (M7), and three shortcut slots are free.
- Open: the copy method. A `ClipboardItem` whose value is a Promise from `fetch(dataUrl)` never settled. Three candidates are written in `spike/shot.js` and not tested by a person:
  (A) `ClipboardItem` with a PNG `Blob` that is built with `atob` before the click, (B) the same with a Promise of that `Blob`, (C) select the image and `document.execCommand("copy")`.
  Test them in order in Preview (`docs/SPIKES.md`, round 3, step 8). If none works: no Copy button, and the text "Right-click the image > Copy Image".
- Earlier design: capture the visible tab in the background, keep the data URL in memory, show it in an extension page with Copy and Save; no region select. Not measured: capture on a tab without access, and a download from an extension page.

## 8. Packaging and public release (WP5)

WP5 has two parts. WP5a ("local package", 8.2) is specified for a coding session: a local Xcode project and a local macOS build with no certificate, which the user turns on in Safari. WP5b (the release, 8.3 to 8.5) starts after the user enrolls in the Apple Developer Program; it stays "plan only". Target: macOS only.

Measured on this Mac, 2026-12-16:
- Xcode 27.3 (27C47) is at `/Applications/Xcode.app` (`xcodebuild -version`, `xcode-select -p`).
- The Xcode licence is not agreed: `xcrun --find safari-web-extension-packager` gives only the licence message. Thus no packager and no build ran for this revision. In 8.2, each statement about what the packager makes or what `xcodebuild` accepts is "not verified" if it has no K number; 8.2.3 gives the commands that verify them.
- `security find-identity -v -p codesigning`: 0 valid identities.
- `node --test test/`: 24 pass. `SAFARIDRIVER=/usr/bin/false node automation/run.mjs` starts no browser, makes its copy of the extension and prints `"version": "0.1.0"`.
- `icons/icon.png` is 128 x 128 px. The repository has no `.gitignore`.
- Code that has the path of the extension files: `test/background.test.mjs` line 10 and `automation/run.mjs` line 18. No other.

Facts read in documentation (K1 to K9 on 2026-12-15; K1 and K4 read again and K10 added on 2026-12-16):

| # | Fact | Source |
|---|------|--------|
| K1 | The command-line packager is `xcrun safari-web-extension-packager <folder>` (old name: `safari-web-extension-converter`). It makes an Xcode project with a macOS app that installs the extension in Safari. By default the project has a reference to the files in the given folder, so a change of an original file changes the packaged extension "and vice versa"; `--copy-resources` copies them. All options on the page: `--project-location`, `--rebuild-project`, `--app-name`, `--bundle-identifier` (for the app), `--swift`, `--objc`, `--ios-only`, `--macos-only`, `--copy-resources`, `--no-open` (do not open the project), `--no-prompt` (no confirmation question), `--force` (overwrite the output folder), `--help`. If it needs more data, it asks interactively. It reports the manifest keys that this Safari does not support. NOT on the page: the folder layout, the target names, the identifier of the extension, and what it does with files in the folder that are not extension files. | https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari |
| K2 | App Store Connect has the same packager as a web tool: upload the files from a browser, with no Mac and no Xcode. It needs the Apple Developer Program. The result goes to TestFlight and the App Store. Packaging time comes from the 25 Xcode Cloud hours per month of the membership. | https://developer.apple.com/documentation/safariservices/packaging-and-distributing-safari-web-extensions-with-app-store-connect; https://developer.apple.com/videos/play/wwdc2026/216/ |
| K3 | To distribute, you must be in the Apple Developer Program: 99 USD per year. An individual needs two-factor authentication and the legal name, which is shown as the seller name. | https://developer.apple.com/documentation/safariservices/distributing-your-safari-web-extension; https://developer.apple.com/programs/enroll/ |
| K4, K5 | "If you're not part of the Apple Developer Program, or if you haven't yet configured a developer identity for your existing Xcode project, your Safari web extension won't be signed with a development certificate." Safari ignores an unsigned extension until "Allow unsigned extensions" is on (Settings > Developer; Safari can show an authentication prompt), and that setting resets at each Safari quit. The page does not name "Sign to Run Locally" or a Personal Team. K5: an Apple Account with no membership is a "Personal Team" in Xcode: at most 10 App IDs, which expire after 7 days; provisioning profiles expire 7 days after issue. The page says nothing about Mac apps or Safari extensions. | https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension; https://developer.apple.com/support/compare-memberships/ |
| K6, K7 | Release outside the Mac App Store: sign with Developer ID and notarize; also program only. TestFlight: a build can be tested for 90 days, with up to 100 internal testers. K7: App Review typically completes 50% of submissions in less than 24 hours and 90% in less than 48 hours. | K3 source 1; https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/; https://developer.apple.com/distribute/app-review/ |
| K8, K9 | Review rules that apply here: 4.4 (the containing app should have some function, such as help and settings; the marketing text must name the extension; no advertising or purchases in the extension); 4.4.2 (must run on the current Safari; no interference with Safari UI; no access to more websites than strictly necessary); 4.1(c) and 5.2.1 (no icon, brand, product name or trademark of another developer; no copycat name or metadata); 5.1.1(i) (a privacy policy link in App Store Connect and in the app, for all apps). K9, privacy label: "collect" means to transmit data off the device so that the developer or its partners can access it for longer than the request needs. | https://developer.apple.com/app-store/review/guidelines/; https://developer.apple.com/app-store/app-privacy-details/ |
| K10 | The containing app must run at least one time to install the extension in Safari. If the extension is not in Safari Settings: allow unsigned extensions; make sure that the app target and the extension target have the same deployment target and that it is not later than the macOS of this Mac; `pluginkit -mAvvv -p com.apple.Safari.web-extension` lists the installed extensions. | https://developer.apple.com/documentation/safariservices/troubleshooting-your-safari-web-extension |

### 8.1 Ways to a permanent install and a public release

| Option | Needs | Pros | Cons |
|--------|-------|------|------|
| A. Xcode project from the K1 packager | Full Xcode (free). For a release: the program (99 USD per year), then Archive and upload to App Store Connect, or Developer ID plus notarization. | Local builds on this Mac. Full control of the containing app (help page, privacy link, K8). Both release channels. | Without the program the build has no certificate (K4): "Allow unsigned extensions" stays an action at each Safari start. |
| B. App Store Connect web packager (K2) | The program from day one. No Xcode. | Smallest tool chain. A TestFlight build is signed, so it is a permanent install with no daily action (a new build each 90 days). | The containing app is generated, so the help and privacy link of K8 cannot be added (not confirmed). Forum reports say the upload section is missing for some accounts (not confirmed): https://developer.apple.com/forums/thread/845253. Each test build is an upload. |
| C. Stay temporary until the release work starts | Nothing. | Zero cost and zero work now. Proven (M9): two actions for each Safari start, nothing lost. | Not permanent. |

Decided by the user (2026-12-15, 2026-12-16): A, with no enrollment now. C stays the way for development (the temporary install shows an edit with no build). The program is necessary for each public way, and it is the only documented way to remove the "Allow unsigned extensions" action.

### 8.2 WP5a: local package

Result: the folder `xcode/` with an Xcode project for the app "Tab Sidebar", and a build `Tab Sidebar.app` that the user opens one time and turns on in Safari. No account, no certificate, no upload.
Honest size of the gain (K4): Safari still needs "Allow unsigned extensions" at each start. What is expected to go away: the "Add Temporary Extension" action and the 24-hour removal (F14). V5 in 8.2.6 measures this. The larger value is that the release step (8.2.8) becomes small.
Out of WP5a: all that needs the program, the changes of 8.4, the first-run wait (8.4, open, no fix), each change of extension code or of `manifest.json`.

Measured 2026-12-16 with Xcode 27.3 (`docs/SPIKES.md`, "WP5a results"). Where this section says "expected" or "not verified" for the packager or the build, the measured values apply:
- The project file is `project.xcproj` (a JSON-like text file). Xcode 27.3 does not make a `project.pbxproj`.
- The packager prints the given app identifier but writes `com.example.Tab-Sidebar`; the extension target gets the deployment target 12.0; three Swift files get a comment line with the full name of the user. Step 7 and step 8 correct these. A new packager run or `--rebuild-project` brings them back.
- The packager makes all 10 `AppIcon` sizes from the 128 px icon (E6: no warning, option B is not necessary). The ad hoc identity is the default (E3 A needs no change).
- W7 is confirmed: one reference for each root file of `extension/` and one for the folder `icons`. Add a new root file to the project by hand.
- K10 is different: the build alone registers the extension (`pluginkit` lists it from `build/`). If Safari then lists it with no start of the app is not measured (U5).
- The app and the extension have the version 1.0 (build 1); the manifest has 0.1.0. The release step sets them (8.4).
- `-showBuildSettings` with `-scheme` shows only the app target; use `-target "Tab Sidebar Extension"` for the extension.
- Before the packager ran, `sudo xcodebuild -runFirstLaunch` was necessary after the licence (W11 occurred).

#### 8.2.1 Decisions (the user approves each one; "R" = recommendation)

**E1. Repository layout.** Needs: (n1) one source of truth for the extension files; (n2) "Add Temporary Extension" still works; (n3) `node --test test/` and `automation/run.mjs` still work; (n4) the app contains only extension files.

| Option | Pros | Cons |
|--------|------|------|
| A. The files stay at the root; the packager gets the root (references) | No file moves. No change in `test/`, `automation/` and P1. n1, n2, n3 hold. | n4 does not hold by itself: what the packager does with `docs/`, `test/`, `automation/`, `spike/`, `xcode/` and `.git` is not documented (K1). The probable result is that they go into the app, and the coding session must remove them from `project.xcproj` by hand; a later `--rebuild-project` adds them again. The project is inside the folder that it packages. |
| B. One `git mv` of the 11 files and `icons/` into `extension/`; the packager gets `extension/` (references) | n1 to n4 hold by construction: the folder has only extension files. Two one-line path changes (8.2.4, steps 2 and 3). | Each extension file gets a new path (`git log --follow` still shows its history). The user selects `extension/` for the temporary install. Section 2 and P1 of this plan have the old path (see Q7). |
| C. `--copy-resources` | No file moves. The project has no reference to files outside itself. | Two copies, so n1 does not hold without a copy step that must be written and run before each build. A copy from the root has the same n4 problem as A, so a clean copy and a second file list are necessary. |

R: B. It is the only option where n4 needs no hand-kept list, and its cost is one move and two lines. The cheapest is A, but its cost comes back at each rebuild of the project.

**E2. Where the Xcode project is, and `.gitignore`.**

| Option | Pros | Cons |
|--------|------|------|
| A. `xcode/` in the repository, committed (`--project-location xcode`) | The settings and each later change of the containing app (help window, privacy link, team) are kept and reviewed. A build needs one command. | About 15 generated files in git; `project.xcproj` gives noisy diffs. They must be free of personal data (E3, criterion C7). |
| B. Not in git: make the project again before each build, in an ignored folder | Cheapest in the repository: no generated file, no personal data risk. | Each setting must be given again at each run, and a change of the containing app cannot be kept. This does not prepare the release, which is the purpose of WP5a. |
| C. At the root (`--project-location .`) | One folder level less. | A generated folder with a space in its name at the root. With E1 option A the project is inside its own source folder. |

R: A. New file `.gitignore` with three lines: `build/` (build products, 8.2.3), `xcuserdata/` (Xcode data of one user), `.DS_Store`. `xcshareddata/`, if the packager makes it, is committed.

**E3. Signing now (no program membership).**

| Option | What Safari needs | Personal data in project files | Not verified |
|--------|-------------------|--------------------------------|--------------|
| A. "Sign to Run Locally" (ad hoc: `CODE_SIGN_IDENTITY = "-"`, no team) | By K4: "Allow unsigned extensions" at each Safari start. | None. No account. | V5a: that Safari lists an ad hoc build when the setting is on, and what a Safari quit changes. That the packager already sets this identity. |
| B. Personal Team (the user signs in to Xcode with an Apple Account) | Not known. The K4 sentence can be read so that a configured identity gives a development certificate, and Safari then needs no setting. No Apple page says this for a Personal Team. | `DEVELOPMENT_TEAM = <team id>` (10 characters, linked to the Apple Account) in `project.xcproj`, two times. The name or e-mail address is in the certificate and in the built app, not in the repository. | V5b: the same observations, and if the build still works after 8 days (K5: 7-day limits, written for devices). Only the user can sign in. |
| C. No signature (`CODE_SIGNING_ALLOWED=NO`) | Probably not loaded at all: without a signature the extension has no sandbox entitlement (general macOS knowledge; no Apple page read). | None. | All of it. |

R: A, and it is the only state that is committed. B is a measurement only (Q8): if the user wants it, the `DEVELOPMENT_TEAM` change is not committed. C is the cheapest command and is not recommended. The release step sets the real team (8.2.8).

**E4. Bundle identifier.** Pattern: app `<PREFIX>.tab-sidebar`, extension `<PREFIX>.tab-sidebar.Extension`. Example with a placeholder: `com.example.tab-sidebar` and `com.example.tab-sidebar.Extension`.
Rule: the identifier of the extension must start with the identifier of the app and a `.`; if not, the Xcode build fails (general Xcode knowledge; K1 does not state it; criterion C5 checks it). `--bundle-identifier` sets the app identifier; the packager makes the extension identifier (the suffix `.Extension` is from older Xcode versions, not verified for 27.3).
`<PREFIX>` is the reversed name of a domain that the user controls. It is public, it can contain a name, and it is permanent when the app record is made (8.5 step 3). Thus the user must select it.

| Option | Pros | Cons |
|--------|------|------|
| A. The user selects the final prefix now | No later change. The local build and the store build are one extension for Safari, so favorites, pinned entries, the grant and the new-tab selection are probably kept at the release (not verified). | A decision now. The prefix goes into committed files. |
| B. Placeholder `com.example` now, the final prefix at the release | No decision now. No personal data. | A later change in each place that has the identifier (find them with `grep -rn "tab-sidebar" xcode`). Safari then sees a new extension: the local data and settings are probably lost one time (not verified). `com.example` cannot go to the store. |
| C. No option; the packager selects or asks | Cheapest. | The value is not known, and with `--no-prompt` it can be a template value. Same cons as B. |

R: A. If the user has no domain now: B, with the one-time loss accepted.

**E5. The containing app.** Rule 4.4 (K8) is a review rule, and WP5a has no review: its severity now is zero.

| Option | Pros | Cons |
|--------|------|------|
| A. The generated app with no change | Cheapest. In older Xcode versions its window has the icon, one sentence that says to turn the extension on in Safari Settings, and one button that opens that settings pane (not verified for 27.3; K1 does not describe it). | Not sufficient for 4.4. No text about "Allow unsigned extensions", the all-websites grant or the new-tab selection. |
| B. Add these three steps as text to the generated window now | The user sees the steps in the app. | One more changed file. The text is for one person who has the steps in 8.2.6. The release step writes this window again with the privacy link (8.3), and "Allow unsigned extensions" is not correct for a signed build. |
| C. The full help window of 8.3 now | Done one time. | Needs a privacy policy URL that does not exist. Not testable against a review now. |

R: A. The only edits of generated files in WP5a are for personal data (step 7). The help text, the privacy link, the app category and the copyright text wait for the release.

**E6. Icons.** The build needs an `AppIcon` set in the asset catalogue of the app. What the packager makes from one 128 px PNG is not verified. Expected (general Xcode knowledge): missing sizes give warnings and not an error in a local build; an upload needs the full set (8.4).

| Option | Pros | Cons |
|--------|------|------|
| A. No icon work; accept and record the icon warnings | Cheapest. No file that the icon design (8.4) replaces. | The app can show a generic or blurred icon. The build can have warnings. |
| B. Make the 10 PNG files of the macOS `AppIcon` set from the placeholder with `sips` (16, 32, 128, 256, 512 px, each also at 2x) | No icon warning. No dependency (`sips` is in macOS). | 10 enlarged, blurred files that 8.4 replaces. |
| C. The real icon design now | Done one time. | A design decision that is not made; out of WP5a. |

R: A. Change to B only for a size that makes the build fail (not expected), and report it.

#### 8.2.2 Preconditions

- The user did U1 of 8.2.6 (licence, first start of Xcode). Check: `xcrun --find safari-web-extension-packager` prints a path.
- The user answered E1 to E6 and gave `<PREFIX>`. The steps below are written for the recommendations (B, A, A, A, A, A).
- The temporary install of version 1 passed its tests (it did: 24 unit tests; the user's Safari).

#### 8.2.3 Commands

Run all from the repository root. The packager options are those of K1 (read on the Apple page). No command is verified on Xcode 27.3. Verify first: `xcrun safari-web-extension-packager --help` and `xcodebuild -help` must show each option that is used below. If one is missing or has a different meaning: stop and report; do not guess a replacement.

```bash
xcrun safari-web-extension-packager extension --project-location xcode --app-name "Tab Sidebar" --bundle-identifier <PREFIX>.tab-sidebar --macos-only --swift --no-open --no-prompt
```

```bash
find xcode -name "*.xcodeproj"
```

Expected: `xcode/Tab Sidebar/Tab Sidebar.xcodeproj` (the level `Tab Sidebar/` is not verified). The commands below use this path as `$PROJECT`; the scheme name comes from the first one.

```bash
xcodebuild -list -project "$PROJECT"
```

```bash
xcodebuild -project "$PROJECT" -scheme "Tab Sidebar" -configuration Debug -showBuildSettings | grep -E " (CODE_SIGN_IDENTITY|CODE_SIGN_STYLE|DEVELOPMENT_TEAM|PRODUCT_BUNDLE_IDENTIFIER|MACOSX_DEPLOYMENT_TARGET|BUILT_PRODUCTS_DIR|FULL_PRODUCT_NAME) ="
```

```bash
xcodebuild -project "$PROJECT" -scheme "Tab Sidebar" -configuration Debug -derivedDataPath build build
```

The built app, expected: `APP="build/Build/Products/Debug/Tab Sidebar.app"` (= `BUILT_PRODUCTS_DIR`/`FULL_PRODUCT_NAME`). The extension, expected: `APPEX="$APP/Contents/PlugIns/Tab Sidebar Extension.appex"` (find it with `find "$APP" -name "*.appex"`); its files are in `$APPEX/Contents/Resources`.
The signing identity is a project setting (step 8), not a command-line override, so that a build from the Xcode window and a build from the command line are equal.

#### 8.2.4 Steps for the coding session

Part 1, layout (E1 B, E2). Needs no Xcode. One approval, then stop and report.

1. `mkdir extension`, then one `git mv manifest.json background.js shared.js shared.css content.js sidebar.html sidebar.js sidebar.css newtab.html newtab.js newtab.css icons extension/`. Moves: these 11 files and `icons/`. No content change.
2. `test/background.test.mjs`, line 10: `"../background.js"` becomes `"../extension/background.js"`.
3. `automation/run.mjs`, line 18: `new URL("..", import.meta.url)` becomes `new URL("../extension", import.meta.url)`. No other line (`EXTENSION_FILES` stays).
4. New file `.gitignore`: the three lines of E2.
5. Run C1, C2 and C8. Report. The packager must not run before the user saw this state (a commit is the user's decision): `git` then shows each later change of an extension file.

Part 2, project (E2 to E6). Needs the preconditions of 8.2.2.

6. Verify the options (8.2.3, first paragraph). Run the packager command. Keep its full output for the report: the warnings about manifest keys, and each question. If it asks a question in spite of `--no-prompt`, or opens Xcode in spite of `--no-open`: stop and report; do not answer. Creates: `xcode/**`.
7. Read each generated text file (`find xcode -type f`). Run C7 and C9. Remove only: comment lines with a person name or a date of creation, and an organization name if it is a person name. Change an absolute path to a relative path. Report each edit. Changes: files in `xcode/**` only.
8. Run the `-showBuildSettings` command. Necessary values for the app target and the extension target: `CODE_SIGN_IDENTITY` is `-`, `DEVELOPMENT_TEAM` is empty, `PRODUCT_BUNDLE_IDENTIFIER` follows E4, and the two `MACOSX_DEPLOYMENT_TARGET` values are equal and not later than 27.2 (K10). If a value is different: change that setting in `project.xcproj` and report it. Do not change other settings. Changes: `xcode/**/project.xcproj` at most.
9. Run the build command. Keep the list of warnings for the report. Creates: `build/` (ignored).
10. Run C3 to C9.
11. Report to the main session: the packager output, the list of generated files, each edit of steps 7 and 8, the build warnings, the results C1 to C9, and each difference to K1 and to the "expected" statements of 8.2. The main session writes them into `docs/SPIKES.md` and corrects this plan.

The coding session does not: open the app, start or quit Safari, change a Safari or system setting, sign in to an account, run `sudo`, change a file in `extension/` after step 1, or commit.

#### 8.2.5 Acceptance criteria (each one is a command)

- C1. `node --test test/`: 24 pass, 0 fail.
- C2. `SAFARIDRIVER=/usr/bin/false node automation/run.mjs 2>/dev/null | grep '"version"'` prints `"version": "0.1.0"` (it takes about 10 s and starts no browser; the exit code 1 and the "fetch failed" error are expected). A wrong folder gives an `ENOENT` error and no such line.
- C3. The build command ends with `** BUILD SUCCEEDED **`.
- C4. `diff -r extension "$APPEX/Contents/Resources"` has no line with "Only in extension" and no line with "differ". Each line "Only in …/Resources" is a file that Xcode added; list them in the report. `ls -A "$APPEX/Contents/Resources" | grep -E "^(docs|test|automation|spike|xcode|build|\.git)"` prints nothing.
- C5. `/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$APP/Contents/Info.plist"` prints `<PREFIX>.tab-sidebar`. The same command for `$APPEX/Contents/Info.plist` prints a value that starts with `<PREFIX>.tab-sidebar.`. `Print :NSExtension:NSExtensionPointIdentifier` for the extension prints `com.apple.Safari.web-extension`.
- C6. `codesign --verify --deep --strict "$APP"` has exit code 0. `codesign -dv "$APP" 2>&1` has `Signature=adhoc` and `TeamIdentifier=not set`. `codesign -d --entitlements - "$APPEX" 2>/dev/null` has `com.apple.security.app-sandbox`.
- C7. `grep -rnF -e "$HOME" -e "$USER" -e "$(id -F)" xcode extension .gitignore` prints nothing. The generated files have no name of another browser product (read them; this plan does not write such names, so there is no pattern here).
- C8. `git status --short` shows only: the 12 renames into `extension/`, the two changed lines (`git diff HEAD -- test automation` shows one line each), `.gitignore`, and after part 2 `xcode/`. `git diff HEAD -M --summary` shows each rename with `(100%)`. No path with `build/` or `xcuserdata/`.
- C9. `grep -nE '"path": "/' "$PROJECT/project.xcproj"` prints nothing (all references are relative). Measured: they have the form `../../../extension/<file>`.

#### 8.2.6 Checklist for the person (only the user can do these)

- U1. Agree to the Xcode licence: `sudo xcodebuild -license`. Open Xcode one time; if it offers to install components, let it. Check: `xcrun --find safari-web-extension-packager` prints a path. (If a build later says that first-launch tasks are necessary, Xcode shows the same offer again.)
- U2. Answer E1 to E6 (Q7). Give `<PREFIX>` for E4.
- U3. After part 2: in Safari, remove or turn off the temporary "Tab Sidebar" (two copies that are on give two sidebars). Then open `build/Build/Products/Debug/Tab Sidebar.app` one time (K10) and close it.
- U4. Safari > Settings > Developer: "Allow unsigned extensions" (Safari can ask for the password). Settings > Extensions: select "Tab Sidebar". Settings > General: select it for new tabs. Open a website, click the toolbar button, select "Always Allow on Every Website". Then do P4 to P7 of section 6 one time.
- U5. V5a, write down yes or no for each: (a) "Tab Sidebar" is in Settings > Extensions after U3 and U4. (b) After a Safari quit and start, before the setting is on: is it in the list? (c) After the setting is on again: is it on with no more action, and are the favorites, the pinned entries, the grant and the new-tab selection kept? (d) Was it necessary to open the app again? (e) After 24 hours with Safari open: is it still there (F14)? (f) Are the favorites and pinned entries of the temporary install in the packaged build? (Expected: no; the two are different extensions for Safari.)
- U6. Optional, V5b (Q8): in Xcode, sign in with the Apple Account, select the Personal Team for both targets, build, and do U5 (b) to (d) again; then one time more after 8 days. Tell the main session before a commit: the team id must not be committed.
- U7. For development: the temporary install now uses the folder `extension/`. The packaged build shows an edit only after a new build (step 9). Have only one of the two on at a time.

#### 8.2.7 Risks and unknowns of WP5a

| # | Risk or unknown | Severity | Mitigation |
|---|-----------------|----------|------------|
| W1 | The packager changes a file in `extension/` (K1: "and vice versa" is about later edits in Xcode; a change at packaging time is not documented). | Medium if it occurs. | Part 1 is reviewed first; C8 after part 2 shows each change. No fix by the coding session: report. |
| W2 | The packager opens Xcode or asks a question in spite of the options. | Low. | Step 6: stop and report. |
| W3 | The packager warns about manifest keys (K1). Our keys are all used in Safari 27.2 (sections 0 and 1.4), so no warning is expected. | Low. | Record it. No manifest change in WP5a. |
| W4 | Generated files have the user's full name (file header comments), the home path or an organization name. These files later become public. | Medium (privacy), one time. | Step 7 and C7. |
| W5 | The project has references by absolute path, so it works only in this folder. | Low. | C9; step 7 makes them relative. |
| W6 | The folder level, the target names, the scheme name and the extension identifier are different from the "expected" values. | Low. | The `find`, `-list` and `-showBuildSettings` commands give the real values; report them. |
| W7 | The references are for each file, not for the folder: a file that is added to `extension/` later is not in the app (not verified). | Medium later (a silent missing file). | C4 at each build; add the file to the project. |
| W8 | Safari does not list the ad hoc build also with "Allow unsigned extensions" on, or lists it only until the next quit. | Medium: WP5a then has no use for daily work, only for the release. | V5a measures it. The temporary install stays as it is. V5b is the next measurement. |
| W9 | The packaged build is a new extension for Safari: the data of the temporary install is not there, and the grant and the new-tab selection are necessary again (not verified; U5 (f)). | Low, one time. | Accepted. No export function is planned. |
| W10 | The temporary install and the packaged build are on at the same time: two sidebars, two new-tab pages. | Low. | U3, U7. |
| W11 | `xcodebuild` stops because the first start of Xcode is not done, or a build tool asks for a licence again after an Xcode update. | Low. | U1. The coding session does not run `sudo`. |
| W12 | Xcode changes `project.xcproj` when the user opens the project (settings update, team). | Low. | `git diff` before each commit; `xcuserdata/` is ignored. |
| W13 | The deployment target of the generated project is old and gives warnings, or the two targets are different (K10). | Low. | Step 8 makes them equal. The final value is a release decision. |

#### 8.2.8 What stays for the release step (WP5b, after enrollment)

No detail here; the content is in 8.3 to 8.5.
1. The user: enrollment and the App Store Connect steps (8.5, steps 1, 3 and 4).
2. The team and the certificate in the project: two settings for each target (`DEVELOPMENT_TEAM`, the signing identity). Decide then if the team id is in the public repository.
3. The changes of 8.4: icons (also the `AppIcon` set of E6), version and build number, the "Decide before the release" rows.
4. The containing app: help window and privacy link (8.3 last item; E5), app category, copyright text, deployment target.
5. Review material (8.3) and the privacy policy page.
6. Archive, upload, TestFlight, review (8.5). Not verified today: the archive and upload commands of Xcode 27.3.

### 8.3 What the review needs for this extension

- `<all_urls>` (4.4.2): the function is a sidebar in each page, so all websites are necessary. Say this in the review notes. This is the largest rejection risk; the result is a reviewer decision.
- `tabs`: no rule names it. Titles and URLs of all tabs stay on the device; say this in the privacy policy.
- New-tab override and in-page sidebar (4.4.2, "Safari UI"): the override is an official manifest key that the user must select (F1); the sidebar is inside the page content. The redirect of D7 (one tab opens and closes) is not hidden behaviour, but tell it in the review notes.
- Privacy policy (5.1.1(i)): a public URL, and the same link in the containing app. Label (K9): favorites, pinned entries and icon URLs are only in `storage.local`; icon images load over `https` from the host of each open tab and of each pinned or favorite entry, also when that site is not open (say this in the privacy policy); a search goes to Google only when the user sends it. Nothing goes to the developer, so the answer is probably "Data Not Collected". This is the developer's declaration, not confirmed by Apple.
- Name, icon, look (4.1, 5.2.1): no name of another browser product in the app name, extension name, icon, description, keywords or screenshots, and no copy of the icon or colours of such a product. Do not use the Google logo.
- Containing app (4.4): one window with the steps to turn the extension on, the all-websites grant, the new-tab selection, and the privacy link.

### 8.4 Changes before a public release (sized by need)

| Change | Need |
|--------|------|
| Icons in an own design: extension PNG of 48, 64, 96, 128, 256 and 512 px, toolbar PNG of 16, 19, 32 and 38 px, and the app icon set of the containing app | Must (https://developer.apple.com/documentation/safariservices/creating-a-safari-web-extension). The single `icons/icon.png` is not sufficient. |
| Final name, `description`; no name of another browser product in a file of the repository (decided 2026-12-16) | Must (K8). The DOM id in `content.js` was renamed to `tab-sidebar-hot-zone` on 2026-12-15. The bundle identifier is E4 of WP5a. |
| Ship only the extension files: not `spike/`, `automation/`, `docs/`, `.git` | Must. Done by WP5a (E1, criterion C4). |
| Help window, privacy policy page and link, review notes | Must (K8). |
| If the repository becomes public: no home path in the documents (now in P1 of section 6 and in `docs/SPIKES.md`) | Must then (privacy). Not a code change. |
| Icons: the background loads each icon one time and stores it (security review, option D) | Decide before the release. With same-host icons (now), a site still gets a request each time its row shows. |
| Stricter manifest: an explicit `content_security_policy`, and only `sidebar.html` as a web-accessible resource | Optional hardening, after a test in Safari. |
| First run before the all-websites grant: `state.get` can wait 2 minutes, so the sidebar, the command bar and the grant banner stay empty (SPIKES.md, "State before a grant" and "Source check after the run") | Decide before the release; open, no fix approved. Measure first (one `tabs.query` at a time), then select: banner before the tab data, or one shared `tabs.query` in the background. Does not occur after the grant. |
| `version`: `1.0.0`, three numbers, higher for each release; the same version in the Xcode project | Must for the store (build-number rules: not verified today). |
| `default_locale` with `_locales`; the Google search URL as a setting | Not necessary for the review. Add the locales with a second language. Safari gives no API for the default engine (F8), so a setting is a user feature for later. |

### 8.5 Steps and order of the release (WP5b)

Only the user (start the long ones first):
1. Enroll in the Apple Developer Program (K3). Apple gives no time; reports go from 2 days to weeks (not confirmed). Cost starts at the purchase. Not now (decided 2026-12-16).
2. Done 2026-12-16: Xcode is installed. Then: sign in to Xcode with the Apple Account of the program.
3. After 1: accept the agreements in App Store Connect; make the app record (name, bundle identifier of E4, SKU); put the privacy policy at a public URL.
4. Last: screenshots, description, privacy label, review notes, Submit. Review time: K7.

A coding session (after step 1, and after WP5a): the items 2 to 4 and 6 of 8.2.8, and the policy text as a draft. It cannot sign in, pay, accept agreements or submit.

### 8.6 What does not change in WP5a

The design of sections 1 to 3, all manifest keys and all extension code stay as they are. The temporary install stays the way for development. No localization, no settings page.
One thing changes if the user approves E1 option B: the extension files are in `extension/`, not in the repository root.
The name rule stays: no file of the repository has the name of another browser product (name, ids, comments, documents). The name is "Tab Sidebar" (decided 2026-12-16; the store confirms it only when the app record is made).

## Open questions for the user

- Q1. Answered 2026-12-15: a permanent build with Xcode, and a public release later ("i want to make it public eventually"). Development and the acceptance tests stay on the temporary install. Packaging and release are a later work package (WP5). Name in the manifest: "Tab Sidebar" (neutral; no trademark of another company). See section 8: by Apple's documentation, Xcode alone does not remove the daily "Allow unsigned extensions" action; that needs the paid Apple Developer Program, which a public release needs in any case.
- Q2. Resolved by S2b: the override page redirects to a tab that has focus (D7). No user action.
- Q3. Answered: Google. Q4. Answered: default `push`.
- Q5. Answered 2026-12-15: the extension must work on every website. You give the "Always Allow on Every Website" grant one time in step P3; in the spike rounds you gave single-site grants. The screenshot copy test is in section 7.
- Q6. Answered 2026-12-15 and 2026-12-16: way A of 8.1 (an Xcode project); no enrollment in the Apple Developer Program now, so WP5a is a local build with no certificate, and the release (WP5b) is later; the name is "Tab Sidebar" and no file has the name of another browser product; macOS only; the first-run wait before the grant (8.4) stays open with no fix.
- Q7. Answered 2026-12-16: the user approved the six recommendations for E1 to E6 of 8.2.1. The user gave no value of `<PREFIX>` for E4, so part 2 used the placeholder `com.example` (E4 option B): the identifier changes before a store release. The recommendations were: E1 B (move the extension files to `extension/`), E2 A (project in `xcode/`, committed), E3 A ("Sign to Run Locally"), E4 A (you give the final bundle identifier prefix now), E5 A (generated app, no change), E6 A (no icon work now). Only E4 needs a value from you. If you approve E1 B, these parts of this plan become out of date and the main session corrects them in the next revision: the file tree of section 2, the WP5 row of section 3, the folder in P1 and the text of R1 in section 6, and the "Work state" line at the top (it is already out of date: WP1 and WP3 are built).
- Q8. Open: do you want the Personal Team measurement V5b (8.2.6, U6)? It needs a sign-in to Xcode with your Apple Account. Recommendation: only if V5a shows that the local build is not usable for daily work.
