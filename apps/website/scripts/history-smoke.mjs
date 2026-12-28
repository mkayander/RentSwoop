import assert from "node:assert/strict";

export async function historySmoke(page) {
  const click = (name) =>
    page.locator("::-p-aria(" + name + '[role="button"])').click();
  const expectText = (text) =>
    page.waitForFunction((t) => document.body.innerText.includes(t), {}, text);
  const close = async () => {
    await click("Close");
    await page.waitForFunction(
      () =>
        !history.state?.atlasSheet && !document.querySelector("dialog[open]"),
    );
  };
  await click("View home details");
  await click("Dismiss");
  await expectText("Dismissed");
  await close();
  await click("Catalog");
  await expectText("Changed or decided · 1");
  const file = await page.evaluate(() => {
    let content;
    const original = Reflect.get(HTMLAnchorElement.prototype, "click");
    const create = Reflect.get(URL, "createObjectURL");
    URL.createObjectURL = (blob) => {
      content = blob.text();
      return create(blob);
    };
    HTMLAnchorElement.prototype.click = () => {};
    try {
      Array.from(document.querySelectorAll("dialog button"))
        .find((b) => b.textContent.includes("Save history"))
        .click();
      return content;
    } finally {
      URL.createObjectURL = create;
      HTMLAnchorElement.prototype.click = original;
    }
  });
  const saved = JSON.parse(file);
  assert.equal(saved.actions.at(-1).value, "dismiss");
  assert.doesNotMatch(file, /photo|insights|lat|lon|address/);
  await page.reload();
  await click("Catalog");
  await page.evaluate((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([text], "history.json", { type: "application/json" }),
    );
    const input = Array.from(
      document.querySelectorAll('dialog input[type="file"]'),
    ).at(-1);
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, file);
  await expectText("History restored.");
  await expectText("Dismissed");
  await page.evaluate(() =>
    Array.from(document.querySelectorAll("dialog button"))
      .find((b) => b.textContent.includes("Dismissed"))
      .click(),
  );
  await click("Pursue");
  await expectText("Pursuing");
  await click("Clear");
  await expectText("Decision cleared");
  await close();
}
