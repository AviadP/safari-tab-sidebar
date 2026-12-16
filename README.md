# Tab Sidebar

A Safari web extension for macOS. It adds a sidebar with favorites, pinned pages and open tabs to each web page, and a command bar to each new tab.

Status: version 0.1.0. It is not in the App Store. You load it from this repository.

## Features

**Sidebar in each web page**

- Favorites: up to 12 tiles with the icon of the page.
- Pinned: entries that stay when their tab closes. You can rename an entry.
- Tabs: the open tabs of the window, with buttons to pin, to add to the favorites, and to close.
- Two modes: the sidebar stays visible and the page moves to the right, or the sidebar shows only when the pointer touches the left edge. Control+Shift+K or the toolbar button changes the mode.
- A window that is less than 640 px wide always uses the second mode. A printed page has no sidebar.

**Command bar in each new tab**

- Cmd+T opens the command bar, and you can type immediately.
- It searches the open tabs, the favorites and the pinned entries.
- A URL opens the page. Other text starts a Google search.
- Arrow keys select a result, Enter opens it, Esc clears the field.

## Privacy

The extension has no server and sends no data to its developer. Favorites, pinned entries and settings stay in the extension storage of Safari on your Mac. The sidebar loads the icon of a page from the host of that page.

## Requirements

- Safari 27 on macOS 27 (tested with Safari 27.2 on macOS 27.2).
- For the app build: Xcode 27 (tested with Xcode 27.3).
- For the tests: Node.js. The tests need no package.

## Install for development

1. Safari > Settings > Advanced: select "Show features for web developers".
2. Safari > Settings > Developer: select "Allow unsigned extensions", click "Add Temporary Extension…" and select the folder `extension/`.
3. Safari > Settings > General: set "New tabs open with" to "Tab Sidebar".
4. Open a website, click the Tab Sidebar button in the toolbar, and select "Always Allow on Every Website".

Safari removes a temporary extension when it quits.

## Build the app

The folder `xcode/` contains an Xcode project that packs the files of `extension/` into a macOS app.

```bash
xcodebuild -project "xcode/Tab Sidebar/Tab Sidebar.xcodeproj" -scheme "Tab Sidebar" -configuration Debug -derivedDataPath build build
```

Open `build/Build/Products/Debug/Tab Sidebar.app` one time. Then select "Tab Sidebar" in Safari > Settings > Extensions, and do steps 3 and 4 of the section above.

Signing:

- The project signs the app to run locally. Safari then needs "Allow unsigned extensions" after each start.
- If you select a development team for the two targets in Xcode (a free Apple Account is sufficient), the extension stays on after a Safari quit.
- The bundle identifier `com.example.tab-sidebar` is a placeholder.

A new file in the root of `extension/` must be added to the Xcode project by hand.

## Tests

```bash
node --test test/
```

`automation/run.mjs` runs acceptance checks in a Safari automation window through `safaridriver`. Read the comment at the top of that file before you use it.

## Repository layout

| Path | Content |
|------|---------|
| `extension/` | The extension: manifest, background script, sidebar, command bar |
| `xcode/` | The Xcode project of the containing app |
| `test/` | Unit tests of the background script |
| `automation/` | Acceptance runner for Safari |
| `docs/PLAN.md` | The specification and the design decisions |
| `docs/SPIKES.md` | Measured behaviour of Safari, and test results |
| `spike/` | A test extension that was used for the measurements |

## Known limits

- Safari gives an extension no function to hide its tab bar, and no function to change what Cmd+T does. The command bar is thus the new-tab page.
- Before you give access to all websites, the sidebar and the command bar can stay empty for up to 2 minutes.
- Each Safari profile has its own list of extensions. Turn the extension on in Safari > Settings > Profiles for each profile.

## Licence

MIT. See [LICENSE](LICENSE).
