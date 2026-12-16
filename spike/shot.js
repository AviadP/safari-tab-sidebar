// S6b: show the capture and try three ways to copy it. Each result goes to the background.
const img = document.querySelector("img");
const out = document.querySelector("#out");
let blob = null; // decoded at load, so a click needs no async work before the clipboard call
let lastMethod = null;

// The error text, the resolved text, or a timeout: round 2 showed that clipboard.write can stay pending.
function resultWithin3s(promise) {
  const timeout = new Promise(resolve => setTimeout(resolve, 3000, "no result after 3 s"));
  return Promise.race([promise.catch(String), timeout]);
}

const methods = {
  A: async () => {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return "ok";
  },
  B: async () => {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": Promise.resolve(blob) })]);
    return "ok";
  },
  C: async () => {
    const range = document.createRange();
    range.selectNode(img);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand("copy") ? "ok" : "execCommand returned false";
  },
};

for (const [method, copy] of Object.entries(methods)) {
  document.querySelector(`#copy${method}`).addEventListener("click", async () => {
    lastMethod = method;
    out.textContent = `${method}: running…`;
    const result = await resultWithin3s(copy());
    out.textContent = `${method}: ${result}. Now go to Preview and press Cmd+N.`;
    await browser.runtime.sendMessage({ type: "s6.copy", method, result });
  });
}

document.querySelector("#works").addEventListener("click", async () => {
  await browser.runtime.sendMessage({ type: "s6.copy", method: lastMethod, result: "confirmed in Preview" });
  out.textContent = `${lastMethod}: recorded as confirmed in Preview. Stop here.`;
});

async function load() {
  const { dataUrl } = await browser.runtime.sendMessage({ type: "shot.get" });
  if (!dataUrl) {
    out.textContent = "No image: the capture failed or the background was unloaded. See S6 on the dashboard.";
    return;
  }
  img.src = dataUrl;
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), char => char.charCodeAt(0));
  blob = new Blob([bytes], { type: "image/png" });
  const result = await resultWithin3s(fetch(dataUrl).then(response => response.blob()).then(b => `ok, ${b.size} bytes`));
  await browser.runtime.sendMessage({ type: "s6.fetch", result: `${result} (decoded blob: ${blob.size} bytes)` });
}
load();
