import assert from "node:assert/strict";

// A lightweight interactive scene lets CI exercise the real viewer without a GPU.
export async function checkGestures(context, origin) {
  const page = await context.newPage();
  const base = origin + "/";
  await page.route(base + "index.html", (r) =>
    r.fulfill({ path: "index.html" }),
  );
  await page.route(base + "assets/js/wallpapers.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: `export const demoPages=[];
   export const wallpapers=["first","second"].map(id=>({
    id,title:id,subtitle:"fixture",tag:"test",baseColor:"#000",
    create(){return {draw(){}, onTap(){window.taps=(window.taps||0)+1}}}
   }));`,
    }),
  );
  await page.goto(base + "index.html#w=first");
  await page.waitForSelector("#viewer.is-open");
  const canvas = page.locator("#stage-canvas");
  const failures = [];
  const send = (type, pointerId, y = 370, button = 0) =>
    canvas.dispatchEvent(type, {
      pointerId,
      pointerType: button === 2 ? "mouse" : "touch",
      clientX: 120,
      clientY: y,
      button,
      bubbles: true,
    });
  async function verify(expectHidden, why) {
    if (
      Boolean(await page.locator("#viewer.hud-hidden").count()) !== expectHidden
    )
      failures.push(why);
  }
  const show = () =>
    page.locator("#viewer").evaluate((v) => v.classList.remove("hud-hidden"));
  await send("pointerdown", 1);
  await send("pointermove", 1, 480);
  await send("pointerdown", 2, 18);
  await send("pointerup", 2, 18);
  await send("pointerup", 1, 480);
  await verify(false, "a second contact cannot turn a drag into a tap");
  await show();
  await send("pointerdown", 3);
  await send("pointercancel", 4);
  await send("pointerup", 3);
  await verify(true, "an unrelated cancellation cannot consume a tap");
  await show();
  await send("pointerdown", 5, 370, 2);
  await send("pointerup", 5, 370, 2);
  await verify(false, "a secondary mouse button cannot hide the controls");
  if ((await page.evaluate(() => window.taps)) !== 2)
    failures.push("secondary contact cannot trigger an extra effect");
  await show();
  await send("pointerdown", 6);
  await page.keyboard.press("ArrowRight");
  await page.waitForURL(base + "index.html#w=second");
  await send("pointerup", 6);
  await verify(false, "old gesture cannot affect new scene");
  await show();
  await send("pointerdown", 7);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await send("pointerup", 7);
  await verify(false, "blur cancels the gesture");
  await page.locator("body").dispatchEvent("keydown", {
    key: "ArrowLeft",
    altKey: true,
    bubbles: true,
  });
  if (new URL(page.url()).hash !== "#w=second")
    failures.push("leave browser shortcuts alone");
  await page.close();
  assert.deepEqual(failures, []);
}
