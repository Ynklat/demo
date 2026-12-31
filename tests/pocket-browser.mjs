import assert from "node:assert/strict";

export async function checkPocket(context, origin) {
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() =>
    sessionStorage.setItem("demo-naruto-pocket-count", "1"),
  );
  await page.goto(origin + "/stickmen.html");
  const pocket = page.locator("#naruto-pocket");
  const failures = [];
  function verify(ok, label) {
    if (!ok) failures.push(label);
  }
  const contact = (type, pointerId) =>
    pocket.dispatchEvent(type, {
      pointerId,
      pointerType: "touch",
      button: 0,
      bubbles: true,
    });
  const active = () =>
    page.evaluate(() => window.Demo.StickmenFX.charge.active);
  await contact("pointerdown", 1);
  verify(!(await active()), "no charging until player opts in");
  await contact("pointercancel", 1);
  await page.click("#game-status button");
  await page.waitForSelector("#game-controls");
  await contact("pointerdown", 2);
  await contact("pointerdown", 3);
  verify(
    await page.evaluate(() => window.Demo.StickmenFX.charge.pointerId === 2),
    "second touch cannot restart long press",
  );
  await contact("pointerup", 3);
  verify(await active(), "other finger cannot end the charge");
  await contact("pointerup", 2);
  verify(!(await active()), "own release ends the charge");
  await contact("pointerdown", 4);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  verify(!(await active()), "window blur cancels long press");
  await contact("pointercancel", 4);
  await page.evaluate(() => {
    document.querySelector("#game-fire").click();
    document.querySelector("#game-collect").click();
  });
  await page.waitForFunction(
    () =>
      sessionStorage.getItem("demo-naruto-pocket-count") === "1" &&
      !document.querySelector(".naruto-fly"),
  );
  verify(
    await pocket.evaluate((node) => node.classList.contains("is-visible")),
    "a collected token restores the empty pocket",
  );
  await page.click("#game-fire");
  await page.waitForFunction(() => !window.Demo.StickmenFX.charge.ejecting);
  verify(
    await pocket.isDisabled(),
    "empty pocket cannot receive keyboard focus",
  );
  await page.close();
  assert.deepEqual(failures, []);
}
