import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createGalleryLoop } from "../assets/js/gallery-loop.js";
import { createHanabiFestivalWallpaper } from "../assets/js/hanabi-festival.js";

test("one pending frame, including handle 0, with background and reduced motion transitions", () => {
  let handle = 0,
    hidden = false,
    reduced = true,
    viewer = false,
    visible = true;
  const callbacks = new Map(),
    draws = [];
  const clock = {
    requestAnimationFrame(fn) {
      callbacks.set(handle, fn);
      return handle++;
    },
    cancelAnimationFrame(id) {
      callbacks.delete(id);
    },
  };
  const loop = createGalleryLoop(
    {
      inViewer: () => viewer,
      hasPreview: () => visible,
      reduced: () => reduced,
      hidden: () => hidden,
      preview: () => draws.push("preview"),
      stage: () => draws.push("stage"),
    },
    clock,
  );
  function frame() {
    assert.equal(callbacks.size, 1);
    const [[id, fn]] = callbacks;
    callbacks.delete(id);
    fn(120);
  }
  loop.refresh();
  loop.refresh();
  frame();
  assert.equal(callbacks.size, 0);
  reduced = false;
  loop.refresh();
  frame();
  viewer = true;
  frame();
  hidden = true;
  loop.refresh();
  assert.equal(callbacks.size, 0);
  hidden = false;
  loop.refresh();
  loop.suspend();
  loop.refresh();
  assert.equal(callbacks.size, 0);
  loop.resume();
  loop.resume();
  frame();
  viewer = false;
  visible = false;
  frame();
  assert.deepEqual(draws, ["preview", "preview", "stage", "stage"]);
  assert.equal(callbacks.size, 0);
});

test("gallery loads the module entry after Three.js and can draw without WebGL", async (t) => {
  const read = (path) =>
    readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const html = read("index.html");
  assert.match(
    html,
    /vendor\/three\.min\.js[\s\S]*<script type="module" src="assets\/js\/app\.js">/,
  );
  assert.match(read("assets/js/app.js"), /from "\.\/wallpapers\.js"/);
  globalThis.window = globalThis;
  t.after(() => {
    delete globalThis.window;
    delete globalThis.THREE;
    delete globalThis.document;
  });
  const { wallpapers } = await import("../assets/js/wallpapers.js");
  assert.equal(
    wallpapers.find((w) => w.id === "hanabi-festival").create,
    createHanabiFestivalWallpaper,
  );
  const fallback = createHanabiFestivalWallpaper();
  assert.equal(fallback.unavailable, true);
  let fills = 0;
  fallback.draw(
    {
      createLinearGradient: () => ({ addColorStop() {} }),
      fillRect() {
        fills++;
      },
    },
    200,
    300,
  );
  assert.equal(fills, 1);

  // Real scene graph, camera and particle updates. No GPU or pixel comparison.
  const sandbox = {};
  vm.runInNewContext(read("assets/js/vendor/three.min.js"), sandbox);
  globalThis.THREE = sandbox.THREE;
  const pixels = (w, h) => ({
    width: w,
    height: h,
    data: new Uint8ClampedArray(w * h * 4),
  });
  const ctx = new Proxy(
    {
      createImageData: pixels,
      getImageData: (x, y, w, h) => pixels(w, h),
      createRadialGradient: () => ctx,
      createLinearGradient: () => ctx,
    },
    { get: (target, key) => target[key] ?? (() => {}) },
  );
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  const fovs = new Set();
  THREE.WebGLRenderer = class {
    domElement = {};
    shadowMap = {};
    setSize(width, height) {
      this.domElement = { width, height };
    }
    setPixelRatio() {}
    setRenderTarget() {}
    clear() {}
    render(scene, camera) {
      if (camera.isPerspectiveCamera) {
        assert.ok(scene.children.length > 0);
        assert.ok(camera.position.toArray().every(Number.isFinite));
        fovs.add(camera.fov);
      }
    }
  };
  const scene = createHanabiFestivalWallpaper();
  assert.ok(!scene.unavailable);
  scene.draw(ctx, 390, 844, 0.01);
  scene.onTap(0.52, 0.33);
  scene.setYawNormalized(-0.2);
  for (let n = 1; n <= 60; n++) scene.draw(ctx, 1280, 720, n / 24);
  assert.equal(scene.isOrbiting(), false);
  assert.deepEqual([...fovs], [48 + (1 - 390 / 844) * 34, 48]);
});

test("static fallback stops requesting frames and a scene change resumes playback", () => {
  let viewer = false,
    animated = false,
    pending = null;
  const loop = createGalleryLoop(
    {
      inViewer: () => viewer,
      hasPreview: () => true,
      reduced: () => false,
      hidden: () => false,
      preview: () => false,
      stage: () => animated,
    },
    {
      requestAnimationFrame(fn) {
        pending = fn;
        return 1;
      },
      cancelAnimationFrame() {
        pending = null;
      },
    },
  );
  function draw() {
    loop.refresh();
    const cb = pending;
    pending = null;
    cb(100);
  }
  draw();
  assert.equal(pending, null);
  viewer = true;
  draw();
  assert.equal(pending, null);
  animated = true;
  draw();
  assert.equal(typeof pending, "function");
  loop.stop();
});
