// S3: the page origin comes from content.js in the URL hash, because sender.tab can be missing.
const origin = decodeURIComponent(location.hash.slice(1));

browser.runtime.onMessage.addListener(msg => {
  if (msg.type !== "ping") return;
  document.querySelector("#bc").textContent = "received";
  browser.runtime.sendMessage({ type: "frame.ack", origin });
});

browser.runtime.sendMessage({ type: "frame.hello", origin }).then(
  reply => { document.querySelector("#msg").textContent = `message ok, sender.tab.id = ${reply.tabId}`; },
  error => { document.querySelector("#msg").textContent = `message failed: ${error}`; },
);
