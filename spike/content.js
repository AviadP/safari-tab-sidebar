// S3: report that the content script ran, then add an extension-page iframe that messages the background.
browser.runtime.sendMessage({ type: "cs.hello", url: location.href, contentType: document.contentType });

// S2b: tells the background that this page was the active tab until now.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) browser.runtime.sendMessage({ type: "page.hidden", t: Date.now(), kind: "web page", host: location.host });
});

const frame = document.createElement("iframe");
frame.src = `${browser.runtime.getURL("frame.html")}#${encodeURIComponent(location.origin)}`;
frame.style.cssText = "position:fixed;right:8px;bottom:8px;width:320px;height:64px;z-index:2147483647;border:2px solid #c00;background:#fff";
document.documentElement.append(frame);
