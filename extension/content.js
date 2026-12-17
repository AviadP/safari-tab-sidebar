// Adds the sidebar to a web page, applies sidebarMode, and reports the page icon. Runs in the top frame only.
// Safari can run this file again in the same page, so it has no top-level const: to declare one again is an error.

function reportIcon() {
  const link = document.querySelector("link[rel~='icon']");
  browser.runtime.sendMessage({ type: "page.icon", url: link?.href || `${location.origin}/favicon.ico` });
}

async function addSidebar() {
  const ZONE_ID = "tab-sidebar-hot-zone";
  const SIDEBAR_WIDTH = "240px";
  const HOT_ZONE_WIDTH = "8px";
  // Sign-in pop-ups are about 500 px wide; half of a 1440 px or 1280 px display is 720 px or 640 px.
  const MIN_PUSH_WIDTH = "640px";

  // Inline "!important" wins over all page CSS, and the CSSOM is not subject to the page CSP.
  const ZONE_STYLE = "all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important;"
    + "height: 100% !important; z-index: 2147483647 !important;";
  const FRAME_STYLE = "all: initial !important; display: block !important; height: 100% !important;"
    + `width: ${SIDEBAR_WIDTH} !important; color-scheme: light dark !important;`;

  let { sidebarMode } = await browser.storage.local.get("sidebarMode");

  const frame = document.createElement("iframe");
  frame.src = browser.runtime.getURL("sidebar.html");
  frame.title = "Sidebar";
  frame.style.cssText = FRAME_STYLE;

  // The hot zone contains the frame, so one mouseleave covers both, also when a fast pointer skips the frame.
  const zone = document.createElement("div");
  zone.id = ZONE_ID;
  zone.style.cssText = ZONE_STYLE;
  // The page must not read frame.src: its UUID is the same on all websites and can identify the user.
  zone.attachShadow({ mode: "closed" }).append(frame);

  const wideWindow = matchMedia(`(min-width: ${MIN_PUSH_WIDTH})`);
  let printing = false;
  let pushed;

  function setOpen(open) {
    zone.style.setProperty("width", open ? SIDEBAR_WIDTH : HOT_ZONE_WIDTH, "important");
    frame.style.setProperty("visibility", open ? "visible" : "hidden", "important");
  }

  function applyMode() {
    if (!zone.isConnected) return; // a newer injection replaced this zone
    pushed = sidebarMode !== "hover" && wideWindow.matches && !printing;
    if (pushed) {
      document.documentElement.style.setProperty("margin-left", SIDEBAR_WIDTH, "important");
      // A page that sets its own width (Gmail: 100%) moves with the margin but does not get narrower.
      document.documentElement.style.setProperty("width", `calc(100% - ${SIDEBAR_WIDTH})`, "important");
    } else {
      document.documentElement.style.removeProperty("margin-left");
      document.documentElement.style.removeProperty("width");
    }
    zone.style.setProperty("display", printing ? "none" : "block", "important");
    setOpen(pushed);
    // A page that calculates its layout in script does it again only after a resize event.
    window.dispatchEvent(new Event("resize"));
  }

  zone.addEventListener("mouseenter", () => setOpen(true));
  zone.addEventListener("mouseleave", () => setOpen(pushed));
  wideWindow.addEventListener("change", applyMode);
  window.addEventListener("beforeprint", () => {
    printing = true;
    applyMode();
  });
  window.addEventListener("afterprint", () => {
    printing = false;
    applyMode();
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.sidebarMode) return;
    sidebarMode = changes.sidebarMode.newValue;
    applyMode();
  });

  // The frame of an older injection is dead after the extension was added again.
  document.getElementById(ZONE_ID)?.remove();
  document.documentElement.append(zone);
  applyMode();
}

// PDF, SVG and XML documents get no sidebar.
if (document.contentType !== "application/pdf" && document.documentElement instanceof HTMLHtmlElement) {
  addSidebar();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", reportIcon);
  } else {
    reportIcon();
  }
}
