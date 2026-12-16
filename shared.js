// Functions for the sidebar and the command bar. A classic script: both pages load it before their own script.

// Never rejects: on a failure it resolves to { ok: false, error }.
async function send(msg) {
  try {
    const response = await browser.runtime.sendMessage(msg);
    return response ?? { ok: false, error: "no_response" };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

// Returns one element with no fixed size: the page CSS sets it. It contains the icon, or a letter if there is no icon.
function iconElement({ icon, title }) {
  const element = document.createElement("span");
  element.className = "icon";

  const letter = document.createElement("span");
  letter.className = "letter";
  letter.ariaHidden = "true";
  letter.textContent = title.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? "?";
  if (!icon) {
    element.append(letter);
    return element;
  }

  const image = document.createElement("img");
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  image.addEventListener("error", () => image.replaceWith(letter));
  image.src = icon;
  element.append(image);
  return element;
}
