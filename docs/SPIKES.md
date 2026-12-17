# Spike results (WP0)

Spike extension: `spike/` (throwaway, delete after WP0). Assumptions S1 to S7: `docs/PLAN.md` section 4.
Time: about 10 minutes plus one 5-minute wait. Safari 27.2 on macOS 27.

The new-tab page of the spike is a dashboard. It shows one row for each spike with a status that it sets from the recorded
evidence, and a "Results as JSON" box. A row that shows NOT RUN YET after you did its step is a FAIL.
A red-bordered box at the bottom right of each web page is the S3 test frame. This is correct.

Shortcuts of the spike: `Cmd+Shift+2` screenshot, `Control+S` toggle-sidebar (records only), `Control+Shift+T` open the dashboard in a new tab.

## Manual steps

1. Safari > Settings > Advanced: turn on "Show features for web developers". Settings > Developer: turn on "Allow unsigned extensions".
2. Settings > Developer: click "Add Temporary Extension…" and select `<repository>/spike`. Make sure that "Sidebar spike" is on in Settings > Extensions. If Safari asks to use the extension for new tabs, accept.
3. Settings > General: set "New tabs open with" to "Sidebar spike". Keep "New windows open with" set to "Start Page". Close Settings.
4. (S2) Press Cmd+T and at once type `abc`. Do not click. If the dashboard does not show, or `abc` is not in its field, press Control+Shift+T and type `abc` again. Write in Notes where `abc` went.
5. (S3, S5, S6) Press Cmd+L, type `https://github.com`, press Return. Click the "Sidebar spike" toolbar button (if it is not in the toolbar, use Settings > Extensions > Sidebar spike > Edit Websites) and select "Always Allow on Every Website". Press Cmd+R. Press Control+S, then Cmd+Shift+2: a new tab shows the capture. Click Copy. In Preview, select File > New from Clipboard. Close Preview without saving and close the capture tab (Cmd+W).
6. (S3, S6) In the GitHub tab press Cmd+L, type `http://neverssl.com`, press Return. Press Cmd+Shift+2, then close the capture tab.
7. (S3) Press Cmd+L, type `https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf`, press Return. Write in Notes if the red box shows on the PDF.
8. (S5, S6) Press Cmd+N: a window with the Start Page opens. Press Control+S, then Cmd+Shift+2. Close the capture tab and the Start Page window.
9. (S7) Press Cmd+T. Compare the tab list in the S7 section with the Safari tab bar. Click "tabs.update(…)": this tab must show example.com. Press Cmd+T again and click "tabs.remove(…)": this tab must close.
10. (S4) Close all Web Inspector windows. Do not use Safari for 5 minutes or more (Safari stays open, the Mac stays awake). Then press Cmd+T.
11. (S1) Quit Safari (Cmd+Q). Start Safari. Do steps 1 and 2 again. Do not click the toolbar button and do not open Settings > General. Press Cmd+T. If the Start Page shows instead of the dashboard, press Control+Shift+T.
12. On the dashboard, click in "Results as JSON", press Cmd+A and Cmd+C, and paste the text to the main session. Fill in the table below.

## Results

| # | Assumption (short) | Result | Notes |
|---|--------------------|--------|-------|
| S1 | Storage, all-websites grant and new-tab selection survive a quit and re-add | NOT RUN | Round 1 (2026-12-13): quit and re-add not done. `permissions.contains({origins:["<all_urls>"]})` was `false` in 4 of 4 checks; the grant type that the user selected is not known. |
| S2 | New-tab override works for a temporary extension; typed keys go to the page | PARTIAL | Override works (4 opens with Cmd+T). Page focus at load: 1 of 4 opens. `autofocus` and `input.focus()` set the active element, but `document.hasFocus()` stays `false`. The `open-command-bar` fallback is not tested (no `MacCtrl` shortcut fired). |
| S3 | Extension iframe on github.com and `http:` messages the background, gets `sender.tab`, gets a broadcast; content script on PDF? | PASS (`https:`) | github.com: content script ran, the iframe loaded under the GitHub CSP, `sender.tab.id` and `frameId` present, broadcast received after 14 ms. `http:` and PDF not tested. |
| S4 | Non-persistent background wakes for `tabs` events and messages after 5 minutes idle | PARTIAL | Longest idle gap 69 s. The background page started a second time 191 s after install, and events arrived after that. 5-minute wait not done. |
| S5 | `Command+Shift+2` and `MacCtrl+S` fire `commands.onCommand` (web page and Start Page) | PARTIAL | `Command+Shift+2` fired on github.com. No event for `MacCtrl+S` and none for `MacCtrl+Shift+T`. Start Page not tested. |
| S6 | `captureVisibleTab` PNG from `onCommand` (`https:`, `http:`, Start Page); Copy in the extension page | PARTIAL | Capture from `onCommand` on `https:` is ok (PNG data URL, 1.07 M characters). No Copy record. `http:` and Start Page not tested. |
| S7 | `tabs.query` gives titles and URLs; `onUpdated` reports titles; `tabs.update` / `tabs.remove` on `sender.tab` work | PARTIAL | `tabs.query` gave title and URL for all other tabs. `onUpdated` reported title changes. `tabs.update` and `tabs.remove` not run. |

## Findings outside the spike list (round 1)

- X1 (Safari, inferred from the data, to confirm in round 2): in the result of `storage.local.get`, all empty arrays are one shared object and all empty objects are one shared object. Evidence: the one `install` record is in all 9 arrays of the evidence, and one S2 record is in the `s3` map. No code path writes them there. Rule for WP1: do not mutate a value that was read from storage; make a new array or object.
- X2 (spike bug): each key press on the dashboard writes storage, and each storage change writes the "Results as JSON" box again. The selection is lost, so Cmd+A and Cmd+C seem not to work. The page did receive the keys (`pageKeys`).
- X3 (spike bug): the `s2.put` messages fill the 50-entry log, so the S4 event history is lost.
- X4 (WebKit bug, found 2026-12-15 when round 2 was loaded): `storage.local.set` fails with "Exceeded storage quota" when a write makes a key much smaller and the old value contains a non-ASCII character. Cause in the WebKit source: the total is counted in characters (`SUM(LENGTH(key) + LENGTH(value))`), but the old and new values are counted with `String::sizeInBytes()` (2 bytes for each character of a 16-bit string), and the subtraction is in `size_t`, so it wraps. Sources: `Source/WebKit/UIProcess/Extensions/WebExtensionStorageSQLiteStore.cpp` (`getStorageSizeForAllKeys`), `Source/WTF/wtf/text/WTFString.h` (`sizeInBytes`). With the `unlimitedStorage` permission the quota is the maximum `size_t` (`WebExtensionContext::quotaForStorageType`), so the check cannot fail. Production effect without a fix: the removal of a favorite or pinned entry with a non-ASCII title can fail. Also: the local quota in the source is 10 MB, not 5 MB.

## Round 2

Changes in the spike:
- **X1:** the background makes a JSON copy of each value it reads from storage, and new S8 tests the quirk directly.
- **X2:** the JSON box changes only on load and on Refresh, and a "Copy JSON" button copies it.
- **X3:** dashboard messages stay out of the S4 log.
- **Fresh evidence:** round 2 starts with empty evidence. It keeps only the round 1 S1 marker, as "round 1 marker found".
- **Version 0.0.3 (X4):** the background removes the round 1 evidence before its first write, the manifest has the `unlimitedStorage` permission, and new S9 tests that permission. If a storage write fails, the dashboard shows the last error in red at the top.

Each Cmd+T open of the dashboard uses the next S2 focus strategy in this order:
- 0 baseline
- 1 `window.focus()` + `input.focus()`
- 2 background `tabs.update` + `windows.update`
- 3 redirect to a new tab
- 4 `location.replace`

The large text at the top shows the strategy of this open.

Shortcuts: WebKit allows at most 4 commands with a shortcut. On a Mac the token `Ctrl` means Command; `MacCtrl` means Control.

| Command | Manifest key | Keys to press |
|---------|--------------|---------------|
| `screenshot` | `Command+Shift+2` | ⌘⇧2 |
| `open-command-bar-alt-shift-k` | `Alt+Shift+K` | ⌥⇧K |
| `open-command-bar-ctrl-shift-9` | `Ctrl+Shift+9` | ⌘⇧9 |
| `open-command-bar-macctrl-shift-k` | `MacCtrl+Shift+K` | ⌃⇧K |

Each `open-command-bar-*` command opens the dashboard in a new tab, so it is also the S2 fallback.

### Round 2 manual steps

1. Necessary once more for version 0.0.3, also if you did it for 0.0.2. Safari > Settings > Developer: remove "Sidebar spike", then click "Add Temporary Extension…" and select `<repository>/spike` again. A reload is not sufficient, because the manifest changed and Safari can keep the old shortcuts. In Settings > General, check that "New tabs open with" is "Sidebar spike"; if not, select it again. Write in Notes what was lost.
   Note: write down if Safari shows a new permission question because of `unlimitedStorage`.
2. In the current tab press Cmd+L, type `https://github.com`, press Return. If the red box does not show, grant "Always Allow on Every Website" from the toolbar button and press Cmd+R. Write in Notes whether a new grant was necessary.
3. (S2) Do this 5 times: press Cmd+T. When the large text shows "type abc now", type `abc`. Do not click and do not press Return.
4. (S5) Go to the GitHub tab and click once on empty page space. Press ⌥⇧K, ⌘⇧9 and ⌃⇧K. Each shortcut that works opens a dashboard tab; in each one, type `abc`.
5. (S5) In the GitHub tab press Cmd+L (focus in the address bar), then press ⌃⇧K again.
6. (S6) In the GitHub tab press ⌘⇧2. In the capture tab click Copy. In Preview, select File > New from Clipboard. Close Preview without saving.
7. (S7) Press Cmd+T and click "tabs.update(…)": the tab must show example.com. Press Cmd+T and click "tabs.remove(…)": the tab must close.
8. (S1) Quit Safari (Cmd+Q). Start Safari, turn on "Allow unsigned extensions" again and add `<repository>/spike` again. Do not use the toolbar button and do not open Settings > General.
9. (S1) Press Cmd+L, open `https://github.com`, and note whether the red box shows. Press Cmd+T. If the Start Page shows, press ⌥⇧K (or another shortcut that worked in step 4).
10. On the dashboard click "Copy JSON" and paste the text to the main session.

## Round 2 results (2026-12-15, spike 0.0.3)

| # | Result | Notes |
|---|--------|-------|
| S1 | PARTIAL | Storage: PASS. The round 1 marker was read back two days later, after a remove and a re-add (`previousRoundMarker`); `onInstalled` gave reason `update`. Website grant: `permissions.getAll().origins` was empty after the re-add, so the grant was lost (or it was a one-day grant). New-tab selection: not recorded. The quit step inside round 2 was not done (one install record). |
| S2 | NOT RESOLVED | Baseline had page focus in 1 of 2 opens (round 1: 1 of 4). Strategies 1 to 4 each got focus one time, but in the same 15 s in which the baseline also got focus, so they prove nothing. `tabs.create` of the extension page from a shortcut: page focus in 4 of 4 opens, typed text arrived with no click. |
| S3 | PASS (`https:`) | github.com again: iframe message ok, `sender.tab.id` present, broadcast received. `http:` and PDF not tested. |
| S4 | PASS | A `tabs` event arrived after an idle gap of 547 s. The background page was unloaded and started again (5 starts in 15 minutes). |
| S5 | PASS | `Command+Shift+2`, `Alt+Shift+K`, `Ctrl+Shift+9` (= Command) and `MacCtrl+Shift+K` all fired, also with focus in the address bar and on extension pages. The round 1 failure of `MacCtrl+S` and `MacCtrl+Shift+T` is not explained. |
| S6 | Capture PASS, Copy FAIL | Capture ok on `https:` and on extension pages (the 2021 report in F10 is out of date). Copy: no record and no image on the clipboard. `navigator.clipboard.write` with a Promise-valued `ClipboardItem` from `fetch(dataUrl)` did not settle. |
| S7 | PASS | `tabs.query` gave titles and URLs; `tabs.update` and `tabs.remove` on `sender.tab` returned ok. See X5. |
| S8 | PASS (X1 confirmed) | 5 of 5: empty arrays are one shared object, empty objects are one shared object, a push to one shows in the other. Non-empty arrays are not shared. |
| S9 | PASS (X4 fix confirmed) | With `unlimitedStorage`: large write ok and shrink write ok, 5 of 5. No storage error after load. |

Findings outside the spike list (round 2):

- X5 (Safari): tab ids are not stable. (a) Each new tab that loads an extension page gives `onCreated` A, `onCreated` B, `onRemoved` A; the page runs in B. (b) `tabs.update(19616, {url: "https://example.com/"})` from the new-tab page gave `onCreated` 20595, then `onRemoved` 19616. Effect: a binding `entryId -> tabId` made before such a navigation is stale. Not tested: `tabs.onReplaced`, navigation from one website to another, and which id `tabs.create` returns.
- The user granted access for github.com only (`origins: ["*://*.github.com/*"]`). `permissions.contains` for `<all_urls>` was correct to return `false`. Titles of tabs on websites without a grant are not tested.

## Round 3

Spike version 0.0.4. Time: about 5 minutes, plus one 90-second wait. The evidence starts empty; only the S1 markers of rounds 1 and 2 stay.

- **S1:** the row uses the first dashboard open after the install, so it shows what survived before you change a setting.
- **S2b:** each Cmd+T open checks the page focus at 50, 100 and 150 ms. With no focus, the page loads itself again in the same tab. With still no focus, the background opens a new tab and closes this one.
- **S10:** an automatic test of tab ids. It opens and closes its own tabs. FAIL means that at least one id changed.
- **S6b:** three copy methods on the capture page: A `Blob`, B Promise of the same `Blob`, C `document.execCommand("copy")`.
- **S7:** the S10 run counts the empty titles while its example.com and example.org tabs are open. The two S7 buttons are removed, because S10 makes the same calls.

### Round 3 manual steps

1. (S1) Quit Safari (Cmd+Q) and start it. In Settings > Developer, turn on "Allow unsigned extensions", click "Add Temporary Extension…" and select `<repository>/spike`. Do not open Settings > General and do not click the toolbar button. If Safari asks about new tabs or permissions, write down the question and do not accept it.
2. (S1) Press Cmd+T. Write down if the dashboard shows. If it does not, press ⌥⇧K to open it.
3. (S1) Press Cmd+L, type `https://github.com`, press Return. Write down if the red box shows.
4. If the dashboard did not show in step 2, select "Sidebar spike" for new tabs in Settings > General. Then, in the GitHub tab, click the toolbar button, select "Always Allow on Every Website" (not only this website) and press Cmd+R. The red box must show.
5. (S2b) Press Cmd+T and click "Start S2b".
6. (S2b) Do the action in the large "THEN" text. When "NOW: type abc" shows, type `abc` with no click and no Return, also if the text goes to the address bar. Continue until "S2b is done" (6 opens). If the dashboard is not in front, go back to its newest tab to read the text.
7. (S10, S7) On the dashboard click "Run S10". Do not touch Safari until "S10 done" shows (about 15 to 20 seconds).
8. (S6b) In the GitHub tab press ⌘⇧2. Click A, go to Preview and press Cmd+N. If this capture shows, go back, click "The image is in Preview" and stop. If not, do the same with B, then C.
9. Press Cmd+T, click "Copy JSON" and paste the text to the main session, with your notes from steps 1 to 3.

## Round 3 (automated)

Run on 2026-12-15 at 13:58 with `node automation/run.mjs`: Safari 27.2, spike 0.0.4, a Safari that `safaridriver` started (`--automation`).
The runner loads a temporary copy of `spike/`. The only difference: its background opens the dashboard one time, because WebDriver gives no base URL.

### What automation can and cannot do in Safari 27.2

| Item | Result | Evidence |
|------|--------|----------|
| Create a session | Yes, if the user's Safari is closed first | With the user's Safari open: "Rejecting session: Safari was not launched for automation." |
| Load an unpacked folder | Yes | `POST /session/{id}/webextension` with `{"type": "path", "path": "…"}` returned an identifier, 3 of 3 |
| Background page, extension pages | Yes | The dashboard opened; the base URL is new for each load |
| API permissions | Yes, with no question | `unlimitedStorage` present, `tabs` and `storage` work |
| Website permission | No grant at load; Safari asks | `getAll().origins` was empty and the content script did not run. During S10 Safari opened 5 modal questions; each was answered after 1 to 3 s, then the origins were github.com, example.com and example.org. The runner did not answer them: a person probably clicked. |
| Content script | Yes, after the grant | It ran on all 3 websites |
| New-tab override | No | `POST /window/new` gives a blank tab (URL empty), 3 of 3 |
| Extension shortcuts by WebDriver keys | No | ⌘⇧2 and ⌥⇧K: no new tab and no `onCommand` event, although `commands.getAll` lists them |
| One tab for both extension page and website | Avoid | A run that did this stopped answering and could not delete its session. With separate tabs there was no hang. The cause is probably X5; not proven. |

### Results for the spikes

| # | Result | Notes |
|---|--------|-------|
| S3 | PASS on github.com, PARTIAL on the others | Frame message and `sender.tab.id` on all 3 websites. The broadcast was recorded on github.com, but not on example.com and example.org. Not explained. |
| S7 | PASS for websites | All website tabs had a title and a URL after the grant. The one empty tab was the blank start tab of the automation window. |
| S8 | FAIL (X1 confirmed again) | Empty arrays are one shared object, and empty objects too. |
| S9 | PASS | Large write ok, small write ok. |
| S10 | Answered | See the next table. |
| S2b | Automation, indicative only | Extension pages opened by `tabs.create` had page focus at 50 ms, 2 of 2. Cmd+T is not tested. |
| S1, S5, S6b | No result | S1 needs the normal profile. Keys do not fire, so there was no capture page and the clipboard test did not run. |

S10, tab ids:

| Case | Id | Events |
|------|----|--------|
| (a) `tabs.create` website | Stable; returned 2903, final 2903 | `onCreated` 2903 |
| (b) `tabs.update` website to website (another domain) | Stable (2903) | none |
| (c) `tabs.create` extension page | Returned id is the final id (2981) | `onCreated` 2969, `onCreated` 2981, `onReplaced` (added 2981, removed 2969), `onRemoved` 2969 |
| (d) `tabs.update` extension page to website | CHANGED from 2981 to 3017; the call returned the old id and `tabs.get(2981)` gives "Tab not found" | `onCreated` 3017, `onReplaced` (added 3017, removed 2981), `onRemoved` 2981 |
| (e) `tabs.reload` website | Stable (2903) | none |

- `tabs.onReplaced` exists and fired for each id change (3 of 3), always before `onRemoved` of the old id. A binding `entryId -> tabId` can move to the new id in `onReplaced`.
- Do not trust the id that `tabs.update` returns when the tab goes from an extension page to a website.

### Manual steps that remain

Use the Round 3 manual steps above:
- Steps 1 to 4 (S1, and the all-websites grant).
- Steps 5 and 6 (S2b with a real Cmd+T).
- Step 8 (S6b, the three copy buttons).
- Step 9 (Copy JSON). Step 7 (S10) is no longer necessary.

Sources:
- WebExtensions WebDriver classic specification: https://w3c.github.io/webextensions/specification/webdriver-classic.html
- WebKit bug 287966 (rdar://144725173, commit 290723@main): https://bugs.webkit.org/show_bug.cgi?id=287966
- Safari 26 release notes, "Added support for web extensions in WebDriver. (144725173)": https://developer.apple.com/documentation/safari-release-notes/safari-26-release-notes
- WebKit source, `loadWebExtension` (`Path`, `ArchivePath`, `Base64`): https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Automation/Automation.json
- WebKit source, BiDi variant (not necessary): https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Automation/protocol/BidiWebExtension.json

## Round 3 results, manual part (2026-12-15, spike 0.0.4, normal Safari profile)

| # | Result | Notes |
|---|--------|-------|
| S1 | PASS | After a real Safari quit and a re-add: the markers of rounds 1 and 2 were read back (`previousMarkers`), the first Cmd+T showed the dashboard (`first.via` = `override`, so the new-tab selection survived), and the github.com grant was still there (`first.origins`). `onInstalled` gave reason `update`. Daily cost of a temporary install: turn on "Allow unsigned extensions" and add the folder. |
| S2b | PASS with the redirect | 6 scripted Cmd+T opens. Override page: no page focus in 6 of 6 (`hasFocus` false at 50, 100, 150 ms). Navigation of the same tab to the page again: no focus in 6 of 6. Redirect (`tabs.create` at the same index, then remove the override tab): focus in 6 of 6 from 50 ms, and `abc` arrived with no click. Only the first Cmd+T after the Safari start had focus with no redirect. |
| S3 | PASS | One broadcast reached the frames on github.com, example.com and example.org, also in tabs that were not active. The missing broadcast in the automated run was a timing effect. |
| S5, S6b | NOT RUN | The user skipped the ⌘⇧2 step (confirmed), so there was no capture page and no copy test. This is not a shortcut failure. |
| S7 | PASS | No empty title or URL, also for the example.com and example.org tabs. During a load, `onUpdated` can give the URL as the title for a short time. |
| S8, S9 | Same as round 2 | X1 confirmed; `unlimitedStorage` works; no storage error. |
| S10 | Same as the automated run | Two runs. Only the change from an extension page to a website gives a new id; `tabs.update` returns the old id and `tabs.get(oldId)` fails; `tabs.onReplaced` fired each time (18 events in the session, also for each Cmd+T open). |

- The user granted single websites again (`origins`: github.com, example.com, example.org). `permissions.contains` for `<all_urls>` and for `*://*/*` was `false`. The result of these calls with the "Always Allow on Every Website" grant is still not measured.

## Acceptance run 1 (automated)

2026-12-15, 21:30:56 to 21:40. `node automation/run.mjs`, Safari 27.2, extension 0.1.0 (a temporary copy with the three additions that `automation/run.mjs` lists). A person answered the website questions.

Result: 20 checks pass, 1 fails (`sidebarMode`), 2 are measurements. One passed check has a serious finding: before a grant, `state.get` took 2 minutes.

| Check | Plan item | Result | Evidence |
|-------|-----------|--------|----------|
| `permissionsBefore` | V1 | Measured | See V1 |
| `stateWithoutWebsite` | A1, WP1 (b) | PASS | Correct `State` shape, `hasAccess: false`; a blank tab shows as "Untitled" with `url: ""` |
| `senderUrl` | V2, WP1 (g) | PASS | See V2. `tab.new` from a command bar opens nothing. The banner shows. |
| `barOpen` | WP1 (f) | PASS | The override page is replaced by one `newtab.html?bar=1` at the same index (1) |
| `stateWithWebsite` (3 websites) | A1 | PASS, but slow | Correct shape and row; `answerMs` 120538, 120929, 120538. See "State before a grant". |
| `permissionsAfter` | V1 | Measured | See V1 |
| `firstFavorite` | WP1 (d), M1 | PASS | Two `entry.add` together: one ok, one `bad_request`. `pinned` stays empty. A bound tab and an extension page give `bad_request`. |
| `closeBoundTab` | WP1 (c) | PASS | The entry stays with `tabId: null`; a second close gives `not_found` |
| `rename` | WP1 (e), M2 | PASS | `Über 東京 ✓` is stored; 300 characters become 200; an empty title gives `bad_request`; the removal gives no storage error |
| `favoritesLimit` | 1.3 | PASS | 12 favorites: `canFavorite: false`, number 13 gives `bad_request` |
| `entryOpen` | A3 | PASS | Opened 5 times: two tabs only (ids 478 and 494), the bindings do not mix |
| `textOpen` | WP1 (f) | PASS | From the bar: same index, the bar is gone, the tab count stays 3. From another page: one more tab. |
| `embeddedSidebar` | WP1 (g), WP3 (c) | PASS | A click on a row activates the tab and removes the bar |
| `pageIcon` | WP1 (h) | PASS | The `data:` icon of example.com is not stored; github.com gets `https://github.com/favicon.ico` |
| `tabEvents` | A2 | PASS | Open: 3 broadcasts (gaps 176 and 139 ms); activate: 1; close: 1. The last one comes 96 to 102 ms after the last event. |
| `sidebarInWebsite` | A4, V3, WP2 (a) | PASS | See V3 |
| `sidebarMode` | WP2 (g) | **FAIL** | See "Mode change" |
| `sidebarUi` | WP2 (b) to (f) | PASS | Real buttons: favorite, pin, rename, close (the row changes after 217 ms), open again, remove |
| `commandBar` | WP3 (d), (e), (f), (h), (i) | PASS | Filter, arrows, Esc, Enter on a tab row, `example.com` + Enter at the same index, banner |
| `idle` | A5, WP1 (j) | PASS | After 150 s the background had been unloaded; `state.get` answered in 268 ms |
| `backgroundErrors` | P8 | PASS | No error in the background page |

V2, `sender.url` in the background (confirmed, the query string is there):

| Sender | `sender.url` | `sender.frameId` | `sender.tab.url` |
|--------|--------------|------------------|------------------|
| Page with no query | `{base}automation.html` | 0 | the same |
| Command bar | `{base}newtab.html?bar=1` | 0 | the same |
| Its embedded sidebar | `{base}sidebar.html?bar=1` | not 0 | `{base}newtab.html?bar=1` |
| Sidebar in a website | `{base}sidebar.html` | not 0 | `https://example.com/` |

V1, permissions:

| Call | Before | After the three questions |
|------|--------|---------------------------|
| `contains <all_urls>` | false | false |
| `contains *://*/*` | false | false |
| `contains https://access-probe.invalid/*` | false | false |
| `getAll().origins` | `[]` | `*://*.example.com/*`, `*://*.example.org/*`, `*://*.github.com/*` |

The answers gave single-website grants only. So V1 after the all-websites grant is still not measured.

V3 (confirmed): on example.com the frame sent `state.get` at the same millisecond as `DOMContentLoaded`, so the frame had already loaded by then. `margin-left` is 240px, the page cannot find the frame, and a real click on "+ New Tab" opened a command bar. "Before the page paints" is not measured.

Permission questions (times from the Safari log; the log does not contain the text of a question):

| Website | Probable time of the question | Click of the person | `state.get` answered |
|---------|-------------------------------|---------------------|----------------------|
| example.com | 21:31:06.7 | 21:31:13.1 | about 21:33:10 |
| example.org | 21:33:10.3 | 21:33:16.5 | about 21:35:14 |
| github.com | 21:35:14.3 | 21:35:17.7 | about 21:37:14 |

### State before a grant

- Measured: the person answered each question in 3 to 7 s, but `state.get` answered only after 120.5 to 120.9 s. The grant itself worked: the row had the title and the URL.
- 2 minutes is the limit in the WebKit source (`permissionRequestTimeout = 2_min` in `WebExtensionContextCocoa.mm`). `tabs.query` waits for the answer to a question or for this limit.
- Probable cause, not proven: `tabs.create` made the question, and the two `tabs.query` calls of `buildState` came while it was open. Safari does not seem to answer these later requests when the person clicks, so they wait for the limit. In round 3, where the calls came one after the other, the answer came directly after the click.
- Effect: before the all-websites grant, the sidebar and the command bar can stay without data for 2 minutes. The banner that explains the grant also needs the first `state.get`.

### Mode change

- Measured on an open example.com tab: after `storage.local.set({ sidebarMode: "hover" })` from an extension page, `margin-left` stayed 240px and the sidebar stayed open, also after the pointer moved to the edge and away.
- The same check passes in Chromium with the same files.
- Probable cause, not proven: `storage.onChanged` did not reach the content script in Safari 27.2. The WebKit source (main branch) does send this event to content scripts, so this needs a test. The run did not check if a page that loads later uses the new mode.
- If it is confirmed, Control+Shift+K and the toolbar button change the mode only after a reload of the page.

### Source check after the run (2026-12-16, WebKit main branch, not Safari 27.2 itself)

- State before a grant: `tabsQuery` (`WebExtensionContextAPITabsCocoa.mm`) collects the URLs of all matched tabs that have no grant and calls `requestPermissionToAccessURLs` one time for each `tabs.query` call. That function asks Safari one time and holds the answer of `tabs.query` until Safari answers or until `permissionRequestTimeout`. So each `tabs.query` before the all-websites grant is one request for a question. What Safari does with a second request while a question is open is not in the WebKit source. Not only `buildState` makes parallel calls: each open sidebar frame sends `state.get` after each `state.changed`.
- Mode change: `fireStorageChangedEventIfNeeded` (`WebExtensionContextAPIStorage.cpp`) sends `storage.onChanged` to content scripts for `storage.local`. `WebExtensionContext::processes` skips a page when the extension has no access to private data and the page has an ephemeral session that is not the default store of the controller. An automation window is such a candidate. The same run pattern occurred in round 3 (automated): the broadcast did not reach frames in websites, but it did in normal Safari. So the `sidebarMode` failure is possibly an effect of automation only. Not proven; the manual test decides.
- Manual result (2026-12-16, normal Safari 27.2, the person): on an open website, Control+Shift+K hides the sidebar immediately. `storage.onChanged` reaches the content script. The automated `sidebarMode` failure is an effect of the automation session, and WP2 (g) needs no fix. The pointer part of (g) (touch the left edge in mode `hover`) is not reported.

### Steps that remain for the person

1. P1, P2, P3 (with V1 after the all-websites grant: toolbar button > "Always Allow on Every Website").
2. P5 first, because it decides the open failure: on an open `https://example.com` press Control+Shift+K. Write down if the sidebar changes at once, and if not, if it changes after Cmd+R.
3. P4: WP2 (a) on github.com, and (h) to (l). Also the pointer part of (g), after step 2.
4. P6: WP3 (a) six times, (b), and (g) (`hello world` + Enter).
5. P7, P8 (one look in the normal profile), P9.

## WP5a results (2026-12-16, Xcode 27.3, build 27C47)

Coding session, checked again by the main session. The built app was not opened and Safari was not used.

Preconditions that were necessary (the person did both): `sudo xcodebuild -license`, then `sudo xcodebuild -runFirstLaunch`. After the licence only, the packager stopped with "A required plugin failed to load", and `xcodebuild -checkFirstLaunchStatus` had the exit code 69.

Packager, from the repository root:
`xcrun safari-web-extension-packager extension --project-location xcode --app-name "Tab Sidebar" --bundle-identifier com.example.tab-sidebar --macos-only --swift --no-open --no-prompt`
Exit code 0. No question, no warning about a manifest key, Xcode did not open, and no file in `extension/` changed. It made 26 files in `xcode/Tab Sidebar/`.

Differences from the plan and from K1:

| Point | Measured |
|-------|----------|
| Project file | `Tab Sidebar.xcodeproj/project.xcproj`, a JSON-like text file of 255 lines. There is no `project.pbxproj`. |
| References | Relative: `../../../extension/<file>`, one for each root file and one for the folder `icons`. A new root file must be added by hand. |
| App identifier | The packager prints `com.example.tab-sidebar` but writes `com.example.Tab-Sidebar`. Corrected by hand (`project.xcproj` line 138). The extension has `com.example.tab-sidebar.Extension`. |
| Deployment target | App 27.2; extension 12.0, set to 27.2 by hand (line 173). |
| Personal data | Three Swift files had a comment line "Created by" with the full name of the user. Removed. No user name, team id, organization name or absolute path. |
| Icons | All 10 `AppIcon` sizes made from the 128 px icon. No icon warning. |
| Signing | `CODE_SIGN_IDENTITY = -` and no team, by default. |
| Version | App and extension 1.0 (build 1); manifest 0.1.0. |
| Build settings | `-showBuildSettings` with `-scheme` shows only the app target; `-target "Tab Sidebar Extension"` shows the extension. |

A new packager run or `--rebuild-project` can bring back the wrong identifier, the name lines and the 12.0 target.

Build: `xcodebuild -project "xcode/Tab Sidebar/Tab Sidebar.xcodeproj" -scheme "Tab Sidebar" -configuration Debug -derivedDataPath build build` gave `** BUILD SUCCEEDED **` in 21 s. Warnings: "Using the first of multiple matching destinations"; "Metadata extraction skipped, no AppIntents.framework dependency found" (two times). Note: "Disabling hardened runtime with ad-hoc codesigning".

| Criterion | Result | Decisive output |
|-----------|--------|-----------------|
| C1 | PASS | 24 pass, 0 fail |
| C2 | PASS | `"version": "0.1.0",` |
| C3 | PASS | `** BUILD SUCCEEDED **` |
| C4 | PASS | `diff -r extension "$APPEX/Contents/Resources"` prints nothing |
| C5 | PASS | `com.example.tab-sidebar`, `com.example.tab-sidebar.Extension`, `com.apple.Safari.web-extension` |
| C6 | PASS | verify exit code 0; `Signature=adhoc`; `TeamIdentifier=not set`; the sandbox entitlement is there |
| C7 | PASS | prints nothing (before the edits: the three name lines) |
| C8 | PASS | `git status --short` shows only `?? xcode/` |
| C9 | PASS, with `grep -nE '"path": "/'` on `project.xcproj` | prints nothing |

Registration (different from K10): the build alone registered the extension. `pluginkit -mAvvv -p com.apple.Safari.web-extension` lists `com.example.tab-sidebar.Extension(1.0)` with the path of the app in `build/`, although nobody opened the app. Not measured: if Safari lists it (V5a, the person steps U3 to U5 of the plan).

### V5a and V5b: the local build in Safari (2026-12-16, the person, Safari 27.2)

| Build | Signature | Result |
|-------|-----------|--------|
| V5a, "Sign to Run Locally" | ad hoc, no team | Works after the install steps (U3, U4). After a Safari quit and start it is not active: "Allow unsigned extensions" is necessary again (as K4 says). If it then comes back with its data is not reported. |
| V5b, Personal Team (free Apple Account in Xcode) | "Apple Development" certificate, Apple certificate chain, team set, no provisioning profile | Works, and it is still there after a Safari quit and start, with "Allow unsigned extensions" off. |

V5b build: the person selected the Personal Team for the two targets in Xcode (this writes two `DEVELOPMENT_TEAM` lines into `project.xcproj`; local, not committed). Then, from the repository root:
`xcodebuild -project "xcode/Tab Sidebar/Tab Sidebar.xcodeproj" -scheme "Tab Sidebar" -configuration Debug -derivedDataPath build -allowProvisioningUpdates CODE_SIGN_IDENTITY="Apple Development" CODE_SIGN_STYLE=Automatic build`
Result: `** BUILD SUCCEEDED **`, no warning line; `codesign --verify --deep --strict` has exit code 0; the app has no embedded provisioning profile.

Not measured: if the V5b build still works after 8 days (K5), and after the certificate ends (one year). Xcode 27.3 has no command that lists the teams of an account, so the team selection needs the Xcode window one time.

Safari profiles (the person): in a second Safari profile the extension was not on. By Apple's documentation, each profile has its own list (Settings > Profiles > the profile > Extensions), and extensions are off in a new profile.


## Visible mode on a page that sets its own width (2026-12-17, the person, Safari 27.2)

Symptom: with the sidebar in the visible mode, Gmail was cut at the right side. Only the edge mode (Control+Shift+K) restored it; "Actual Size" and a reload did not.

Measured in the page (window 2560 px wide): `html` and `body` had the width 2560 and started at 240; `body` had `overflow-x: hidden`; the main block had the inline style `width: 2560px`, written by the script of the page. So the page sets its width to 100%, and the left margin of the sidebar only moved it.

Live test in the console: `width: calc(100% - 240px) !important` on `html` alone did not repair the layout; together with a `resize` event on `window` it did.

Fix in `applyMode` of `extension/content.js`: the visible mode also sets this width, the other mode removes it, and each call sends a `resize` event. Result (the person, Personal Team build): Gmail is complete in the visible mode.

Not covered: a page that takes its width from `window.innerWidth`, and a page with a padding or a border on `html` (it can become slightly too wide in the visible mode).
