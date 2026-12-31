import { checkPocket } from "./pocket-browser.mjs";
import { checkGestures } from "./gallery-browser.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

// Every request is fulfilled locally, including navigations and API failures.
const origin = "https://fixture.invalid";
const browser = await chromium.launch({
  channel:
    process.env.TEST_BROWSER ||
    (process.env.CI || existsSync(chromium.executablePath())
      ? undefined
      : "chrome"),
});
const context = await browser.newContext({
  serviceWorkers: "block",
  viewport: { width: 390, height: 844 },
});
context.setDefaultTimeout(6000);
const errors = [];
context.on("page", (page) =>
  page.on("pageerror", (error) => errors.push(error.message)),
);
await context.route("**/*", (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname;
  if (url.origin !== origin || path.endsWith("three.min.js"))
    return route.abort();
  const file = join(".", path === "/" ? "index.html" : path);
  return existsSync(file)
    ? route.fulfill({ path: file })
    : route.fulfill({ status: 404 });
});
try {
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(origin + "/#w=hanabi-festival");
    await page.getByText("当前设备无法显示 WebGL 画面").waitFor();
    assert.equal(await page.isVisible("#viewer-orbit"), false);
    const canvas = page.locator("#stage-canvas");
    await canvas.dispatchEvent("pointerdown", { clientX: 160, clientY: 300 });
    await canvas.dispatchEvent("pointerup", { clientX: 160, clientY: 300 });
    assert.equal(await page.locator("#viewer.hud-hidden").count(), 0);
    await page.keyboard.press("Escape");
    await page.waitForURL(origin + "/");
    await page.locator("button.wp-card").click();
    await page.click("#viewer-close");
    await page.waitForURL(origin + "/");
    assert.equal(await page.locator("button.wp-card:focus").count(), 1);
  }
  await page.goto(origin + "/stickmen.html");
  await page.locator("#game-status").filter({ hasText: "暂停" }).waitFor();
  await checkPocket(context, origin);
  await checkGestures(context, origin);
  assert.deepEqual(errors, []);
  console.log(
    "PASS demo browser: WebGL fallback, focus return and reduced motion",
  );
} finally {
  if (errors.length) console.error(errors);
  await browser.close();
}
