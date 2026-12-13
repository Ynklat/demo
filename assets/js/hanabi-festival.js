/* ==========================================================================
   夏夜花火大会 (3D WebGL · Three.js + GLSL Shaders · 电影浅景深虚化版)
   - 光学级大光圈前景虚化（f/1.4 浅景深）：焦点锁定在远方夜空烟花与河面，
     前景观演人群自动按真实物距呈现奶油般散景虚化、发丝烟花轮廓光与微亮手机虚焦光斑
   - 写实流体河面：高密网格真实 3D 涌浪 + 5 层域扭曲微涟漪法线 + 波谷吸光与锐利碎波高光
   - 精细日式建筑纹理：512px 町屋木板/漆喰灰泥/格栅立面 + 凹凸贴图 + 本瓦屋顶瓦棱纹理 + 下檐飞挑
   ========================================================================== */

(function () {
  "use strict";

  function createSeededRandom(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /* ------------------------------------------------------------------------
     共享离屏 WebGLRenderer
     ------------------------------------------------------------------------ */
  var sharedRenderer = null;
  var webglUnavailable = false;

  function getSharedRenderer() {
    if (webglUnavailable || typeof window.THREE === "undefined") return null;
    if (sharedRenderer) return sharedRenderer;
    try {
      var canvas = document.createElement("canvas");
      sharedRenderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: false,
        alpha: false,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false
      });
      sharedRenderer.setPixelRatio(1);
      sharedRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      sharedRenderer.toneMappingExposure = 1.16;
      sharedRenderer.outputEncoding = THREE.sRGBEncoding;
      sharedRenderer.shadowMap.enabled = false;
      return sharedRenderer;
    } catch (e) {
      webglUnavailable = true;
      return null;
    }
  }

  // 探测 GPU 是否支持 16-bit 浮点线性 HDR 渲染缓冲（兼容 Safari / 移动端 WebGL1 & WebGL2，支持则启用真 HDR，不支持自动无损回退）
  function getHdrRenderTargetType(renderer) {
    try {
      if (renderer && renderer.getContext) {
        var gl = renderer.getContext();
        if (gl) {
          var isWebGL2 = !!(renderer.capabilities && renderer.capabilities.isWebGL2);
          if (isWebGL2) {
            if (gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) {
              return THREE.HalfFloatType;
            }
          } else if (gl.getExtension("OES_texture_half_float") && (gl.getExtension("EXT_color_buffer_half_float") || gl.getExtension("OES_texture_half_float_linear"))) {
            return THREE.HalfFloatType;
          }
        }
      }
    } catch (e) {}
    return THREE.UnsignedByteType;
  }

  /* ------------------------------------------------------------------------
     真实摄影比例人像背影剪影 + 真·可分离高斯光学虚化贴图生成器（零重影、零环状伪影）
     - 严格遵循真实人体头肩比（肩宽 ≈ 2.0~2.25 × 头宽），自然溜肩与写实发型
     - 启动时在 256×256 缓冲上执行 3 次可分离盒式滤波（数学等价真实高斯散景，100% 兼容 Safari）
     - Alpha: 奶油般平滑虚焦剪影（内部实心不透视，彻底杜绝半透幽灵重叠）
     - Green: 仅位于头顶发丝与肩线上缘的真实逆光轮廓光遮罩
     - Red:   举起拍摄的手机屏幕柔和虚焦光斑
     ------------------------------------------------------------------------ */
  function gaussianBlurChannel(src, w, h, radius) {
    if (radius < 1) return new Float32Array(src);
    var cur = new Float32Array(src);
    var tmp = new Float32Array(w * h);
    var r = Math.max(1, Math.round(radius));
    var inv = 1 / (r * 2 + 1);

    for (var pass = 0; pass < 3; pass++) {
      // 水平方向前缀滑动窗口
      for (var y = 0; y < h; y++) {
        var row = y * w;
        var sum = 0;
        for (var k = -r; k <= r; k++) {
          sum += cur[row + clamp(k, 0, w - 1)];
        }
        for (var x = 0; x < w; x++) {
          tmp[row + x] = sum * inv;
          var xOut = clamp(x - r, 0, w - 1);
          var xIn = clamp(x + r + 1, 0, w - 1);
          sum += cur[row + xIn] - cur[row + xOut];
        }
      }
      // 垂直方向前缀滑动窗口
      for (var x2 = 0; x2 < w; x2++) {
        var sum2 = 0;
        for (var k2 = -r; k2 <= r; k2++) {
          sum2 += tmp[clamp(k2, 0, h - 1) * w + x2];
        }
        for (var y2 = 0; y2 < h; y2++) {
          cur[y2 * w + x2] = sum2 * inv;
          var yOut = clamp(y2 - r, 0, h - 1);
          var yIn = clamp(y2 + r + 1, 0, h - 1);
          sum2 += tmp[yIn * w + x2] - tmp[yOut * w + x2];
        }
      }
    }
    return cur;
  }

  // 将绘制好的分体人物部位烘焙为带光学柔焦 + 超平滑体积法线 + 内部次表面散射的贴图对
  function bakeBokehPartTextures(colC, blurRadius) {
    var W = colC.width;
    var H = colC.height;
    var ctx = colC.getContext("2d");
    var colImg = ctx.getImageData(0, 0, W, H);
    var cData = colImg.data;

    var rPre = new Float32Array(W * H);
    var gPre = new Float32Array(W * H);
    var bPre = new Float32Array(W * H);
    var aSrc = new Float32Array(W * H);

    for (var i = 0; i < W * H; i++) {
      var a0 = cData[i * 4 + 3] / 255;
      aSrc[i] = a0;
      rPre[i] = (cData[i * 4] / 255) * a0;
      gPre[i] = (cData[i * 4 + 1] / 255) * a0;
      bPre[i] = (cData[i * 4 + 2] / 255) * a0;
    }

    var aBlur = gaussianBlurChannel(aSrc, W, H, blurRadius);
    var rBlur = gaussianBlurChannel(rPre, W, H, blurRadius);
    var gBlur = gaussianBlurChannel(gPre, W, H, blurRadius);
    var bBlur = gaussianBlurChannel(bPre, W, H, blurRadius);

    var normRadius = Math.max(12, Math.round(blurRadius * 2.4 + 6));
    var aNorm = gaussianBlurChannel(aSrc, W, H, normRadius);
    var rimRaw = new Float32Array(W * H);
    var nStep = Math.max(4, Math.round(blurRadius * 1.1 + 2));
    for (var ry = 0; ry < H; ry++) {
      var vWeight = clamp(1.0 - (ry / H) * 0.95, 0, 1);
      var ryUp = clamp(ry - nStep, 0, H - 1);
      var ryDn = clamp(ry + nStep, 0, H - 1);
      for (var rx = 0; rx < W; rx++) {
        var rIdx = ry * W + rx;
        var rxL = clamp(rx - nStep, 0, W - 1);
        var rxR = clamp(rx + nStep, 0, W - 1);
        var rgx = aNorm[ry * W + rxR] - aNorm[ry * W + rxL];
        var rgy = aNorm[ryDn * W + rx] - aNorm[ryUp * W + rx];
        var rgLen = Math.sqrt(rgx * rgx + rgy * rgy);
        rimRaw[rIdx] = aBlur[rIdx] * clamp(rgLen * 1.2, 0, 1) * (0.28 + 0.72 * vWeight);
      }
    }
    var rimBlur = gaussianBlurChannel(rimRaw, W, H, Math.max(6, Math.round(blurRadius * 1.1 + 4)));

    var maskC = document.createElement("canvas");
    maskC.width = W;
    maskC.height = H;
    var mctx = maskC.getContext("2d");
    var maskImg = mctx.createImageData(W, H);
    var mData = maskImg.data;

    for (var y = 0; y < H; y++) {
      var yUp = clamp(y - nStep, 0, H - 1);
      var yDn = clamp(y + nStep, 0, H - 1);
      for (var x = 0; x < W; x++) {
        var idx = y * W + x;
        var a = aBlur[idx];
        if (a > 0.002) {
          var invA = 1.0 / a;
          cData[idx * 4] = Math.round(clamp(rBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 1] = Math.round(clamp(gBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 2] = Math.round(clamp(bBlur[idx] * invA, 0, 1) * 255);
        } else {
          cData[idx * 4] = 0;
          cData[idx * 4 + 1] = 0;
          cData[idx * 4 + 2] = 0;
        }
        cData[idx * 4 + 3] = 255;

        var xL = clamp(x - nStep, 0, W - 1);
        var xR = clamp(x + nStep, 0, W - 1);
        var gx = aNorm[y * W + xR] - aNorm[y * W + xL];
        var gy = aNorm[yDn * W + x] - aNorm[yUp * W + x];
        var gLen = Math.sqrt(gx * gx + gy * gy);
        var nx = (-gx) / (gLen + 0.36);
        var ny = gy / (gLen + 0.36);
        var rimSoft = rimBlur[idx] * Math.pow(clamp(a, 0, 1), 1.45);

        mData[idx * 4] = Math.round(clamp(0.5 + 0.5 * nx, 0, 1) * 255);
        mData[idx * 4 + 1] = Math.round(clamp(0.5 + 0.5 * ny, 0, 1) * 255);
        mData[idx * 4 + 2] = Math.round(clamp(rimSoft, 0, 1) * 255);
        mData[idx * 4 + 3] = Math.round(clamp(a, 0, 1) * 255);
      }
    }
    ctx.putImageData(colImg, 0, 0);
    mctx.putImageData(maskImg, 0, 0);

    var colorTex = new THREE.CanvasTexture(colC);
    colorTex.minFilter = THREE.LinearFilter;
    colorTex.magFilter = THREE.LinearFilter;
    colorTex.wrapS = THREE.ClampToEdgeWrapping;
    colorTex.wrapT = THREE.ClampToEdgeWrapping;

    var maskTex = new THREE.CanvasTexture(maskC);
    maskTex.minFilter = THREE.LinearFilter;
    maskTex.magFilter = THREE.LinearFilter;
    maskTex.wrapS = THREE.ClampToEdgeWrapping;
    maskTex.wrapT = THREE.ClampToEdgeWrapping;

    return { colorTex: colorTex, maskTex: maskTex };
  }

  // P6 极简大光圈底角奶油散景人影：整体自然斜方肌与发丝剪影，零纸扎人细肢、零硬轮廓
  function createP6BokehSilhouette(variant, blurRadius) {
    var W = 256;
    var H = 256;
    var c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    var ctx = c.getContext("2d");
    var cx = W * 0.5;
    var baseY = H + 8;
    var isFemale = (variant !== 0);
    var sw = isFemale ? 44 : 54;
    var headR = isFemale ? 20 : 21.5;
    var shoulderY = baseY - (isFemale ? 116 : 128);
    var tilt = variant === 1 ? -0.18 : (variant === 2 ? 0.14 : 0.08);
    var headCx = cx + tilt * 10;
    var headCy = shoulderY - headR * 1.44;

    // 整体连贯肩背与自然斜方肌（无细棍脖子、无生硬手臂）
    ctx.beginPath();
    ctx.moveTo(cx - sw * 1.08, baseY);
    ctx.bezierCurveTo(cx - sw * 1.14, baseY - 48, cx - sw * 1.10, shoulderY + 18, cx - sw * 0.86, shoulderY);
    ctx.bezierCurveTo(cx - sw * 0.48, shoulderY - 12, headCx - headR * 0.62, shoulderY - 14, headCx - headR * 0.48, headCy + headR * 0.72);
    ctx.lineTo(headCx + headR * 0.48, headCy + headR * 0.72);
    ctx.bezierCurveTo(headCx + headR * 0.62, shoulderY - 14, cx + sw * 0.48, shoulderY - 12, cx + sw * 0.86, shoulderY);
    ctx.bezierCurveTo(cx + sw * 1.10, shoulderY + 18, cx + sw * 1.14, baseY - 48, cx + sw * 1.08, baseY);
    ctx.closePath();

    var bg = ctx.createLinearGradient(cx - sw, shoulderY, cx + sw, baseY);
    bg.addColorStop(0.0, "#05070e");
    bg.addColorStop(0.5, "#090d18");
    bg.addColorStop(1.0, "#04060b");
    ctx.fillStyle = bg;
    ctx.fill();

    // 头部与柔和发型体积
    ctx.save();
    ctx.translate(headCx, headCy);
    ctx.rotate(tilt * 0.22);
    ctx.fillStyle = "#060810";
    ctx.beginPath();
    ctx.ellipse(0, 0, headR * 0.96, headR * 1.08, 0, 0, Math.PI * 2);
    ctx.fill();
    if (variant === 1) {
      // 柔和丸子头
      ctx.beginPath();
      ctx.ellipse(-tilt * 6, -headR * 0.95, headR * 0.46, headR * 0.40, 0.1, 0, Math.PI * 2);
      ctx.fill();
    } else if (variant === 2) {
      // 柔和披肩长发
      ctx.beginPath();
      ctx.moveTo(-headR * 1.0, -headR * 0.1);
      ctx.bezierCurveTo(-headR * 1.06, -headR * 1.12, headR * 1.06, -headR * 1.12, headR * 1.0, -headR * 0.1);
      ctx.bezierCurveTo(headR * 1.22, headR * 1.1, headR * 1.30, headR * 2.0, headR * 1.02, headR * 2.75);
      ctx.quadraticCurveTo(0, headR * 2.98, -headR * 1.02, headR * 2.75);
      ctx.bezierCurveTo(-headR * 1.30, headR * 2.0, -headR * 1.22, headR * 1.1, -headR * 1.0, -headR * 0.1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    return bakeBokehPartTextures(c, blurRadius);
  }

  // T5 柔和远山雾感连绵林带贴图：多层次细碎有机叶片簇与自然起伏树冠线
  function createSoftTreelineTexture() {
    var c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    var ctx = c.getContext("2d");
    var rand = createSeededRandom(202608);

    // 柔和渐变底部林影（左右边缘自然淡出，避免硬纸片裁切感）
    var baseGrad = ctx.createLinearGradient(0, 48, 0, 128);
    baseGrad.addColorStop(0, "rgba(160, 175, 195, 0.0)");
    baseGrad.addColorStop(0.35, "rgba(140, 158, 180, 0.55)");
    baseGrad.addColorStop(1, "rgba(110, 128, 152, 0.92)");
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.moveTo(8, 128);
    for (var x = 8; x <= 248; x += 6) {
      var u = (x - 8) / 240;
      var arch = Math.pow(Math.sin(u * Math.PI), 0.78);
      var ridge = 66 + (1.0 - arch) * 52 + Math.sin(u * Math.PI * 4.0) * 8 + Math.cos(u * Math.PI * 9.0) * 4;
      ctx.lineTo(x, ridge);
    }
    ctx.lineTo(248, 128);
    ctx.closePath();
    ctx.fill();

    // 多层柔和羽化树冠叶簇（径向软边缘，形成自然蓬松的夜色杉木/阔叶林剪影）
    for (var i = 0; i < 420; i++) {
      var u2 = rand();
      var arch2 = Math.pow(Math.sin(u2 * Math.PI), 0.85);
      var lx = 14 + u2 * 228;
      var topEdge = 54 + (1.0 - arch2) * 56 + Math.sin(u2 * Math.PI * 4.0) * 8;
      var ly = topEdge + (rand() - 0.25) * 48;
      if (ly > 125 || ly < 18) continue;
      var lr = 3.2 + rand() * 7.5;
      var val = 155 + Math.floor(rand() * 75);
      var alpha = (0.16 + rand() * 0.26) * arch2;
      var rg = ctx.createRadialGradient(lx, ly, lr * 0.1, lx, ly, lr);
      rg.addColorStop(0, "rgba(" + Math.round(val * 0.84) + "," + Math.round(val * 0.94) + "," + val + "," + alpha.toFixed(3) + ")");
      rg.addColorStop(0.65, "rgba(" + Math.round(val * 0.78) + "," + Math.round(val * 0.88) + "," + val + "," + (alpha * 0.48).toFixed(3) + ")");
      rg.addColorStop(1, "rgba(" + Math.round(val * 0.75) + "," + Math.round(val * 0.85) + "," + val + ",0)");
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(lx, ly, lr, 0, Math.PI * 2);
      ctx.fill();
    }

    var tex = new THREE.CanvasTexture(c);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  function createBokehRailingTexture(blurRadius) {
    var W = 256;
    var H = 256;
    var colC = document.createElement("canvas");
    colC.width = W;
    colC.height = H;
    var ctx = colC.getContext("2d");
    ctx.clearRect(0, 0, W, H);

    // 单个无缝平铺栏杆节段（顶扶手 + 中横杆 + 居中立柱与球顶），使用与人群一致的可分离高斯光学虚化
    var barGradTop = ctx.createLinearGradient(0, 44, 0, 62);
    barGradTop.addColorStop(0.0, "#1c2333");
    barGradTop.addColorStop(0.55, "#0e131d");
    barGradTop.addColorStop(1.0, "#07090f");
    ctx.fillStyle = barGradTop;
    ctx.fillRect(0, 46, W, 14);

    var barGradMid = ctx.createLinearGradient(0, 134, 0, 146);
    barGradMid.addColorStop(0.0, "#161c29");
    barGradMid.addColorStop(1.0, "#080a10");
    ctx.fillStyle = barGradMid;
    ctx.fillRect(0, 135, W, 9);

    var postGrad = ctx.createLinearGradient(120, 0, 136, 0);
    postGrad.addColorStop(0.0, "#07090f");
    postGrad.addColorStop(0.45, "#151c29");
    postGrad.addColorStop(1.0, "#07090f");
    ctx.fillStyle = postGrad;
    ctx.fillRect(122, 42, 12, H - 42);
    ctx.beginPath();
    ctx.arc(128, 42, 9.5, 0, Math.PI * 2);
    ctx.fill();

    var colImg = ctx.getImageData(0, 0, W, H);
    var cData = colImg.data;
    var rPre = new Float32Array(W * H);
    var gPre = new Float32Array(W * H);
    var bPre = new Float32Array(W * H);
    var aSrc = new Float32Array(W * H);

    for (var i = 0; i < W * H; i++) {
      var a0 = cData[i * 4 + 3] / 255;
      aSrc[i] = a0;
      rPre[i] = (cData[i * 4] / 255) * a0;
      gPre[i] = (cData[i * 4 + 1] / 255) * a0;
      bPre[i] = (cData[i * 4 + 2] / 255) * a0;
    }

    var aBlur = gaussianBlurChannel(aSrc, W, H, blurRadius);
    var rBlur = gaussianBlurChannel(rPre, W, H, blurRadius);
    var gBlur = gaussianBlurChannel(gPre, W, H, blurRadius);
    var bBlur = gaussianBlurChannel(bPre, W, H, blurRadius);

    var maskC = document.createElement("canvas");
    maskC.width = W;
    maskC.height = H;
    var mctx = maskC.getContext("2d");
    var maskImg = mctx.createImageData(W, H);
    var mData = maskImg.data;

    var dy = Math.max(2, Math.round(blurRadius * 0.72));
    for (var y = 0; y < H; y++) {
      var vWeight = clamp(1.0 - (y / H) * 1.15, 0, 1);
      var yUp = clamp(y - dy, 0, H - 1);
      var yDn = clamp(y + dy, 0, H - 1);
      for (var x = 0; x < W; x++) {
        var idx = y * W + x;
        var a = aBlur[idx];
        if (a > 0.002) {
          var invA = 1.0 / a;
          cData[idx * 4] = Math.round(clamp(rBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 1] = Math.round(clamp(gBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 2] = Math.round(clamp(bBlur[idx] * invA, 0, 1) * 255);
        } else {
          cData[idx * 4] = 0;
          cData[idx * 4 + 1] = 0;
          cData[idx * 4 + 2] = 0;
        }
        cData[idx * 4 + 3] = 255;

        var aUp = aBlur[yUp * W + x];
        var aDn = aBlur[yDn * W + x];
        var topRim = a * clamp((aDn - aUp) * 1.25, 0, 1) * vWeight;

        mData[idx * 4] = 0;
        mData[idx * 4 + 1] = Math.round(clamp(topRim, 0, 1) * 255);
        mData[idx * 4 + 2] = 0;
        mData[idx * 4 + 3] = Math.round(clamp(a, 0, 1) * 255);
      }
    }
    ctx.putImageData(colImg, 0, 0);
    mctx.putImageData(maskImg, 0, 0);

    var colorTex = new THREE.CanvasTexture(colC);
    colorTex.minFilter = THREE.LinearFilter;
    colorTex.magFilter = THREE.LinearFilter;
    colorTex.wrapS = THREE.RepeatWrapping;
    colorTex.wrapT = THREE.ClampToEdgeWrapping;

    var maskTex = new THREE.CanvasTexture(maskC);
    maskTex.minFilter = THREE.LinearFilter;
    maskTex.magFilter = THREE.LinearFilter;
    maskTex.wrapS = THREE.RepeatWrapping;
    maskTex.wrapT = THREE.ClampToEdgeWrapping;

    return { colorTex: colorTex, maskTex: maskTex };
  }

  function createBokehBollardPair(blurRadius) {
    var W = 128;
    var H = 192;
    var colC = document.createElement("canvas");
    colC.width = W;
    colC.height = H;
    var ctx = colC.getContext("2d");
    ctx.clearRect(0, 0, W, H);

    var glowSrc = new Float32Array(W * H);
    var warmSrc = new Float32Array(W * H);

    // 1. 深色木铁底座与立柱
    var standGrad = ctx.createLinearGradient(50, 0, 78, 0);
    standGrad.addColorStop(0.0, "#07080d");
    standGrad.addColorStop(0.5, "#181c26");
    standGrad.addColorStop(1.0, "#07080d");
    ctx.fillStyle = standGrad;
    ctx.fillRect(54, 118, 20, 62);
    ctx.fillRect(46, 174, 36, 12);

    // 2. 暖光灯笼芯（本体微暗底色 + 独立发光遮罩）
    var coreGrad = ctx.createLinearGradient(48, 66, 80, 118);
    coreGrad.addColorStop(0.0, "#402814");
    coreGrad.addColorStop(1.0, "#24140a");
    ctx.fillStyle = coreGrad;
    ctx.fillRect(50, 66, 28, 52);

    // 3. 尖顶小檐
    ctx.fillStyle = "#0b0d14";
    ctx.beginPath();
    ctx.moveTo(40, 68);
    ctx.lineTo(64, 48);
    ctx.lineTo(88, 68);
    ctx.closePath();
    ctx.fill();

    for (var gy = 67; gy <= 117; gy++) {
      var vy = (gy - 67) / 50;
      var vGlow = 0.85 + 0.15 * Math.sin(vy * Math.PI);
      for (var gx = 51; gx <= 77; gx++) {
        var vx = (gx - 64) / 14;
        var gVal = vGlow * (1.0 - vx * vx * 0.25);
        glowSrc[gy * W + gx] = gVal;
        warmSrc[gy * W + gx] = gVal * 0.88;
      }
    }

    var colImg = ctx.getImageData(0, 0, W, H);
    var cData = colImg.data;
    var rPre = new Float32Array(W * H);
    var gPre = new Float32Array(W * H);
    var bPre = new Float32Array(W * H);
    var aSrc = new Float32Array(W * H);

    for (var i = 0; i < W * H; i++) {
      var a0 = cData[i * 4 + 3] / 255;
      aSrc[i] = a0;
      rPre[i] = (cData[i * 4] / 255) * a0;
      gPre[i] = (cData[i * 4 + 1] / 255) * a0;
      bPre[i] = (cData[i * 4 + 2] / 255) * a0;
    }

    var aBlur = gaussianBlurChannel(aSrc, W, H, blurRadius);
    var rBlur = gaussianBlurChannel(rPre, W, H, blurRadius);
    var gBlur = gaussianBlurChannel(gPre, W, H, blurRadius);
    var bBlur = gaussianBlurChannel(bPre, W, H, blurRadius);
    var glowBlur = gaussianBlurChannel(glowSrc, W, H, blurRadius);
    var warmBlur = gaussianBlurChannel(warmSrc, W, H, blurRadius);

    var maskC = document.createElement("canvas");
    maskC.width = W;
    maskC.height = H;
    var mctx = maskC.getContext("2d");
    var maskImg = mctx.createImageData(W, H);
    var mData = maskImg.data;

    var dy = Math.max(2, Math.round(blurRadius * 0.72));
    for (var y = 0; y < H; y++) {
      var vWeight = clamp(1.0 - (y / H) * 1.15, 0, 1);
      var yUp = clamp(y - dy, 0, H - 1);
      var yDn = clamp(y + dy, 0, H - 1);
      for (var x = 0; x < W; x++) {
        var idx = y * W + x;
        var a = aBlur[idx];
        if (a > 0.002) {
          var invA = 1.0 / a;
          cData[idx * 4] = Math.round(clamp(rBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 1] = Math.round(clamp(gBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 2] = Math.round(clamp(bBlur[idx] * invA, 0, 1) * 255);
        } else {
          cData[idx * 4] = 0;
          cData[idx * 4 + 1] = 0;
          cData[idx * 4 + 2] = 0;
        }
        cData[idx * 4 + 3] = 255;

        var aUp = aBlur[yUp * W + x];
        var aDn = aBlur[yDn * W + x];
        var topRim = a * clamp((aDn - aUp) * 1.25, 0, 1) * vWeight;

        mData[idx * 4] = Math.round(clamp(glowBlur[idx], 0, 1) * 255);
        mData[idx * 4 + 1] = Math.round(clamp(topRim, 0, 1) * 255);
        mData[idx * 4 + 2] = Math.round(clamp(warmBlur[idx], 0, 1) * 255);
        mData[idx * 4 + 3] = Math.round(clamp(a, 0, 1) * 255);
      }
    }
    ctx.putImageData(colImg, 0, 0);
    mctx.putImageData(maskImg, 0, 0);

    var colorTex = new THREE.CanvasTexture(colC);
    colorTex.minFilter = THREE.LinearFilter;
    colorTex.magFilter = THREE.LinearFilter;
    colorTex.wrapS = THREE.ClampToEdgeWrapping;
    colorTex.wrapT = THREE.ClampToEdgeWrapping;

    var maskTex = new THREE.CanvasTexture(maskC);
    maskTex.minFilter = THREE.LinearFilter;
    maskTex.magFilter = THREE.LinearFilter;
    maskTex.wrapS = THREE.ClampToEdgeWrapping;
    maskTex.wrapT = THREE.ClampToEdgeWrapping;

    return { colorTex: colorTex, maskTex: maskTex };
  }

  function createBokehLanternSpanPair(blurRadius, spanSeed) {
    var W = 1024;
    var H = 256;
    var colC = document.createElement("canvas");
    colC.width = W;
    colC.height = H;
    var ctx = colC.getContext("2d");
    ctx.clearRect(0, 0, W, H);

    var glowSrc = new Float32Array(W * H);
    var warmSrc = new Float32Array(W * H);

    // 两端深色木杆
    ctx.fillStyle = "#0c0d13";
    ctx.fillRect(10, 10, 10, H - 10);
    ctx.fillRect(W - 20, 10, 10, H - 10);

    // 垂弧悬绳
    ctx.strokeStyle = "#0a0b10";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    for (var cx = 0; cx <= 64; cx++) {
      var u = cx / 64;
      var px = 15 + u * (W - 30);
      var py = 18 + Math.sin(u * Math.PI) * 32;
      if (cx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 6 盏可分离高斯虚化的夏祭纸提灯（红灯笼与暖橙灯笼交错）
    var count = 6;
    for (var li = 1; li <= count; li++) {
      var lu = li / (count + 1);
      var lx = Math.round(15 + lu * (W - 30));
      var cordY = Math.round(18 + Math.sin(lu * Math.PI) * 32);
      var cy = cordY + 26;
      var rx = 14;
      var ry = 20;
      var isRed = (li + spanSeed) % 2 === 0;

      // 吊绳与上下黑木盖
      ctx.fillStyle = "#090a0f";
      ctx.fillRect(lx - 1.5, cordY, 3, 8);
      ctx.fillRect(lx - 7, cy - ry - 3, 14, 5);
      ctx.fillRect(lx - 7, cy + ry - 2, 14, 5);

      // 灯笼本体暗底
      ctx.fillStyle = isRed ? "#3a120a" : "#3c250e";
      ctx.beginPath();
      ctx.ellipse(lx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      // 写入平滑自发光亮度与色温比例
      for (var y = cy - ry; y <= cy + ry; y++) {
        if (y < 0 || y >= H) continue;
        var ny = (y - cy) / ry;
        for (var x = lx - rx; x <= lx + rx; x++) {
          if (x < 0 || x >= W) continue;
          var nx = (x - lx) / rx;
          var r2 = nx * nx + ny * ny;
          if (r2 <= 1.0) {
            var rib = 0.88 + 0.12 * Math.cos(ny * Math.PI * 5.0);
            var gVal = (1.0 - r2 * 0.35) * rib;
            glowSrc[y * W + x] = Math.max(glowSrc[y * W + x], gVal);
            warmSrc[y * W + x] = Math.max(warmSrc[y * W + x], gVal * (isRed ? 0.14 : 0.92));
          }
        }
      }
    }

    var colImg = ctx.getImageData(0, 0, W, H);
    var cData = colImg.data;
    var rPre = new Float32Array(W * H);
    var gPre = new Float32Array(W * H);
    var bPre = new Float32Array(W * H);
    var aSrc = new Float32Array(W * H);

    for (var i = 0; i < W * H; i++) {
      var a0 = cData[i * 4 + 3] / 255;
      aSrc[i] = a0;
      rPre[i] = (cData[i * 4] / 255) * a0;
      gPre[i] = (cData[i * 4 + 1] / 255) * a0;
      bPre[i] = (cData[i * 4 + 2] / 255) * a0;
    }

    var aBlur = gaussianBlurChannel(aSrc, W, H, blurRadius);
    var rBlur = gaussianBlurChannel(rPre, W, H, blurRadius);
    var gBlur = gaussianBlurChannel(gPre, W, H, blurRadius);
    var bBlur = gaussianBlurChannel(bPre, W, H, blurRadius);
    var glowBlur = gaussianBlurChannel(glowSrc, W, H, blurRadius);
    var warmBlur = gaussianBlurChannel(warmSrc, W, H, blurRadius);

    var maskC = document.createElement("canvas");
    maskC.width = W;
    maskC.height = H;
    var mctx = maskC.getContext("2d");
    var maskImg = mctx.createImageData(W, H);
    var mData = maskImg.data;

    var dy = Math.max(2, Math.round(blurRadius * 0.72));
    for (var y2 = 0; y2 < H; y2++) {
      var vWeight = clamp(1.0 - (y2 / H) * 1.15, 0, 1);
      var yUp = clamp(y2 - dy, 0, H - 1);
      var yDn = clamp(y2 + dy, 0, H - 1);
      for (var x2 = 0; x2 < W; x2++) {
        var idx = y2 * W + x2;
        var a = aBlur[idx];
        if (a > 0.002) {
          var invA = 1.0 / a;
          cData[idx * 4] = Math.round(clamp(rBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 1] = Math.round(clamp(gBlur[idx] * invA, 0, 1) * 255);
          cData[idx * 4 + 2] = Math.round(clamp(bBlur[idx] * invA, 0, 1) * 255);
        } else {
          cData[idx * 4] = 0;
          cData[idx * 4 + 1] = 0;
          cData[idx * 4 + 2] = 0;
        }
        cData[idx * 4 + 3] = 255;

        var aUp = aBlur[yUp * W + x2];
        var aDn = aBlur[yDn * W + x2];
        var topRim = a * clamp((aDn - aUp) * 1.25, 0, 1) * vWeight;

        mData[idx * 4] = Math.round(clamp(glowBlur[idx], 0, 1) * 255);
        mData[idx * 4 + 1] = Math.round(clamp(topRim, 0, 1) * 255);
        mData[idx * 4 + 2] = Math.round(clamp(warmBlur[idx], 0, 1) * 255);
        mData[idx * 4 + 3] = Math.round(clamp(a, 0, 1) * 255);
      }
    }
    ctx.putImageData(colImg, 0, 0);
    mctx.putImageData(maskImg, 0, 0);

    var colorTex = new THREE.CanvasTexture(colC);
    colorTex.minFilter = THREE.LinearFilter;
    colorTex.magFilter = THREE.LinearFilter;
    colorTex.wrapS = THREE.ClampToEdgeWrapping;
    colorTex.wrapT = THREE.ClampToEdgeWrapping;

    var maskTex = new THREE.CanvasTexture(maskC);
    maskTex.minFilter = THREE.LinearFilter;
    maskTex.magFilter = THREE.LinearFilter;
    maskTex.wrapS = THREE.ClampToEdgeWrapping;
    maskTex.wrapT = THREE.ClampToEdgeWrapping;

    return { colorTex: colorTex, maskTex: maskTex };
  }

  /* ------------------------------------------------------------------------
     程序化高精度 PBR 纹理生成（512px 町屋立面/凹凸、本瓦屋顶纹理、微湿石板、人像图集）
     ------------------------------------------------------------------------ */
  var sharedTextures = null;

  function getSharedTextures() {
    if (sharedTextures) return sharedTextures;
    var rand = createSeededRandom(8848);

    // 1. 滨河微湿石板步道（颜色 + 粗糙度贴图）
    var paveC = document.createElement("canvas");
    paveC.width = 256;
    paveC.height = 256;
    var pvctx = paveC.getContext("2d");

    var paveRoughC = document.createElement("canvas");
    paveRoughC.width = 256;
    paveRoughC.height = 256;
    var prctx = paveRoughC.getContext("2d");

    pvctx.fillStyle = "#0e121a";
    pvctx.fillRect(0, 0, 256, 256);
    prctx.fillStyle = "#d0d0d0";
    prctx.fillRect(0, 0, 256, 256);

    var pRows = 8;
    var pCols = 4;
    var pw = 256 / pCols;
    var ph = 256 / pRows;
    for (var pr = 0; pr < pRows; pr++) {
      var offset = (pr % 2) * (pw * 0.5);
      for (var pc = -1; pc <= pCols; pc++) {
        var lum = 16 + Math.floor(rand() * 14);
        pvctx.fillStyle = "rgb(" + lum + "," + (lum + 2) + "," + (lum + 6) + ")";
        pvctx.fillRect(pc * pw + offset + 1.5, pr * ph + 1.5, pw - 3, ph - 3);
        pvctx.strokeStyle = "rgba(4, 6, 10, 0.92)";
        pvctx.lineWidth = 1.6;
        pvctx.strokeRect(pc * pw + offset + 1, pr * ph + 1, pw - 2, ph - 2);

        var rVal = 110 + Math.floor(rand() * 100);
        prctx.fillStyle = "rgb(" + rVal + "," + rVal + "," + rVal + ")";
        prctx.fillRect(pc * pw + offset + 2, pr * ph + 2, pw - 4, ph - 4);
      }
    }
    var paveTex = new THREE.CanvasTexture(paveC);
    paveTex.wrapS = THREE.RepeatWrapping;
    paveTex.wrapT = THREE.RepeatWrapping;
    paveTex.repeat.set(36, 6);
    paveTex.encoding = THREE.sRGBEncoding;

    var paveRoughTex = new THREE.CanvasTexture(paveRoughC);
    paveRoughTex.wrapS = THREE.RepeatWrapping;
    paveRoughTex.wrapT = THREE.RepeatWrapping;
    paveRoughTex.repeat.set(36, 6);

    // 2. 砌石护岸纹理
    var stoneC = document.createElement("canvas");
    stoneC.width = 256;
    stoneC.height = 128;
    var sctx = stoneC.getContext("2d");
    sctx.fillStyle = "#11161f";
    sctx.fillRect(0, 0, 256, 128);
    var rows = 6;
    var rh = 128 / rows;
    for (var r = 0; r < rows; r++) {
      var x = (r % 2) * -18;
      while (x < 256) {
        var bw = 26 + rand() * 22;
        var lum2 = 22 + Math.floor(rand() * 14);
        sctx.fillStyle = "rgb(" + lum2 + "," + (lum2 + 2) + "," + (lum2 + 5) + ")";
        sctx.fillRect(x + 1.5, r * rh + 1.5, bw - 3, rh - 3);
        sctx.strokeStyle = "rgba(5, 7, 11, 0.85)";
        sctx.lineWidth = 1.5;
        sctx.strokeRect(x + 1, r * rh + 1, bw - 2, rh - 2);
        x += bw;
      }
    }
    var stoneTex = new THREE.CanvasTexture(stoneC);
    stoneTex.wrapS = THREE.RepeatWrapping;
    stoneTex.wrapT = THREE.RepeatWrapping;
    stoneTex.repeat.set(48, 1.4);
    stoneTex.encoding = THREE.sRGBEncoding;

    // 3. 512px 纯粹建筑墙面材质（无烘焙拉伸假窗！所有窗户改由真实 3D 窗框 + 室内光追视差着色器独立构建）
    function makeMachiyaFacadeTextures(seedNum, style) {
      var wrand = createSeededRandom(seedNum);
      var diffC = document.createElement("canvas");
      diffC.width = 512;
      diffC.height = 512;
      var dctx = diffC.getContext("2d");

      var bumpC = document.createElement("canvas");
      bumpC.width = 512;
      bumpC.height = 512;
      var bctx = bumpC.getContext("2d");

      bctx.fillStyle = "#787878";
      bctx.fillRect(0, 0, 512, 512);

      if (style === "kura") {
        // 江户白墙土藏（上层细腻漆喰灰泥 + 下层海鼠壁菱格）
        dctx.fillStyle = "#242934";
        dctx.fillRect(0, 0, 512, 275);
        dctx.fillStyle = "#12151e";
        dctx.fillRect(0, 275, 512, 237);
        for (var p0 = 0; p0 < 1200; p0++) {
          var v0 = 30 + Math.floor(wrand() * 14);
          dctx.fillStyle = "rgba(" + v0 + "," + (v0 + 2) + "," + (v0 + 6) + ",0.26)";
          dctx.fillRect(wrand() * 512, wrand() * 275, 4 + wrand() * 9, 3 + wrand() * 6);
        }
        dctx.strokeStyle = "#2b303c";
        dctx.lineWidth = 3;
        bctx.strokeStyle = "#c8c8c8";
        bctx.lineWidth = 3;
        for (var d = -256; d < 768; d += 44) {
          dctx.beginPath(); dctx.moveTo(d, 278); dctx.lineTo(d + 234, 512); dctx.stroke();
          dctx.beginPath(); dctx.moveTo(d + 234, 278); dctx.lineTo(d, 512); dctx.stroke();
          bctx.beginPath(); bctx.moveTo(d, 278); bctx.lineTo(d + 234, 512); bctx.stroke();
          bctx.beginPath(); bctx.moveTo(d + 234, 278); bctx.lineTo(d, 512); bctx.stroke();
        }
      } else if (style === "ryokan") {
        // 温润桧木旅馆（精细垂直木格栅墙面）
        dctx.fillStyle = "#1a1615";
        dctx.fillRect(0, 0, 512, 512);
        for (var xk = 0; xk < 512; xk += 10) {
          var kl = 21 + Math.floor(wrand() * 9);
          dctx.fillStyle = "rgb(" + (kl + 6) + "," + (kl + 2) + "," + kl + ")";
          dctx.fillRect(xk, 0, 7, 512);
          bctx.fillStyle = "#a4a4a4";
          bctx.fillRect(xk, 0, 7, 512);
        }
      } else if (style === "modern") {
        // 现代滨河低层清水混凝土/瓷砖立面（细腻接缝，不拉伸假窗）
        dctx.fillStyle = "#1b212d";
        dctx.fillRect(0, 0, 512, 512);
        for (var p2 = 0; p2 < 1400; p2++) {
          var v2 = 24 + Math.floor(wrand() * 10);
          dctx.fillStyle = "rgba(" + v2 + "," + (v2 + 3) + "," + (v2 + 7) + ",0.22)";
          dctx.fillRect(wrand() * 512, wrand() * 512, 6 + wrand() * 14, 3 + wrand() * 7);
        }
        dctx.strokeStyle = "rgba(10, 13, 20, 0.55)";
        dctx.lineWidth = 2;
        bctx.strokeStyle = "#4a4a4a";
        bctx.lineWidth = 2;
        for (var ym = 64; ym < 512; ym += 64) {
          dctx.beginPath(); dctx.moveTo(0, ym); dctx.lineTo(512, ym); dctx.stroke();
          bctx.beginPath(); bctx.moveTo(0, ym); bctx.lineTo(512, ym); bctx.stroke();
        }
        for (var xm = 128; xm < 512; xm += 128) {
          dctx.beginPath(); dctx.moveTo(xm, 0); dctx.lineTo(xm, 512); dctx.stroke();
          bctx.beginPath(); bctx.moveTo(xm, 0); bctx.lineTo(xm, 512); bctx.stroke();
        }
      } else {
        // 传统京町屋（上层细腻灰泥 + 下层杉木下见板）
        dctx.fillStyle = "#1c212c";
        dctx.fillRect(0, 0, 512, 240);
        dctx.fillStyle = "#141317";
        dctx.fillRect(0, 240, 512, 272);
        for (var p = 0; p < 1200; p++) {
          var pv = 22 + Math.floor(wrand() * 12);
          dctx.fillStyle = "rgba(" + pv + "," + (pv + 3) + "," + (pv + 8) + ",0.32)";
          dctx.fillRect(wrand() * 512, wrand() * 238, 3 + wrand() * 7, 2 + wrand() * 5);
        }
        for (var y = 244; y < 486; y += 14) {
          var wl = 16 + Math.floor(wrand() * 9);
          dctx.fillStyle = "rgb(" + (wl + 4) + "," + (wl + 2) + "," + wl + ")";
          dctx.fillRect(0, y, 512, 12);
          dctx.fillStyle = "#09080b";
          dctx.fillRect(0, y + 12, 512, 2);
          bctx.fillStyle = "#9a9a9a";
          bctx.fillRect(0, y, 512, 11);
        }
      }

      // 建筑石砌基座
      dctx.fillStyle = "#171b23";
      dctx.fillRect(0, 488, 512, 24);
      bctx.fillStyle = "#b0b0b0";
      bctx.fillRect(0, 488, 512, 24);

      // 传统木构外柱与水平梁线条
      if (style !== "modern") {
        var beamCols = [0, 250, 502];
        for (var ci = 0; ci < beamCols.length; ci++) {
          dctx.fillStyle = "#0d0b0e";
          dctx.fillRect(beamCols[ci], 0, 10, 488);
          bctx.fillStyle = "#c4c4c4";
          bctx.fillRect(beamCols[ci], 0, 10, 488);
        }
        var beamRows = [0, 234, 478];
        for (var ri = 0; ri < beamRows.length; ri++) {
          dctx.fillStyle = "#0c0a0d";
          dctx.fillRect(0, beamRows[ri], 512, 12);
          bctx.fillStyle = "#cacaca";
          bctx.fillRect(0, beamRows[ri], 512, 12);
        }
      }

      var diffTex = new THREE.CanvasTexture(diffC);
      diffTex.encoding = THREE.sRGBEncoding;
      var bumpTex = new THREE.CanvasTexture(bumpC);

      return { diff: diffTex, bump: bumpTex };
    }

    var facadeA = makeMachiyaFacadeTextures(3001, "machiya");
    var facadeB = makeMachiyaFacadeTextures(7009, "kura");
    var facadeC = makeMachiyaFacadeTextures(5113, "ryokan");
    var facadeD = makeMachiyaFacadeTextures(9203, "modern");

    // 4. 日式本瓦屋顶纹理
    var roofC = document.createElement("canvas");
    roofC.width = 256;
    roofC.height = 256;
    var rctx = roofC.getContext("2d");

    var roofBumpC = document.createElement("canvas");
    roofBumpC.width = 256;
    roofBumpC.height = 256;
    var rbctx = roofBumpC.getContext("2d");

    rctx.fillStyle = "#121620";
    rctx.fillRect(0, 0, 256, 256);
    rbctx.fillStyle = "#707070";
    rbctx.fillRect(0, 0, 256, 256);

    for (var rx = 0; rx < 256; rx += 16) {
      var rg = rctx.createLinearGradient(rx, 0, rx + 16, 0);
      rg.addColorStop(0, "#0a0d14");
      rg.addColorStop(0.45, "#1f2634");
      rg.addColorStop(0.65, "#171c28");
      rg.addColorStop(1, "#090c12");
      rctx.fillStyle = rg;
      rctx.fillRect(rx, 0, 16, 256);

      var rbg = rbctx.createLinearGradient(rx, 0, rx + 16, 0);
      rbg.addColorStop(0, "#242424");
      rbg.addColorStop(0.5, "#e0e0e0");
      rbg.addColorStop(1, "#202020");
      rbctx.fillStyle = rbg;
      rbctx.fillRect(rx, 0, 16, 256);
    }
    for (var ry = 0; ry < 256; ry += 20) {
      rctx.fillStyle = "rgba(5, 7, 12, 0.55)";
      rctx.fillRect(0, ry, 256, 3);
      rbctx.fillStyle = "rgba(20, 20, 20, 0.65)";
      rbctx.fillRect(0, ry, 256, 3);
    }
    var roofTex = new THREE.CanvasTexture(roofC);
    roofTex.wrapS = THREE.RepeatWrapping;
    roofTex.wrapT = THREE.RepeatWrapping;
    roofTex.repeat.set(3, 3);
    roofTex.encoding = THREE.sRGBEncoding;

    var roofBumpTex = new THREE.CanvasTexture(roofBumpC);
    roofBumpTex.wrapS = THREE.RepeatWrapping;
    roofBumpTex.wrapT = THREE.RepeatWrapping;
    roofBumpTex.repeat.set(3, 3);

    // 5. 柔和径向光晕贴图
    var glowC = document.createElement("canvas");
    glowC.width = 128;
    glowC.height = 128;
    var glctx = glowC.getContext("2d");
    var gg = glctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gg.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    gg.addColorStop(0.20, "rgba(255, 245, 226, 0.68)");
    gg.addColorStop(0.52, "rgba(255, 210, 160, 0.16)");
    gg.addColorStop(1, "rgba(255, 190, 140, 0.0)");
    glctx.fillStyle = gg;
    glctx.fillRect(0, 0, 128, 128);
    var glowTex = new THREE.CanvasTexture(glowC);

    // 6. 柔和烟雾团贴图（严格内收 + 径向渐隐遮罩，杜绝方框裁切边）
    var smokeC = document.createElement("canvas");
    smokeC.width = 128;
    smokeC.height = 128;
    var smctx = smokeC.getContext("2d");
    for (var s = 0; s < 16; s++) {
      var sx = 46 + rand() * 36;
      var sy = 46 + rand() * 36;
      var sr = 14 + rand() * 16;
      var sg = smctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
      sg.addColorStop(0, "rgba(220, 226, 240, 0.22)");
      sg.addColorStop(0.6, "rgba(180, 192, 214, 0.08)");
      sg.addColorStop(1, "rgba(150, 165, 190, 0.0)");
      smctx.fillStyle = sg;
      smctx.beginPath();
      smctx.arc(sx, sy, sr, 0, Math.PI * 2);
      smctx.fill();
    }
    smctx.globalCompositeOperation = "destination-in";
    var smMask = smctx.createRadialGradient(64, 64, 14, 64, 64, 62);
    smMask.addColorStop(0, "rgba(255, 255, 255, 1.0)");
    smMask.addColorStop(0.65, "rgba(255, 255, 255, 0.55)");
    smMask.addColorStop(1, "rgba(255, 255, 255, 0.0)");
    smctx.fillStyle = smMask;
    smctx.fillRect(0, 0, 128, 128);
    smctx.globalCompositeOperation = "source-over";
    var smokeTex = new THREE.CanvasTexture(smokeC);

    // 7. 按物距依次递进虚化的栏杆 + 行灯 + 提灯串 + 三档景深人群散景贴图
    var railBokeh = createBokehRailingTexture(3);
    var bollardBokeh = createBokehBollardPair(4);
    var lanternSpanA = createBokehLanternSpanPair(4, 0);
    var lanternSpanB = createBokehLanternSpanPair(4, 1);
    var crowdBokehP6 = [
      createP6BokehSilhouette(0, 14),
      createP6BokehSilhouette(1, 15),
      createP6BokehSilhouette(2, 16)
    ];
    var treelineT5 = createSoftTreelineTexture();

    sharedTextures = {
      pave: paveTex,
      paveRough: paveRoughTex,
      stone: stoneTex,
      facadeA: facadeA,
      facadeB: facadeB,
      facadeC: facadeC,
      facadeD: facadeD,
      roof: roofTex,
      roofBump: roofBumpTex,
      glow: glowTex,
      smoke: smokeTex,
      railBokeh: railBokeh,
      bollardBokeh: bollardBokeh,
      lanternSpanA: lanternSpanA,
      lanternSpanB: lanternSpanB,
      crowdBokehP6: crowdBokehP6,
      treelineT5: treelineT5
    };
    return sharedTextures;
  }

  /* ------------------------------------------------------------------------
     GLSL Shaders：物理大气散射夜空 + 体积感夜云 + 弯月 + 色温星场
     ------------------------------------------------------------------------ */
  var SKY_VERT = [
    "varying vec3 vWorldDir;",
    "void main() {",
    "  vec4 wp = modelMatrix * vec4(position, 1.0);",
    "  vWorldDir = normalize(position);",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");

  var SKY_FRAG = [
    "uniform float uTime;",
    "uniform float uNight;",
    "uniform vec3 uMoonDir;",
    "uniform vec3 uFwPos[4];",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec3 vWorldDir;",
    "",
    "float hash21(vec2 p) {",
    "  vec3 p3 = fract(vec3(p.xyx) * 0.1031);",
    "  p3 += dot(p3, p3.yzx + 33.33);",
    "  return fract((p3.x + p3.y) * p3.z);",
    "}",
    "",
    "// 无限光滑的解析三角波 FBM（零网格边界、彻底杜绝移动端天空一格一格的裂纹）",
    "float smoothFbm(vec2 p) {",
    "  float v = 0.0;",
    "  float a = 0.5;",
    "  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);",
    "  for (int i = 0; i < 3; i++) {",
    "    vec2 s = sin(p + vec2(0.0, 1.57));",
    "    float wave = 0.5 + 0.5 * (sin(p.x + cos(p.y * 1.15)) * cos(p.y - sin(p.x * 0.92)));",
    "    v += a * wave;",
    "    p = rot * p * 2.02 + vec2(1.7, 2.9) + s * 0.45;",
    "    a *= 0.5;",
    "  }",
    "  return v * 1.07;",
    "}",
    "",
    "void main() {",
    "  vec3 dir = normalize(vWorldDir);",
    "  float elev = clamp(dir.y, 0.0, 1.0);",
    "",
    "  vec3 nightZenith = vec3(0.005, 0.011, 0.032);",
    "  vec3 nightMid    = vec3(0.014, 0.026, 0.064);",
    "  vec3 nightHoriz  = vec3(0.048, 0.066, 0.125);",
    "",
    "  float h1 = pow(1.0 - elev, 3.0);",
    "  float h2 = pow(1.0 - elev, 1.25);",
    "  vec3 sky = mix(nightZenith, nightMid, h2);",
    "  sky = mix(sky, nightHoriz, h1);",
    "",
    "  float westGlow = pow(max(0.0, dot(normalize(vec3(dir.x, 0.0, dir.z)), normalize(vec3(-0.55, 0.0, -0.83)))), 3.0);",
    "  sky += vec3(0.042, 0.030, 0.038) * westGlow * pow(1.0 - elev, 4.2);",
    "",
    "  float townGlow = smoothstep(0.30, -0.02, dir.y) * (0.45 + 0.55 * smoothstep(0.4, -0.85, dir.z));",
    "  sky += vec3(0.078, 0.045, 0.028) * townGlow;",
    "",
    "  // 斜跨夏夜天顶的璀璨银河与柔和暗尘带（纯平滑解析波，无任何格子接缝）",
    "  vec3 mwNormal = normalize(vec3(-0.48, 0.64, 0.60));",
    "  vec3 mwTan = normalize(cross(vec3(0.0, 1.0, 0.0), mwNormal));",
    "  vec3 mwBit = cross(mwNormal, mwTan);",
    "  float mwPlane = dot(dir, mwNormal);",
    "  float mwBand = exp(-mwPlane * mwPlane * 12.0) * smoothstep(0.04, 0.36, elev);",
    "  if (mwBand > 0.005) {",
    "    vec2 mwUv = vec2(dot(dir, mwTan), dot(dir, mwBit)) * 3.8;",
    "    float mwNeb = smoothFbm(mwUv * 1.15 + vec2(1.4, 2.6));",
    "    float dustLane = smoothstep(0.38, 0.72, smoothFbm(mwUv * 2.1 + vec2(4.2, -1.8)));",
    "    float mwRift = 1.0 - dustLane * 0.52 * exp(-mwPlane * mwPlane * 36.0);",
    "    vec3 mwCol = mix(vec3(0.032, 0.048, 0.102), vec3(0.088, 0.108, 0.185), mwNeb);",
    "    sky += mwCol * mwBand * mwRift * 0.68;",
    "  }",
    "",
    "  // 细腻色温星场（银河带内星点更密）",
    "  if (elev > 0.04) {",
    "    vec2 starUv = vec2(atan(dir.x, -dir.z) * 1.9, asin(clamp(dir.y, -1.0, 1.0)) * 3.8);",
    "    vec2 cell = floor(starUv * 44.0);",
    "    vec2 local = fract(starUv * 44.0) - 0.5;",
    "    float rnd = hash21(cell);",
    "    float thresh = mix(0.968, 0.942, clamp(mwBand * 1.4, 0.0, 1.0));",
    "    if (rnd > thresh) {",
    "      vec2 jitter = (vec2(hash21(cell + 19.3), hash21(cell + 47.1)) - 0.5) * 0.62;",
    "      float d = length(local - jitter);",
    "      float size = mix(0.052, 0.122, fract(rnd * 97.0));",
    "      float star = smoothstep(size, 0.0, d);",
    "      float tw = 0.74 + 0.26 * sin(uTime * (1.2 + fract(rnd * 31.0) * 2.4) + rnd * 62.8);",
    "      vec3 starCol = mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.90, 0.78), fract(rnd * 13.7));",
    "      float ext = smoothstep(0.04, 0.26, elev);",
    "      sky += starCol * star * tw * ext * 1.05;",
    "    }",
    "  }",
    "",
    "  // 清透柔美的夏夜满月（柔和月海暗纹 + 临边昏暗 + 层层淡银月晕，不再出现生硬半黑半白切割）",
    "  vec3 moonDir = normalize(uMoonDir);",
    "  float mDot = dot(dir, moonDir);",
    "  float moonAng = acos(clamp(mDot, -1.0, 1.0));",
    "  sky += vec3(0.20, 0.28, 0.46) * exp(-moonAng * 8.5) * 0.55;",
    "  sky += vec3(0.55, 0.64, 0.82) * exp(-moonAng * 32.0) * 0.42;",
    "  float moonRadius = 0.023;",
    "  if (moonAng < moonRadius * 1.35) {",
    "    vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), moonDir));",
    "    vec3 mUp = cross(moonDir, mRight);",
    "    vec2 mp = vec2(dot(dir - moonDir, mRight), dot(dir - moonDir, mUp)) / moonRadius;",
    "    float r2 = dot(mp, mp);",
    "    if (r2 < 1.0) {",
    "      float edge = smoothstep(1.0, 0.82, r2);",
    "      float limb = mix(0.82, 1.0, sqrt(max(0.0, 1.0 - r2)));",
    "      float mare = smoothFbm(mp * 2.6 + vec2(1.8, -0.9));",
    "      vec3 moonSurface = mix(vec3(0.84, 0.86, 0.90), vec3(1.0, 0.98, 0.92), smoothstep(0.28, 0.74, mare));",
    "      sky = mix(sky, moonSurface * limb * 1.65, edge);",
    "    }",
    "  }",
    "",
    "  // 丝滑柔和的夏夜流云（纯平滑解析波，彻底消除硬边格子）",
    "  if (dir.y > 0.015) {",
    "    vec2 cloudUv = dir.xz / (dir.y + 0.24) * 1.15;",
    "    cloudUv.x += uTime * 0.018;",
    "    cloudUv.y -= uTime * 0.006;",
    "    float c1 = smoothFbm(cloudUv);",
    "    float c2 = smoothFbm(cloudUv * 1.85 + vec2(2.4, -1.7) + uTime * 0.009);",
    "    float cloud = smoothstep(0.50, 0.88, c1 * 0.68 + c2 * 0.32);",
    "    cloud *= smoothstep(0.015, 0.24, dir.y) * smoothstep(0.92, 0.26, dir.y);",
    "    vec3 cloudBase = vec3(0.020, 0.030, 0.058);",
    "    float moonRim = pow(max(0.0, mDot), 7.0);",
    "    vec3 cloudCol = cloudBase + vec3(0.24, 0.31, 0.48) * moonRim * (0.55 + 0.45 * c2);",
    "    for (int i = 0; i < 4; i++) {",
    "      if (uFwInt[i] > 0.01) {",
    "        vec3 fwDir = normalize(uFwPos[i]);",
    "        float fd = max(0.0, dot(dir, fwDir));",
    "        cloudCol += uFwCol[i] * pow(fd, 10.0) * uFwInt[i] * 0.72;",
    "      }",
    "    }",
    "    sky = mix(sky, cloudCol, cloud * 0.50);",
    "  }",
    "",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.01) {",
    "      vec3 fwDir = normalize(uFwPos[i]);",
    "      float fd = max(0.0, dot(dir, fwDir));",
    "      sky += uFwCol[i] * pow(fd, 18.0) * uFwInt[i] * 0.24;",
    "    }",
    "  }",
    "",
    "  // 屏幕空间微抖动消除移动端 8-bit 色彩断层",
    "  float dither = (hash21(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) / 255.0 * 1.5;",
    "  sky = max(sky + dither, vec3(0.0));",
    "",
    "  gl_FragColor = vec4(sky, 1.0);",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：电影级真实液态河面（真实 3D 涌浪顶点 + 5 层域扭曲微涟漪 + 波谷吸光 + 锐利碎波高光）
     ------------------------------------------------------------------------ */
  var WATER_VERT = [
    "uniform float uTime;",
    "uniform mat4 uReflMatrix;",
    "varying vec3 vWorldPos;",
    "varying float vWaveElev;",
    "varying vec4 vReflCoord;",
    "void main() {",
    "  vec4 wpFlat = modelMatrix * vec4(position, 1.0);",
    "  vReflCoord = uReflMatrix * wpFlat;",
    "  vec4 wp = wpFlat;",
    "  float w1 = sin(wp.x * 0.22 + wp.z * 0.14 + uTime * 1.15) * 0.045;",
    "  float w2 = sin(wp.x * -0.17 + wp.z * 0.31 - uTime * 0.92) * 0.032;",
    "  float w3 = cos(wp.x * 0.48 - wp.z * 0.41 + uTime * 1.58) * 0.015;",
    "  float elev = w1 + w2 + w3;",
    "  wp.y += elev;",
    "  vWorldPos = wp.xyz;",
    "  vWaveElev = elev;",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");

  var WATER_FRAG = [
    "uniform float uTime;",
    "uniform float uNight;",
    "uniform vec3 uMoonDir;",
    "uniform vec3 uFogColor;",
    "uniform float uFogDensity;",
    "uniform sampler2D uReflMap;",
    "uniform vec3 uFwPos[4];",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec3 vWorldPos;",
    "varying float vWaveElev;",
    "varying vec4 vReflCoord;",
    "",
    "// 多方向解析波浪与横向细密水纹（打造黑镜液态烟花光追倒影条纹）",
    "vec3 evalWaterWaves(vec2 p, float t, float detailAtten) {",
    "  float h = 0.0;",
    "  vec2 grad = vec2(0.0);",
    "  float ph1 = dot(p, vec2(0.24, 0.95)) + t * 1.15;",
    "  h += sin(ph1) * 0.12; grad += vec2(0.24, 0.95) * cos(ph1) * 0.12;",
    "  float ph2 = dot(p, vec2(-0.42, 0.85)) - t * 0.96;",
    "  h += sin(ph2) * 0.095; grad += vec2(-0.42, 0.85) * cos(ph2) * 0.095;",
    "  float ph3 = dot(p, vec2(0.18, 1.85)) + t * 1.48;",
    "  h += sin(ph3) * 0.068; grad += vec2(0.18, 1.85) * cos(ph3) * 0.068;",
    "  float ph4 = dot(p, vec2(-0.62, 2.15)) - t * 1.32;",
    "  h += sin(ph4) * 0.048; grad += vec2(-0.62, 2.15) * cos(ph4) * 0.048;",
    "  float ph5 = dot(p, vec2(0.95, 3.65)) + t * 1.95;",
    "  h += sin(ph5) * 0.028 * detailAtten; grad += vec2(0.95, 3.65) * cos(ph5) * 0.028 * detailAtten;",
    "  float ph6 = dot(p, vec2(-1.10, 4.90)) - t * 2.35;",
    "  h += sin(ph6) * 0.018 * detailAtten; grad += vec2(-1.10, 4.90) * cos(ph6) * 0.018 * detailAtten;",
    "  return vec3(grad.x, grad.y, h);",
    "}",
    "",
    "void main() {",
    "  vec2 wp = vWorldPos.xz;",
    "  float dist = length(cameraPosition - vWorldPos);",
    "  float detailAtten = smoothstep(135.0, 16.0, dist);",
    "  vec3 wave = evalWaterWaves(wp, uTime, detailAtten);",
    "  float hc = wave.z;",
    "  float normalAmp = mix(0.28, 0.13, smoothstep(12.0, 115.0, dist));",
    "  vec3 N = normalize(vec3(-wave.x * normalAmp * 0.55, 1.0, -wave.y * normalAmp));",
    "",
    "  vec3 V = normalize(cameraPosition - vWorldPos);",
    "  float ndv = max(dot(N, V), 0.0);",
    "  float fresnel = 0.16 + 0.84 * pow(1.0 - ndv, 3.2);",
    "",
    "  // 实拍黑镜夜水基底（压深水体暗部，让烟花彩色倒影和横向亮波纹形成极高对比度）",
    "  float troughShade = smoothstep(-0.28, 0.30, hc + vWaveElev * 1.4);",
    "  vec3 abyssCol = vec3(0.0018, 0.0042, 0.010);",
    "  vec3 crestCol = vec3(0.006, 0.012, 0.026);",
    "  vec3 waterBody = mix(abyssCol, crestCol, troughShade);",
    "",
    "  // 实时平面镜面光追反射采样（带各向异性横向细波扰动与纵向波纹光柱拉丝）",
    "  vec2 reflUv = vReflCoord.xy / max(vReflCoord.w, 0.0001);",
    "  float fineRip1 = sin(wp.y * 4.8 + wp.x * 0.38 + uTime * 2.25);",
    "  float fineRip2 = sin(wp.y * 9.2 - wp.x * 0.72 - uTime * 2.95) * detailAtten;",
    "  float fineRip3 = cos(wp.y * 15.8 + wp.x * 1.05 + uTime * 3.60) * detailAtten;",
    "  float ripY = wave.y * 0.042 + fineRip1 * 0.0095 + fineRip2 * 0.0060 + fineRip3 * 0.0035;",
    "  float ripX = wave.x * 0.018 + fineRip1 * 0.0045;",
    "  vec2 uv0 = clamp(reflUv + vec2(ripX, ripY), vec2(0.003), vec2(0.997));",
    "  vec2 uv1 = clamp(reflUv + vec2(ripX * 0.75, ripY + 0.015), vec2(0.003), vec2(0.997));",
    "  vec2 uv2 = clamp(reflUv + vec2(ripX * 1.15, ripY - 0.013), vec2(0.003), vec2(0.997));",
    "  vec3 r0 = texture2D(uReflMap, uv0).rgb;",
    "  vec3 r1 = texture2D(uReflMap, uv1).rgb;",
    "  vec3 r2 = texture2D(uReflMap, uv2).rgb;",
    "  vec3 planarRefl = r0 * 0.56 + (r1 + r2) * 0.22;",
    "",
    "  // 横向波峰亮带与波谷黑缝（还原长冈/湖面实拍的条状碎光倒影）",
    "  float waveBand = smoothstep(-0.24, 0.42, N.z * 2.2 + fineRip1 * 0.34 + fineRip2 * 0.24 + hc * 0.50);",
    "  float reflLuma = dot(planarRefl, vec3(0.299, 0.587, 0.114));",
    "  float vividGain = 1.05 + smoothstep(0.06, 0.48, reflLuma) * 1.25;",
    "  vec3 mirrorCol = planarRefl * vividGain * mix(0.24, 1.42, waveBand);",
    "",
    "  vec3 col = mix(waterBody, mirrorCol, fresnel * 0.94);",
    "",
    "  // 柔和月光碎波点缀",
    "  vec3 moonDir = normalize(uMoonDir);",
    "  vec3 H = normalize(moonDir + V);",
    "  float ndh = max(dot(N, H), 0.0);",
    "  float moonSparkle = pow(ndh, 130.0) * 0.85 * (0.45 + 0.55 * detailAtten);",
    "  float moonGlint   = pow(ndh, 36.0) * 0.24;",
    "  col += vec3(0.82, 0.88, 1.0) * (moonSparkle + moonGlint);",
    "",
    "  // 叠加轻微解析烟花高光波峰，增强爆闪瞬间的液态光泽感",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.01) {",
    "      vec3 toFw = uFwPos[i] - vWorldPos;",
    "      float fwDist = length(toFw);",
    "      vec3 fwDir = toFw / max(fwDist, 0.001);",
    "      vec3 fwH = normalize(fwDir + V);",
    "      float fwNdh = max(dot(N, fwH), 0.0);",
    "      float fwSparkle = pow(fwNdh, 85.0) * 0.95 * waveBand;",
    "      float atten = 1.0 / (1.0 + fwDist * fwDist * 0.00042);",
    "      col += uFwCol[i] * fwSparkle * uFwInt[i] * atten;",
    "    }",
    "  }",
    "",
    "  float nearDist = length(vWorldPos.xz - vec2(0.0, -26.0));",
    "  float nearShadow = smoothstep(29.6, 33.0, nearDist);",
    "  col *= mix(1.0, 0.52, nearShadow * smoothstep(34.5, 30.2, nearDist));",
    "",
    "  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);",
    "  col = mix(col, uFogColor * 0.65, clamp(fogFactor * 0.85, 0.0, 0.85));",
    "",
    "  gl_FragColor = vec4(col, 1.0);",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：电影浅景深高斯虚化前景人群（正确线性色彩空间暗部剪影 + 顶部逆光烟花发丝光）
     ------------------------------------------------------------------------ */
  var BOKEH_RAIL_VERT = [
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = vec2(uv.x * 34.0, uv.y);",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
    "}"
  ].join("\n");

  var BOKEH_STATIC_VERT = [
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
    "}"
  ].join("\n");

  var BOKEH_LANTERN_VERT = [
    "uniform float uTime;",
    "uniform float uPhase;",
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  vec3 pos = position;",
    "  float sway = smoothstep(0.95, 0.45, uv.y) * smoothstep(0.04, 0.14, uv.x) * smoothstep(0.96, 0.86, uv.x);",
    "  pos.x += sin(uTime * 1.4 + uv.x * 16.0 + uPhase) * 0.035 * sway;",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);",
    "}"
  ].join("\n");

  var BOKEH_CROWD_VERT = [
    "uniform float uTime;",
    "uniform float uPhase;",
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  vec3 pos = position;",
    "  float hMask = clamp(uv.y, 0.0, 1.0);",
    "  pos.x += sin(uTime * 0.82 + uPhase) * 0.016 * hMask * hMask;",
    "  pos.y += sin(uTime * 1.28 + uPhase * 1.7) * 0.008 * hMask;",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);",
    "}"
  ].join("\n");

  var BOKEH_CROWD_FRAG = [
    "uniform sampler2D uColorTex;",
    "uniform sampler2D uMaskTex;",
    "uniform float uNight;",
    "uniform float uDepthShade;",
    "uniform float uGlowBoost;",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec2 vUv;",
    "",
    "void main() {",
    "  vec4 mask = texture2D(uMaskTex, vUv);",
    "  float alpha = mask.a;",
    "  if (alpha < 0.01) discard;",
    "",
    "  float rimMask = mask.g; // 头顶发丝与双肩上缘的平滑逆光轮廓遮罩",
    "  float glowMask = mask.r; // 灯笼/行灯内部自发光散景遮罩",
    "",
    "  // 线性色彩空间电影暗夜逆光剪影，保留柔和体积层次而不发灰",
    "  vec3 srgbCol = texture2D(uColorTex, vUv).rgb;",
    "  vec3 baseLin = pow(max(srgbCol, vec3(0.0)), vec3(2.2));",
    "  vec3 col = baseLin * mix(1.05, 0.50, uNight) * uDepthShade;",
    "",
    "  if (uGlowBoost > 0.001 && glowMask > 0.001) {",
    "    float warmRatio = clamp(mask.b / max(glowMask, 0.001), 0.0, 1.0);",
    "    vec3 glowCol = mix(vec3(1.0, 0.24, 0.06), vec3(1.0, 0.66, 0.22), warmRatio);",
    "    col += glowCol * glowMask * uGlowBoost * mix(0.62, 1.0, uNight);",
    "  }",
    "",
    "  // 滨河夏祭提灯与地灯打在背影下缘的微弱暖色环境反光",
    "  vec3 warmBounce = vec3(0.018, 0.009, 0.004) * (1.0 - vUv.y * 0.78);",
    "  col += warmBounce * mix(0.65, 1.0, uNight);",
    "",
    "  // 克制的夜空天光发丝轮廓",
    "  vec3 skyRim = mix(vec3(0.048, 0.038, 0.068), vec3(0.016, 0.025, 0.052), uNight);",
    "  col += skyRim * rimMask;",
    "",
    "  // 实时烟花爆发：轻柔点亮发丝与肩线轮廓光",
    "  vec3 fwRim = vec3(0.0);",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.01) {",
    "      fwRim += uFwCol[i] * uFwInt[i];",
    "    }",
    "  }",
    "  col += fwRim * rimMask * 0.48;",
    "  col += fwRim * 0.020 * (0.30 + 0.70 * vUv.y);",
    "",
    "  gl_FragColor = vec4(col, alpha);",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：前景人物 3D 光追感柔和照明（真实 3D 方向烟花衰减 + 次表面发丝/肩线散射 + 河面/提灯间接 GI 反光）
     ------------------------------------------------------------------------ */
  var BOKEH_PERSON_VERT = [
    "uniform float uTime;",
    "uniform float uPhase;",
    "uniform float uBreeze;",
    "varying vec2 vUv;",
    "varying vec3 vWorldPos;",
    "varying vec3 vRightDir;",
    "void main() {",
    "  vUv = uv;",
    "  vec3 pos = position;",
    "  float hMask = smoothstep(0.18, 0.95, uv.y);",
    "  pos.x += sin(uTime * 2.1 + uPhase + uv.y * 3.4) * uBreeze * hMask;",
    "  vec4 wp = modelMatrix * vec4(pos, 1.0);",
    "  vWorldPos = wp.xyz;",
    "  vRightDir = normalize((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");

  var BOKEH_PERSON_FRAG = [
    "uniform sampler2D uColorTex;",
    "uniform sampler2D uMaskTex;",
    "uniform float uNight;",
    "uniform float uDepthShade;",
    "uniform vec3 uMoonDir;",
    "uniform vec3 uFwPos[4];",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec2 vUv;",
    "varying vec3 vWorldPos;",
    "varying vec3 vRightDir;",
    "",
    "void main() {",
    "  vec4 mask = texture2D(uMaskTex, vUv);",
    "  float alpha = mask.a;",
    "  float softAlpha = smoothstep(0.03, 0.96, alpha);",
    "  if (softAlpha < 0.008) discard;",
    "",
    "  float nx = mask.r * 2.0 - 1.0;",
    "  float ny = mask.g * 2.0 - 1.0;",
    "  float interiorSoft = smoothstep(0.24, 0.84, alpha);",
    "  float rimEdge = mask.b * interiorSoft;",
    "",
    "  vec3 V = normalize(cameraPosition - vWorldPos);",
    "  vec3 upDir = vec3(0.0, 1.0, 0.0);",
    "  float nz = sqrt(max(0.22, 1.0 - clamp(nx * nx + ny * ny, 0.0, 0.78)));",
    "  vec3 N = normalize(vRightDir * nx * 0.78 + upDir * ny * 0.78 + V * nz);",
    "  vec3 edgeDir = normalize(vRightDir * nx + upDir * ny + vec3(0.0, 0.22, 0.0));",
    "",
    "  vec3 srgbCol = texture2D(uColorTex, vUv).rgb;",
    "  vec3 baseLin = pow(max(srgbCol, vec3(0.0)), vec3(2.2));",
    "  vec3 col = baseLin * mix(0.95, 0.44, uNight) * uDepthShade;",
    "",
    "  // 滨河地灯与提灯的柔和间接暖色 GI 反光",
    "  float groundFacing = clamp(0.5 - 0.5 * N.y, 0.0, 1.0);",
    "  vec3 lanternGI = vec3(0.022, 0.013, 0.006) * groundFacing * (1.0 - vUv.y * 0.58);",
    "  col += lanternGI * mix(0.65, 1.0, uNight) * uDepthShade;",
    "",
    "  // 柔和包裹式天光与月光，彻底消除生硬描边感",
    "  float skyFacing = clamp(0.5 + 0.5 * N.y, 0.0, 1.0);",
    "  vec3 moonDir = normalize(uMoonDir);",
    "  float moonWrap = clamp((dot(N, moonDir) + 0.72) / 1.72, 0.0, 1.0);",
    "  float moonRim = rimEdge * pow(clamp(dot(edgeDir, moonDir) * 0.50 + 0.50, 0.0, 1.0), 1.4);",
    "  col += vec3(0.011, 0.017, 0.032) * skyFacing * uDepthShade;",
    "  col += vec3(0.036, 0.050, 0.082) * (moonWrap * 0.34 + moonRim * 0.28) * mix(0.65, 1.0, uNight) * uDepthShade;",
    "",
    "  // 实时烟花宽柔包裹照明 + 内部漫散射 + 河面二次反弹 GI（绝不勾勒生硬外轮廓）",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.01) {",
    "      vec3 toFw = uFwPos[i] - vWorldPos;",
    "      float fwDist = length(toFw);",
    "      vec3 L = toFw / max(fwDist, 0.001);",
    "      float atten = 1.0 / (1.0 + fwDist * fwDist * 0.00018);",
    "      float wrapDiff = pow(clamp((dot(N, L) + 0.82) / 1.82, 0.0, 1.0), 1.25);",
    "      float dirAlign = clamp(dot(edgeDir, L) * 0.55 + 0.45, 0.0, 1.0);",
    "      float sssRim = rimEdge * dirAlign * (0.55 + 0.45 * clamp(L.y + 0.35, 0.0, 1.0));",
    "      vec3 bounceDir = normalize(vec3(L.x, -0.42, L.z));",
    "      float riverGI = clamp((dot(N, bounceDir) + 0.58) / 1.58, 0.0, 1.0) * (1.0 - vUv.y * 0.40);",
    "      vec3 fwLight = uFwCol[i] * uFwInt[i] * atten * uDepthShade;",
    "      col += fwLight * (baseLin * wrapDiff * 0.96 + wrapDiff * 0.036 + sssRim * 0.18 + riverGI * 0.028);",
    "    }",
    "  }",
    "",
    "  gl_FragColor = vec4(col, pow(softAlpha, 0.92));",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：真实 3D 建筑窗户（室内光追纵深视差 + 物理菲涅尔玻璃反光 + 柔和自然居家色温 + 精致窗格）
     ------------------------------------------------------------------------ */
  var WINDOW_VERT = [
    "attribute vec3 aRight;",
    "attribute vec3 aUp;",
    "attribute vec3 aTint;",
    "attribute vec2 aStyleSeed;",
    "attribute float aLit;",
    "varying vec2 vUv;",
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNormal;",
    "varying vec3 vRight;",
    "varying vec3 vUp;",
    "varying vec3 vTint;",
    "varying vec2 vStyleSeed;",
    "varying float vLit;",
    "void main() {",
    "  vUv = uv;",
    "  vec4 wp = modelMatrix * vec4(position, 1.0);",
    "  vWorldPos = wp.xyz;",
    "  vWorldNormal = normalize(normal);",
    "  vRight = aRight;",
    "  vUp = aUp;",
    "  vTint = aTint;",
    "  vStyleSeed = aStyleSeed;",
    "  vLit = aLit;",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");

  var WINDOW_FRAG = [
    "uniform float uNight;",
    "uniform vec3 uMoonDir;",
    "uniform vec3 uFogColor;",
    "uniform float uFogDensity;",
    "uniform vec3 uFwPos[4];",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec2 vUv;",
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNormal;",
    "varying vec3 vRight;",
    "varying vec3 vUp;",
    "varying vec3 vTint;",
    "varying vec2 vStyleSeed;",
    "varying float vLit;",
    "",
    "void main() {",
    "  float uLit = vLit;",
    "  vec3 uTint = vTint;",
    "  float uStyle = vStyleSeed.x;",
    "  float uSeed = vStyleSeed.y;",
    "  vec3 N = normalize(vWorldNormal);",
    "  vec3 V = normalize(cameraPosition - vWorldPos);",
    "  if (dot(N, V) < 0.0) N = -N;",
    "  vec3 R = normalize(vRight);",
    "  vec3 U = normalize(vUp);",
    "",
    "  // 室内虚拟房间视线视差（模拟透过玻璃看到的真实室内顶灯衰减与墙面间接漫反射）",
    "  float vx = dot(-V, R);",
    "  float vy = dot(-V, U);",
    "  float vz = max(0.28, dot(V, N));",
    "  vec2 roomUv = vUv + vec2(vx, vy) / vz * 0.22;",
    "",
    "  vec2 lampPos = vec2(0.50 + sin(uSeed * 12.7) * 0.14, 0.86);",
    "  float lampDist = length((roomUv - lampPos) * vec2(1.0, 1.32));",
    "  float ceilingGlow = exp(-lampDist * lampDist * 2.8);",
    "  float backWallBounce = smoothstep(0.0, 0.88, roomUv.y) * 0.45 + 0.30;",
    "  float recessAO = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x)",
    "                 * smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);",
    "",
    "  float interiorShade = 0.0;",
    "  if (uStyle >= 2.5) {",
    "    // 现代公寓：薄纱窗帘褶皱 + 柔和吸顶灯室内纵深渐变",
    "    float curtain = 0.86 + 0.14 * sin(vUv.x * 20.0 + uSeed * 6.28);",
    "    float sideDrape = smoothstep(0.28, 0.05, min(vUv.x, 1.0 - vUv.x));",
    "    interiorShade = (0.36 + ceilingGlow * 0.62 + backWallBounce * 0.26) * mix(1.0, curtain * 0.82, sideDrape);",
    "  } else {",
    "    // 日式町屋/旅馆/土藏：温润和纸障子漫透射，光线柔润均匀不刺眼",
    "    interiorShade = 0.46 + ceilingGlow * 0.44 + backWallBounce * 0.24;",
    "  }",
    "",
    "  vec3 interiorLit = uTint * interiorShade * (0.46 + 0.54 * recessAO) * mix(0.56, 0.82, uNight);",
    "  vec3 interiorDark = vec3(0.011, 0.015, 0.025) * (0.55 + 0.45 * recessAO);",
    "  vec3 roomCol = mix(interiorDark, interiorLit, uLit);",
    "",
    "  // 物理菲涅尔玻璃反光（关灯或微暗时自然映出夜空、微弱月光与实时烟花色光）",
    "  float ndv = max(dot(N, V), 0.0);",
    "  float fresnel = 0.04 + 0.56 * pow(1.0 - ndv, 3.6);",
    "  vec3 reflDir = reflect(-V, N);",
    "  vec3 glassRefl = mix(vec3(0.036, 0.052, 0.090), vec3(0.010, 0.018, 0.044), clamp(reflDir.y, 0.0, 1.0));",
    "  vec3 moonH = normalize(normalize(uMoonDir) + V);",
    "  glassRefl += vec3(0.28, 0.34, 0.48) * pow(max(dot(N, moonH), 0.0), 42.0);",
    "",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.01) {",
    "      vec3 toFw = uFwPos[i] - vWorldPos;",
    "      float fwD = length(toFw);",
    "      vec3 fwDir = toFw / max(fwD, 0.001);",
    "      vec3 fwH = normalize(fwDir + V);",
    "      float fwSpec = pow(max(dot(N, fwH), 0.0), 26.0) * 0.85 + max(dot(N, fwDir), 0.0) * 0.14;",
    "      float atten = 1.0 / (1.0 + fwD * fwD * 0.00025);",
    "      glassRefl += uFwCol[i] * fwSpec * uFwInt[i] * atten;",
    "    }",
    "  }",
    "",
    "  float reflStrength = uStyle >= 2.5 ? 1.0 : (uStyle > 0.5 && uStyle < 1.5 ? 0.85 : 0.44);",
    "  vec3 col = mix(roomCol, glassRefl, fresnel * reflStrength * mix(0.92, 0.25, uLit));",
    "",
    "  // 干净利落的建筑窗格/窗棂（按真实窗户尺寸等比渲染，永不拉伸变形）",
    "  float mullion = 0.0;",
    "  float border = 1.0 - smoothstep(0.035, 0.055, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));",
    "  mullion = max(mullion, border);",
    "  if (uStyle >= 2.5) {",
    "    // 现代推拉窗：中间细竖梃 + 上方亮窗横梃",
    "    float midV = 1.0 - smoothstep(0.018, 0.032, abs(vUv.x - 0.5));",
    "    float topH = 1.0 - smoothstep(0.016, 0.030, abs(vUv.y - 0.78));",
    "    mullion = max(mullion, max(midV, topH * 0.85));",
    "  } else if (uStyle >= 1.5) {",
    "    // 旅馆障子格窗：细腻三列三行格子",
    "    float gx = 1.0 - smoothstep(0.022, 0.038, abs(fract(vUv.x * 3.0 + 0.5) - 0.5));",
    "    float gy = 1.0 - smoothstep(0.024, 0.042, abs(fract(vUv.y * 3.0 + 0.5) - 0.5));",
    "    mullion = max(mullion, max(gx, gy) * 0.88);",
    "  } else if (uStyle >= 0.5) {",
    "    // 土藏竖格木窗",
    "    float gx2 = 1.0 - smoothstep(0.032, 0.055, abs(fract(vUv.x * 3.0 + 0.5) - 0.5));",
    "    mullion = max(mullion, gx2 * 0.92);",
    "  } else {",
    "    // 传统町屋双开格子窗",
    "    float midV2 = 1.0 - smoothstep(0.024, 0.042, abs(vUv.x - 0.5));",
    "    float midH2 = 1.0 - smoothstep(0.024, 0.042, abs(vUv.y - 0.5));",
    "    mullion = max(mullion, max(midV2, midH2) * 0.90);",
    "  }",
    "",
    "  vec3 frameCol = vec3(0.016, 0.015, 0.020) + uTint * uLit * 0.035;",
    "  col = mix(col, frameCol, clamp(mullion, 0.0, 1.0));",
    "",
    "  float dist = length(cameraPosition - vWorldPos);",
    "  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);",
    "  col = mix(col, uFogColor, clamp(fogFactor * 0.85, 0.0, 0.85));",
    "",
    "  gl_FragColor = vec4(col, 1.0);",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：合批城镇柔光公告牌（将 500+ 窗光溢色/路灯/航空警示灯合并为 1 次绘制）
     ------------------------------------------------------------------------ */
  var BILLBOARD_GLOW_VERT = [
    "attribute vec2 aOffset;",
    "attribute vec3 aColor;",
    "attribute float aAlpha;",
    "varying vec2 vUv;",
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "void main() {",
    "  vUv = uv;",
    "  vColor = aColor;",
    "  vAlpha = aAlpha;",
    "  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);",
    "  mvPos.xy += aOffset;",
    "  gl_Position = projectionMatrix * mvPos;",
    "}"
  ].join("\n");

  var BILLBOARD_GLOW_FRAG = [
    "uniform sampler2D uMap;",
    "varying vec2 vUv;",
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "void main() {",
    "  if (vAlpha <= 0.002) discard;",
    "  vec4 tex = texture2D(uMap, vUv);",
    "  gl_FragColor = vec4(tex.rgb * vColor, tex.a * vAlpha);",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：HDR 写实烟花火花点粒子
     ------------------------------------------------------------------------ */
  var SPARK_VERT = [
    "attribute float aSize;",
    "attribute vec3 aColor;",
    "attribute float aAlpha;",
    "attribute vec3 aMotion;",
    "uniform float uScale;",
    "uniform vec2 uViewport;",
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "varying vec2 vVelDir;",
    "varying float vHalfLen;",
    "void main() {",
    "  vColor = aColor;",
    "  vAlpha = aAlpha;",
    "  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);",
    "  vec4 clipPos = projectionMatrix * mvPos;",
    "  // 180° 电影快门速度拖影：按单帧真实 3D 位移在屏幕空间自然拉丝，60fps 也能丝滑如高刷",
    "  vec4 prevClip = projectionMatrix * (modelViewMatrix * vec4(position - aMotion * 0.78, 1.0));",
    "  gl_Position = clipPos;",
    "  float baseSize = clamp(aSize * uScale / max(-mvPos.z, 1.0), 1.15, 24.0);",
    "  vec2 ndcNow = clipPos.xy / max(abs(clipPos.w), 0.0001);",
    "  vec2 ndcPrev = prevClip.xy / max(abs(prevClip.w), 0.0001);",
    "  vec2 pxDelta = (ndcNow - ndcPrev) * 0.5 * uViewport;",
    "  pxDelta.y = -pxDelta.y;",
    "  float streakPx = min(length(pxDelta), 26.0);",
    "  float totalSize = clamp(baseSize + streakPx, 1.15, 34.0);",
    "  gl_PointSize = totalSize;",
    "  vVelDir = streakPx > 0.30 ? (pxDelta / streakPx) : vec2(0.0, 1.0);",
    "  vHalfLen = clamp(streakPx / max(totalSize, 1.0), 0.0, 0.80);",
    "}"
  ].join("\n");

  var SPARK_FRAG = [
    "varying vec3 vColor;",
    "varying float vAlpha;",
    "varying vec2 vVelDir;",
    "varying float vHalfLen;",
    "void main() {",
    "  if (vAlpha <= 0.003) discard;",
    "  vec2 uv = (gl_PointCoord - 0.5) * 2.0;",
    "  float radius = max(1.0 - vHalfLen, 0.20);",
    "  float proj = clamp(dot(uv, vVelDir), -vHalfLen, vHalfLen);",
    "  float d = length(uv - vVelDir * proj) / radius;",
    "  if (d > 1.0) discard;",
    "  float energyKeep = 1.0 / (1.0 + vHalfLen * 0.42);",
    "  float core = exp(-d * d * 15.5);",
    "  float halo = pow(1.0 - d, 2.75) * 0.56;",
    "  // 线性 HDR 高动态辉光：炽白焰心突破 >1.0 驱动自然光学辉光，高速运动自然拉出连贯光丝",
    "  vec3 col = vColor * (halo + core * 1.95) + vec3(1.0, 0.98, 0.94) * core * 1.22;",
    "  gl_FragColor = vec4(col * vAlpha * energyKeep, vAlpha * clamp(core + halo, 0.0, 1.0));",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：电影级 16-bit 线性 HDR 光学辉光 + ACES Filmic 层次色调映射管线
     ------------------------------------------------------------------------ */
  var HDR_QUAD_VERT = [
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  gl_Position = vec4(position.xy, 0.0, 1.0);",
    "}"
  ].join("\n");

  var HDR_BRIGHT_FRAG = [
    "uniform sampler2D uSceneTex;",
    "uniform vec2 uTexel;",
    "uniform float uThreshold;",
    "uniform float uKnee;",
    "varying vec2 vUv;",
    "void main() {",
    "  // 4-tap 抗锯齿预滤波降采样，消除 1px 烟花火星在下采样时产生的孤立脉冲与闪烁点阵",
    "  vec2 d = uTexel * 1.25;",
    "  vec3 c = (",
    "    min(texture2D(uSceneTex, clamp(vUv + vec2(-d.x, -d.y), vec2(0.001), vec2(0.999))).rgb, vec3(10.0)) +",
    "    min(texture2D(uSceneTex, clamp(vUv + vec2( d.x, -d.y), vec2(0.001), vec2(0.999))).rgb, vec3(10.0)) +",
    "    min(texture2D(uSceneTex, clamp(vUv + vec2(-d.x,  d.y), vec2(0.001), vec2(0.999))).rgb, vec3(10.0)) +",
    "    min(texture2D(uSceneTex, clamp(vUv + vec2( d.x,  d.y), vec2(0.001), vec2(0.999))).rgb, vec3(10.0))",
    "  ) * 0.25;",
    "  float br = max(c.r, max(c.g, c.b));",
    "  float soft = br - uThreshold + uKnee;",
    "  soft = clamp(soft, 0.0, 2.0 * uKnee);",
    "  soft = soft * soft / max(4.0 * uKnee, 0.0001);",
    "  float contrib = max(soft, br - uThreshold) / max(br, 0.0001);",
    "  gl_FragColor = vec4(c * clamp(contrib, 0.0, 1.0), 1.0);",
    "}"
  ].join("\n");

  var HDR_BLUR_FRAG = [
    "uniform sampler2D uTex;",
    "uniform vec2 uDir;",
    "varying vec2 vUv;",
    "void main() {",
    "  // 零跳格 1:1 逐像素密集 9-tap 高斯卷积（0, ±1, ±2, ±3, ±4），彻底根除烟花周围点阵重影",
    "  vec3 sum = texture2D(uTex, vUv).rgb * 0.202;",
    "  sum += texture2D(uTex, clamp(vUv + uDir * 1.0, vec2(0.001), vec2(0.999))).rgb * 0.179;",
    "  sum += texture2D(uTex, clamp(vUv - uDir * 1.0, vec2(0.001), vec2(0.999))).rgb * 0.179;",
    "  sum += texture2D(uTex, clamp(vUv + uDir * 2.0, vec2(0.001), vec2(0.999))).rgb * 0.124;",
    "  sum += texture2D(uTex, clamp(vUv - uDir * 2.0, vec2(0.001), vec2(0.999))).rgb * 0.124;",
    "  sum += texture2D(uTex, clamp(vUv + uDir * 3.0, vec2(0.001), vec2(0.999))).rgb * 0.067;",
    "  sum += texture2D(uTex, clamp(vUv - uDir * 3.0, vec2(0.001), vec2(0.999))).rgb * 0.067;",
    "  sum += texture2D(uTex, clamp(vUv + uDir * 4.0, vec2(0.001), vec2(0.999))).rgb * 0.029;",
    "  sum += texture2D(uTex, clamp(vUv - uDir * 4.0, vec2(0.001), vec2(0.999))).rgb * 0.029;",
    "  gl_FragColor = vec4(sum, 1.0);",
    "}"
  ].join("\n");

  var HDR_COMPOSITE_FRAG = [
    "uniform sampler2D uSceneTex;",
    "uniform sampler2D uBloomTex;",
    "uniform vec2 uInvRes;",
    "uniform float uExposure;",
    "uniform float uBloomStrength;",
    "uniform float uTime;",
    "varying vec2 vUv;",
    "",
    "vec3 acesFilmicHDR(vec3 x) {",
    "  const float a = 2.51;",
    "  const float b = 0.03;",
    "  const float c = 2.43;",
    "  const float d = 0.59;",
    "  const float e = 0.14;",
    "  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);",
    "}",
    "",
    "float hash12(vec2 p) {",
    "  vec3 p3 = fract(vec3(p.xyx) * 0.1031);",
    "  p3 += dot(p3, p3.yzx + 33.33);",
    "  return fract((p3.x + p3.y) * p3.z);",
    "}",
    "",
    "float hdrLuma(vec3 c) {",
    "  vec3 t = c / (vec3(1.0) + c);",
    "  return dot(t, vec3(0.299, 0.587, 0.114));",
    "}",
    "",
    "void main() {",
    "  // 轻量 5-tap 边缘感知抗锯齿（配合 WebGL2 4x MSAA 消除阳台、堤岸与建筑高光锯齿）",
    "  vec3 rgbM = max(texture2D(uSceneTex, vUv).rgb, vec3(0.0));",
    "  vec3 rgbNW = max(texture2D(uSceneTex, vUv + vec2(-1.0, -1.0) * uInvRes).rgb, vec3(0.0));",
    "  vec3 rgbNE = max(texture2D(uSceneTex, vUv + vec2( 1.0, -1.0) * uInvRes).rgb, vec3(0.0));",
    "  vec3 rgbSW = max(texture2D(uSceneTex, vUv + vec2(-1.0,  1.0) * uInvRes).rgb, vec3(0.0));",
    "  vec3 rgbSE = max(texture2D(uSceneTex, vUv + vec2( 1.0,  1.0) * uInvRes).rgb, vec3(0.0));",
    "  float lM = hdrLuma(rgbM);",
    "  float lNW = hdrLuma(rgbNW);",
    "  float lNE = hdrLuma(rgbNE);",
    "  float lSW = hdrLuma(rgbSW);",
    "  float lSE = hdrLuma(rgbSE);",
    "  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));",
    "  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));",
    "  vec3 hdr = rgbM;",
    "  if (lMax - lMin > max(0.035, lMax * 0.12)) {",
    "    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));",
    "    float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);",
    "    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);",
    "    dir = clamp(dir * rcpDirMin, vec2(-2.5), vec2(2.5)) * uInvRes;",
    "    vec3 rgbA = 0.5 * (max(texture2D(uSceneTex, vUv + dir * -0.166667).rgb, vec3(0.0)) + max(texture2D(uSceneTex, vUv + dir * 0.166667).rgb, vec3(0.0)));",
    "    vec3 rgbB = rgbA * 0.5 + 0.25 * (max(texture2D(uSceneTex, vUv + dir * -0.5).rgb, vec3(0.0)) + max(texture2D(uSceneTex, vUv + dir * 0.5).rgb, vec3(0.0)));",
    "    float lB = hdrLuma(rgbB);",
    "    hdr = (lB < lMin || lB > lMax) ? rgbA : rgbB;",
    "  }",
    "  vec3 bloom = max(texture2D(uBloomTex, vUv).rgb, vec3(0.0));",
    "  // 合成线性 HDR 场景光能与多级柔和光学辉光",
    "  vec3 col = hdr + bloom * uBloomStrength;",
    "  // 暗部-中调微层次分离：守住丝绒黑夜基底，同时轻提远山、町屋轮廓与水面微光层次",
    "  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));",
    "  float shadowDetail = smoothstep(0.006, 0.14, lum) * (1.0 - smoothstep(0.18, 0.62, lum));",
    "  col *= (1.0 + shadowDetail * 0.16);",
    "  // 电影 ACES Filmic 高动态色调映射（高光柔滑滚降不死白，烟花与水面光锥层次饱满）",
    "  col = acesFilmicHDR(col * uExposure);",
    "  // 中高光自然鲜活度补偿（防止花火色彩在 ACES 压缩下发灰失真）",
    "  float mappedLum = dot(col, vec3(0.2126, 0.7152, 0.0722));",
    "  float vibMask = smoothstep(0.08, 0.78, mappedLum);",
    "  col = mix(vec3(mappedLum), col, 1.0 + 0.12 * vibMask);",
    "  // 极克制的广角光学暗角（聚焦夜空烟花与河面光影中心）",
    "  vec2 centered = vUv - 0.5;",
    "  float vig = 1.0 - dot(centered, centered) * 0.24;",
    "  col *= clamp(vig, 0.88, 1.0);",
    "  // 线性转 sRGB 伽马编码 + 1/255 抗色带微抖动",
    "  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));",
    "  float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 53.0) - 0.5) / 255.0;",
    "  gl_FragColor = vec4(clamp(col + dither, 0.0, 1.0), 1.0);",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：滨河建筑哑光柔和烟花漫反射着色器（零塑料高光片 + 微表面粗糙肌理 + 檐下遮蔽 + 胶片软压缩）
     ------------------------------------------------------------------------ */
  var BUILDING_VERT = [
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNormal;",
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  vec4 wp = modelMatrix * vec4(position, 1.0);",
    "  vWorldPos = wp.xyz;",
    "  vWorldNormal = normalize(mat3(modelMatrix) * normal);",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");

  var BUILDING_FRAG = [
    "uniform sampler2D uMap;",
    "uniform float uHasMap;",
    "uniform vec3 uTint;",
    "uniform float uRoofSpec;",
    "uniform float uNight;",
    "uniform vec3 uMoonDir;",
    "uniform vec3 uFogColor;",
    "uniform float uFogDensity;",
    "uniform vec3 uFwPos[4];",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNormal;",
    "varying vec2 vUv;",
    "void main() {",
    "  vec3 N = normalize(vWorldNormal);",
    "  vec3 V = normalize(cameraPosition - vWorldPos);",
    "  vec3 albedo = uTint;",
    "  if (uHasMap > 0.5) {",
    "    vec3 texCol = texture2D(uMap, vUv).rgb;",
    "    albedo *= pow(max(texCol, vec3(0.0)), vec3(2.2));",
    "  }",
    "  // 平滑连续灰泥/混凝土微表面肌理 + 层间檐影微明暗（压实深邃夜影剪影，去除发灰积木感）",
    "  float grain = 0.86 + 0.08 * sin(vWorldPos.x * 1.9 + vWorldPos.z * 1.5)",
    "              + 0.06 * cos(vWorldPos.y * 2.9 - vWorldPos.x * 0.85);",
    "  float floorRib = 0.86 + 0.14 * sin(vWorldPos.y * 2.65);",
    "  float heightGrad = smoothstep(1.4, 14.0, vWorldPos.y);",
    "  float skyVis = mix(0.24, 1.0, heightGrad);",
    "  float gndAO = smoothstep(1.2, 4.6, vWorldPos.y);",
    "  vec3 skyAmb = mix(vec3(0.030, 0.042, 0.078), vec3(0.012, 0.018, 0.040), uNight);",
    "  vec3 gndAmb = vec3(0.007, 0.009, 0.015);",
    "  vec3 amb = mix(gndAmb, skyAmb, N.y * 0.5 + 0.5) * mix(0.55, 1.0, skyVis);",
    "  float moonWrap = clamp((dot(N, normalize(uMoonDir)) + 0.30) / 1.30, 0.0, 1.0);",
    "  vec3 col = albedo * grain * mix(1.0, floorRib, 1.0 - abs(N.y)) * (amb + vec3(0.068, 0.095, 0.165) * moonWrap * 0.14 * skyVis);",
    "  float streetBounce = smoothstep(5.2, 1.4, vWorldPos.y) * max(0.0, 0.34 - N.y * 0.45);",
    "  col += albedo * vec3(0.056, 0.035, 0.016) * streetBounce;",
    "  vec3 riverDir = normalize(vec3(-vWorldPos.x * 0.10, -0.25, 1.0));",
    "  float riverFacing = max(dot(N, riverDir), 0.0) * smoothstep(13.0, 1.8, vWorldPos.y) * 0.22;",
    "  vec3 fwAccum = vec3(0.0);",
    "  vec3 fwRoofSheen = vec3(0.0);",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.005) {",
    "      vec3 toFw = uFwPos[i] - vWorldPos;",
    "      float fwDist = length(toFw);",
    "      vec3 L = toFw / max(fwDist, 0.001);",
    "      float att = 1.0 / (1.0 + fwDist * fwDist * 0.00022);",
    "      // 半兰伯特柔和包裹漫反射，避免明暗边界硬切与塑料块感",
    "      float halfLamb = dot(N, L) * 0.5 + 0.5;",
    "      float softDiff = halfLamb * halfLamb;",
    "      float topGrad = mix(0.28, 1.0, heightGrad);",
    "      float roofSoft = max(N.y, 0.0) * (0.35 + 0.35 * max(L.y, 0.0));",
    "      vec3 fwEnergy = uFwCol[i] * uFwInt[i] * att;",
    "      fwAccum += fwEnergy * ((softDiff * 0.92 + roofSoft * 0.48) * topGrad * mix(0.75, 1.0, gndAO) + riverFacing * 0.45);",
    "      // 仅陶瓦屋顶保留极宽、极柔和的哑光微光泽（墙面 uRoofSpec = 0 彻底杜绝塑料反光）",
    "      if (uRoofSpec > 0.001) {",
    "        vec3 H = normalize(L + V);",
    "        float matteSheen = pow(max(dot(N, H), 0.0), 8.0) * uRoofSpec * max(N.y, 0.15);",
    "        fwRoofSheen += fwEnergy * matteSheen;",
    "      }",
    "    }",
    "  }",
    "  // 电影胶片式柔和高光压缩，让烟花染色温润自然不发白、不发塑",
    "  fwAccum = fwAccum / (vec3(1.0) + fwAccum * 0.78);",
    "  col += albedo * grain * fwAccum * 1.12 + fwRoofSheen * 0.42;",
    "  float dist = length(cameraPosition - vWorldPos);",
    "  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);",
    "  col = mix(col, uFogColor, clamp(fogF, 0.0, 0.90));",
    "  gl_FragColor = vec4(col, 1.0);",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     GLSL Shaders：立体多层次远山（3D 坡面法线 + 月光银边 + 山谷夜岚 + 烟花动态照亮 + 零星山麓微光）
     ------------------------------------------------------------------------ */
  var MOUNTAIN_VERT = [
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNormal;",
    "varying vec2 vUv;",
    "void main() {",
    "  vUv = uv;",
    "  vec4 wp = modelMatrix * vec4(position, 1.0);",
    "  vWorldPos = wp.xyz;",
    "  vWorldNormal = normalize(mat3(modelMatrix) * normal);",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");

  var MOUNTAIN_FRAG = [
    "uniform vec3 uBaseColor;",
    "uniform vec3 uMistColor;",
    "uniform float uLayerDepth;",
    "uniform float uHasLights;",
    "uniform vec3 uMoonDir;",
    "uniform vec3 uFogColor;",
    "uniform float uFogDensity;",
    "uniform vec3 uFwPos[4];",
    "uniform vec3 uFwCol[4];",
    "uniform float uFwInt[4];",
    "varying vec3 vWorldPos;",
    "varying vec3 vWorldNormal;",
    "varying vec2 vUv;",
    "",
    "// 纯解析平滑林海纹理（零 floor/hash 格子，移动端绝无网格裂纹）",
    "float forestWave(vec2 p) {",
    "  float v = 0.0;",
    "  v += 0.50 * (0.5 + 0.5 * sin(p.x * 1.0 + cos(p.y * 1.3)));",
    "  v += 0.30 * (0.5 + 0.5 * sin(p.x * 2.3 - p.y * 1.7 + 1.4));",
    "  v += 0.20 * (0.5 + 0.5 * cos(p.x * 4.7 + p.y * 3.9 - 0.8));",
    "  return v;",
    "}",
    "",
    "void main() {",
    "  vec3 N = normalize(vWorldNormal);",
    "  vec3 V = normalize(cameraPosition - vWorldPos);",
    "  if (dot(N, V) < 0.0) N = -N;",
    "",
    "  float hFrac = clamp(vUv.y, 0.0, 1.0);",
    "  float dist = length(cameraPosition - vWorldPos);",
    "",
    "  // 顺山坡起伏的细腻苍翠针叶林质感与山体明暗",
    "  float canopy = forestWave(vec2(vUv.x * 180.0, hFrac * 14.0));",
    "  float rock = forestWave(vec2(vUv.x * 58.0 + 3.1, hFrac * 6.5));",
    "  vec3 baseCol = uBaseColor * mix(0.76, 1.24, canopy * 0.65 + rock * 0.35);",
    "  // 山顶风蚀岩脊略带冷青，山麓林木更沉稳深邃",
    "  baseCol = mix(baseCol * 0.82, baseCol * vec3(0.95, 1.05, 1.18), smoothstep(0.38, 0.96, hFrac));",
    "",
    "  // 月光斜射立体明暗（受光坡面 + 天光漫射 + 柔和山脊银边轮廓）",
    "  vec3 moonDir = normalize(uMoonDir);",
    "  float ndl = max(dot(N, moonDir), 0.0);",
    "  float wrapMoon = max(0.0, (dot(N, moonDir) + 0.35) / 1.35);",
    "  vec3 col = baseCol * (0.48 + 0.52 * wrapMoon);",
    "  col += vec3(0.052, 0.072, 0.118) * pow(ndl, 1.5) * (0.45 + 0.55 * hFrac);",
    "",
    "  // 山脊顶缘大气透射轮廓光（让三层远山层次清晰分明，不再糊成一团黑）",
    "  float ridgeRim = smoothstep(0.76, 1.0, hFrac) * (0.42 + 0.58 * pow(max(0.0, dot(normalize(vWorldPos), moonDir)), 2.5));",
    "  col += vec3(0.068, 0.092, 0.148) * ridgeRim * mix(0.65, 1.15, uLayerDepth);",
    "",
    "  // 实时烟花动态照亮远山坡面与山脊",
    "  for (int i = 0; i < 4; i++) {",
    "    if (uFwInt[i] > 0.01) {",
    "      vec3 toFw = uFwPos[i] - vWorldPos;",
    "      float fwDist = length(toFw);",
    "      vec3 fwDir = toFw / max(fwDist, 0.001);",
    "      float fNdl = max(dot(N, fwDir), 0.0);",
    "      float atten = 1.0 / (1.0 + fwDist * fwDist * 0.000045);",
    "      float rimCatch = smoothstep(0.52, 1.0, hFrac) * 0.55;",
    "      col += uFwCol[i] * (fNdl * 0.42 + rimCatch * 0.22) * uFwInt[i] * atten;",
    "    }",
    "  }",
    "",
    "  // 近/中层山脚零星点缀的几处山腰民居/神社暖光（克制微弱、增加纵深烟火气）",
    "  if (uHasLights > 0.5 && hFrac > 0.07 && hFrac < 0.38) {",
    "    float lp = sin(vUv.x * 290.0 + 1.3) * cos(vUv.x * 137.0 - 0.7) * sin(hFrac * 42.0 + vUv.x * 73.0);",
    "    float lightDot = smoothstep(0.955, 0.996, lp) * smoothstep(0.38, 0.14, hFrac);",
    "    col += vec3(1.0, 0.68, 0.32) * lightDot * 0.55;",
    "  }",
    "",
    "  // 山麓暖橙城镇漫反射 + 层层递进的山谷冷蓝夜岚",
    "  float valleyMist = pow(1.0 - hFrac, 2.2) * mix(0.36, 0.68, uLayerDepth);",
    "  vec3 mistTone = mix(uMistColor, vec3(0.068, 0.056, 0.068), smoothstep(0.32, 0.0, hFrac) * (1.0 - uLayerDepth * 0.72));",
    "  col = mix(col, mistTone, clamp(valleyMist, 0.0, 0.72));",
    "",
    "  // 景深大气透视（远山越远越融入夜空底色）",
    "  float airBlend = uLayerDepth * 0.34;",
    "  col = mix(col, uMistColor, airBlend);",
    "  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist * 0.32);",
    "  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 0.62));",
    "",
    "  gl_FragColor = vec4(col, 1.0);",
    "  #include <tonemapping_fragment>",
    "  #include <encodings_fragment>",
    "}"
  ].join("\n");

  /* ------------------------------------------------------------------------
     精细几何体构建
     ------------------------------------------------------------------------ */
  function buildCurvedBandGeometry(centerZ, rInner, rOuter, yInner, yOuter, spanRad, segs) {
    var geom = new THREE.BufferGeometry();
    var verts = [];
    var uvs = [];
    var indices = [];
    for (var i = 0; i <= segs; i++) {
      var u = i / segs;
      var ang = -spanRad + u * spanRad * 2.0;
      var s = Math.sin(ang);
      var c = Math.cos(ang);
      verts.push(s * rInner, yInner, centerZ + c * rInner);
      verts.push(s * rOuter, yOuter, centerZ + c * rOuter);
      uvs.push(u, 0, u, 1);
    }
    for (var j = 0; j < segs; j++) {
      var a = j * 2;
      var b = a + 1;
      var c2 = a + 2;
      var d = a + 3;
      indices.push(a, b, c2, b, d, c2);
    }
    geom.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  function buildKirizumaRoofGeometry(width, height, depth) {
    var hw = width * 0.58;
    var shape = new THREE.Shape();
    shape.moveTo(-hw, 0);
    shape.quadraticCurveTo(-hw * 0.42, height * 0.34, 0, height);
    shape.quadraticCurveTo(hw * 0.42, height * 0.34, hw, 0);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: depth * 1.16,
      bevelEnabled: false,
      curveSegments: 10
    });
    geo.translate(0, 0, -depth * 0.58);
    geo.computeVertexNormals();
    return geo;
  }

  function buildYosemuneRoofGeometry(width, height, depth) {
    var geom = new THREE.ConeGeometry(0.76, height, 4);
    geom.rotateY(Math.PI * 0.25);
    geom.scale(width * 1.15, 1.0, depth * 1.15);
    geom.translate(0, height * 0.5, 0);
    geom.computeVertexNormals();
    return geom;
  }

  // 日式现代片流（单坡大出檐斜顶，长冈/东京滨河一户建常见写实屋顶）
  function buildKatanagareRoofGeometry(width, height, depth) {
    var hw = width * 0.58;
    var shape = new THREE.Shape();
    shape.moveTo(-hw, 0);
    shape.lineTo(hw, 0);
    shape.lineTo(hw, height * 0.20);
    shape.lineTo(-hw, height);
    shape.closePath();

    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: depth * 1.18,
      bevelEnabled: false
    });
    geo.translate(0, 0, -depth * 0.59);
    geo.computeVertexNormals();
    return geo;
  }

  function buildCurvedArcSpanGeometry(centerZ, r, yTop, yBottom, a0, a1, segs) {
    var geom = new THREE.BufferGeometry();
    var verts = [];
    var uvs = [];
    var indices = [];
    for (var i = 0; i <= segs; i++) {
      var u = i / segs;
      var ang = lerp(a0, a1, u);
      var s = Math.sin(ang);
      var c = Math.cos(ang);
      verts.push(s * r, yBottom, centerZ + c * r);
      verts.push(s * r, yTop, centerZ + c * r);
      uvs.push(u, 0, u, 1);
    }
    for (var j = 0; j < segs; j++) {
      var a = j * 2;
      var b = a + 1;
      var c2 = a + 2;
      var d = a + 3;
      indices.push(a, b, c2, b, d, c2);
    }
    geom.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  /* ------------------------------------------------------------------------
     构建电影浅景深虚化版 3D 夏夜花火大会世界
     ------------------------------------------------------------------------ */
  function createHanabiFestivalWallpaper() {
    var rand = createSeededRandom(20260815);
    var renderer = getSharedRenderer();

    if (!renderer) {
      return {
        isNight: function () { return true; },
        toggleDayNight: function () {},
        isOrbiting: function () { return false; },
        toggleOrbit: function () {},
        getYawNormalized: function () { return 0; },
        setYawNormalized: function () {},
        onTap: function () {},
        draw: function (ctx, w, h) {
          var g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, "#090f22");
          g.addColorStop(0.55, "#151f38");
          g.addColorStop(1, "#0a1118");
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
        }
      };
    }

    var textures = getSharedTextures();
    var scene = new THREE.Scene();

    var fog = new THREE.FogExp2(0x0c1324, 0.0064);
    scene.fog = fog;

    var camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.2, 460);

    var nightMode = true;
    var nightFactor = 1.0;

    var MAX_YAW = 0.5236; // ±30°
    var ORBIT_SPEED = 0.046;
    var orbitEnabled = true;
    var orbitPhase = 0.0;
    var currentYaw = 0.0;
    var targetYaw = 0.0;
    var prevYaw = 0.0;
    var smoothRoll = 0.0;
    var lastTime = 0;
    var smoothDt = 1 / 60;

    var fwPosArr = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    var fwColArr = [new THREE.Color(0x000000), new THREE.Color(0x000000), new THREE.Color(0x000000), new THREE.Color(0x000000)];
    var fwIntArr = [0, 0, 0, 0];

    var moonDir = new THREE.Vector3(0.42, 0.40, -0.81).normalize();

    /* ---- 1. 电影级克制光照系统 ---- */
    var hemiLight = new THREE.HemisphereLight(0x304570, 0x0b1018, 0.62);
    scene.add(hemiLight);

    var moonLight = new THREE.DirectionalLight(0x88a8dc, 0.66);
    moonLight.position.copy(moonDir).multiplyScalar(140);
    scene.add(moonLight);

    var fwPointLights = [
      new THREE.PointLight(0xffb86c, 0, 185, 1.15),
      new THREE.PointLight(0xff6890, 0, 185, 1.15)
    ];
    scene.add(fwPointLights[0]);
    scene.add(fwPointLights[1]);

    /* ---- 2. 360° 物理大气散射天空盒 ---- */
    var skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: 1.0 },
        uMoonDir: { value: moonDir },
        uFwPos: { value: fwPosArr },
        uFwCol: { value: fwColArr },
        uFwInt: { value: fwIntArr }
      }
    });
    var skyDome = new THREE.Mesh(new THREE.SphereGeometry(360, 96, 64), skyMat);
    scene.add(skyDome);

    /* ---- 3. 完整 360° 闭合三层 3D 雕刻立体远山（锐化山脊 + 真实山坡沟壑 + 月光夜岚着色器） ---- */
    var mountainMats = [];

    function buildClosedMountainRing(opts) {
      var segs = 220;
      var rings = 8;
      var geom = new THREE.BufferGeometry();
      var verts = [];
      var uvs = [];
      var indices = [];

      function ridgeWave(a, f, p) {
        return 1.0 - Math.abs(Math.sin(a * f + p));
      }

      for (var i = 0; i <= segs; i++) {
        var u = i / segs;
        var ang = u * Math.PI * 2.0;
        var s = Math.sin(ang);
        var c = Math.cos(ang);

        // 多频锐化山脊（主峰 + 次峰 + 垭口 + 细碎山脊起伏）
        var r1 = Math.pow(ridgeWave(ang, opts.f1, opts.seed), 1.45);
        var r2 = Math.pow(ridgeWave(ang, opts.f2, opts.seed * 1.7 + 1.1), 1.35);
        var r3 = ridgeWave(ang, opts.f1 + opts.f2, opts.seed * 2.3 - 0.6);
        var r4 = 0.5 + 0.5 * Math.sin(ang * (opts.f2 * 2 + 3) + opts.seed * 3.1);
        var peakH = opts.baseH + opts.amp * (r1 * 0.52 + r2 * 0.28 + r3 * 0.13 + r4 * 0.07);
        peakH = Math.max(3.5, peakH);

        for (var k = 0; k <= rings; k++) {
          var v = k / rings;
          // 坡面从山脚向山脊收窄并伴随顺坡山脊凸起与沟壑凹陷，生成真实 3D 坡面法线
          var slopeCurve = Math.pow(v, 0.88);
          var spur = Math.sin(ang * (opts.f2 * 2 + 1) + opts.seed * 1.4 + v * 1.6) * opts.slopeDepth * 0.18 * Math.sin(v * Math.PI);
          var gully = Math.cos(ang * (opts.f1 * 3 + 2) - opts.seed * 0.9 - v * 2.2) * opts.slopeDepth * 0.10 * Math.sin(v * Math.PI);
          var rad = opts.radius - (1.0 - v) * opts.slopeDepth + spur + gully;
          var y = lerp(-3.5, peakH, slopeCurve) + (gully * 0.16);
          verts.push(s * rad, y, -c * rad);
          uvs.push(u, v);
        }
      }

      var stride = rings + 1;
      for (var j = 0; j < segs; j++) {
        for (var k2 = 0; k2 < rings; k2++) {
          var a = j * stride + k2;
          var b = a + 1;
          var c2 = (j + 1) * stride + k2;
          var d = c2 + 1;
          indices.push(a, c2, b, b, c2, d);
        }
      }

      geom.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
      geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geom.setIndex(indices);
      geom.computeVertexNormals();

      var mat = new THREE.ShaderMaterial({
        vertexShader: MOUNTAIN_VERT,
        fragmentShader: MOUNTAIN_FRAG,
        side: THREE.DoubleSide,
        uniforms: {
          uBaseColor: { value: new THREE.Color(opts.baseColor) },
          uMistColor: { value: new THREE.Color(opts.mistColor) },
          uLayerDepth: { value: opts.layerDepth },
          uHasLights: { value: opts.hasLights ? 1.0 : 0.0 },
          uMoonDir: { value: moonDir },
          uFogColor: { value: fog.color },
          uFogDensity: { value: fog.density },
          uFwPos: { value: fwPosArr },
          uFwCol: { value: fwColArr },
          uFwInt: { value: fwIntArr }
        }
      });
      mountainMats.push(mat);
      var mesh = new THREE.Mesh(geom, mat);
      scene.add(mesh);
      return mesh;
    }

    // 远层高山：苍青幽蓝 + 浓郁云岚空气透视 + 山脊银边
    buildClosedMountainRing({
      radius: 252, slopeDepth: 28, baseH: 18, amp: 32, f1: 3, f2: 7, seed: 1.15,
      baseColor: 0x0f1a30, mistColor: 0x1a2644, layerDepth: 1.0, hasLights: false
    });
    // 中层连绵群山：墨绿青黛 + 柔和谷雾 + 零星山腰微光
    buildClosedMountainRing({
      radius: 186, slopeDepth: 22, baseH: 11, amp: 20, f1: 4, f2: 9, seed: 3.65,
      baseColor: 0x0d1826, mistColor: 0x152038, layerDepth: 0.56, hasLights: true
    });
    // 近层临镇山麓：深松林色 + 城镇暖光漫反射 + 零星山麓灯火
    buildClosedMountainRing({
      radius: 132, slopeDepth: 15, baseH: 6.5, amp: 11.5, f1: 5, f2: 12, seed: 6.10,
      baseColor: 0x0c161e, mistColor: 0x131b2c, layerDepth: 0.20, hasLights: true
    });

    /* ---- 4. 实时平面镜面光追反射河面（16-bit 线性 HDR Planar Reflection + HDR 光学辉光后处理管线） ---- */
    var hdrType = getHdrRenderTargetType(renderer);
    var reflRT = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: hdrType,
      encoding: THREE.LinearEncoding,
      depthBuffer: true
    });
    var hdrRT = new THREE.WebGLRenderTarget(512, 512, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: hdrType,
      encoding: THREE.LinearEncoding,
      depthBuffer: true,
      samples: (renderer.capabilities && renderer.capabilities.isWebGL2) ? 4 : 0
    });
    var bloomRT1 = new THREE.WebGLRenderTarget(256, 256, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: hdrType,
      encoding: THREE.LinearEncoding,
      depthBuffer: false
    });
    var bloomRT2 = new THREE.WebGLRenderTarget(256, 256, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: hdrType,
      encoding: THREE.LinearEncoding,
      depthBuffer: false
    });
    var postScene = new THREE.Scene();
    var postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    var hdrBrightMat = new THREE.ShaderMaterial({
      vertexShader: HDR_QUAD_VERT,
      fragmentShader: HDR_BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uSceneTex: { value: hdrRT.texture },
        uTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
        uThreshold: { value: 0.85 },
        uKnee: { value: 0.55 }
      }
    });
    var hdrBlurMat = new THREE.ShaderMaterial({
      vertexShader: HDR_QUAD_VERT,
      fragmentShader: HDR_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uTex: { value: bloomRT1.texture },
        uDir: { value: new THREE.Vector2(1 / 256, 0) }
      }
    });
    var hdrCompositeMat = new THREE.ShaderMaterial({
      vertexShader: HDR_QUAD_VERT,
      fragmentShader: HDR_COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uSceneTex: { value: hdrRT.texture },
        uBloomTex: { value: bloomRT1.texture },
        uInvRes: { value: new THREE.Vector2(1 / 512, 1 / 512) },
        uExposure: { value: 1.18 },
        uBloomStrength: { value: 0.46 },
        uTime: { value: 0 }
      }
    });
    var postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), hdrCompositeMat);
    postQuad.frustumCulled = false;
    postScene.add(postQuad);
    var mirrorCamera = new THREE.PerspectiveCamera(camera.fov, camera.aspect, camera.near, camera.far);
    var reflBiasMatrix = new THREE.Matrix4().set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    var reflMatrix = new THREE.Matrix4();
    var lastPivotX = 0;
    var lastPivotY = 12.2;

    var waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uNight: { value: 1.0 },
        uMoonDir: { value: moonDir },
        uFogColor: { value: fog.color },
        uFogDensity: { value: fog.density },
        uReflMap: { value: reflRT.texture },
        uReflMatrix: { value: reflMatrix },
        uFwPos: { value: fwPosArr },
        uFwCol: { value: fwColArr },
        uFwInt: { value: fwIntArr }
      }
    });
    var waterGeo = new THREE.PlaneGeometry(460, 460, 64, 64);
    waterGeo.rotateX(-Math.PI / 2);
    var waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.set(0, 0, -40);
    scene.add(waterMesh);

    /* ---- 5. 滨河微湿石板观景步道 + 石护岸 + 暗调护栏 + 日式行灯地灯 ---- */
    var PIVOT_Z = -26.0;
    var CAM_ORBIT_R = 38.0;
    var DECK_Y = 0.85;
    var PROM_SPAN = 1.52;
    var nearShoreGroup = new THREE.Group();
    scene.add(nearShoreGroup);

    var deckGeo = buildCurvedBandGeometry(PIVOT_Z, 30.0, 48.0, DECK_Y, DECK_Y, PROM_SPAN, 88);
    var deckMat = new THREE.MeshStandardMaterial({
      map: textures.pave,
      roughnessMap: textures.paveRough,
      roughness: 0.78,
      metalness: 0.08,
      side: THREE.DoubleSide
    });
    nearShoreGroup.add(new THREE.Mesh(deckGeo, deckMat));

    var nearWallGeo = buildCurvedBandGeometry(PIVOT_Z, 30.0, 30.0, -1.2, DECK_Y, PROM_SPAN, 88);
    var nearWallMat = new THREE.MeshStandardMaterial({
      map: textures.stone,
      roughness: 0.92,
      metalness: 0.02,
      side: THREE.DoubleSide
    });
    nearShoreGroup.add(new THREE.Mesh(nearWallGeo, nearWallMat));

    var curbGeo = buildCurvedBandGeometry(PIVOT_Z, 29.85, 30.48, DECK_Y + 0.06, DECK_Y + 0.06, PROM_SPAN, 88);
    var curbMat = new THREE.MeshStandardMaterial({ color: 0x161b24, roughness: 0.90, side: THREE.DoubleSide });
    nearShoreGroup.add(new THREE.Mesh(curbGeo, curbMat));

    // 光学浅景深虚化栏杆（与前排人群处于同一真实物距虚焦平面，彻底消除锐利铁管出戏感）
    var railR = 30.28;
    var railSpan = 1.46;
    var railGeo = buildCurvedBandGeometry(PIVOT_Z, railR, railR, DECK_Y, DECK_Y + 1.12, railSpan, 96);
    var railBokehMat = new THREE.ShaderMaterial({
      vertexShader: BOKEH_RAIL_VERT,
      fragmentShader: BOKEH_CROWD_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uColorTex: { value: textures.railBokeh.colorTex },
        uMaskTex: { value: textures.railBokeh.maskTex },
        uNight: { value: 1.0 },
        uDepthShade: { value: 1.08 },
        uGlowBoost: { value: 0.0 },
        uFwCol: { value: fwColArr },
        uFwInt: { value: fwIntArr }
      }
    });
    var railMesh = new THREE.Mesh(railGeo, railBokehMat);
    railMesh.renderOrder = 6;
    nearShoreGroup.add(railMesh);

    // 日式行灯地灯（与前排同物距 4px 光学虚化 + 柔和暖光光斑）
    var bollardBokehMat = new THREE.ShaderMaterial({
      vertexShader: BOKEH_STATIC_VERT,
      fragmentShader: BOKEH_CROWD_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uColorTex: { value: textures.bollardBokeh.colorTex },
        uMaskTex: { value: textures.bollardBokeh.maskTex },
        uNight: { value: 1.0 },
        uDepthShade: { value: 1.02 },
        uGlowBoost: { value: 1.45 },
        uFwCol: { value: fwColArr },
        uFwInt: { value: fwIntArr }
      }
    });
    var bollardCardGeo = new THREE.PlaneGeometry(0.68, 1.02);
    bollardCardGeo.translate(0, 0.48, 0);
    var bollardGlowMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffa852,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var bollardSprites = [];
    for (var ba = -1.25; ba <= 1.25; ba += 0.25) {
      var br = 30.62;
      var bx0 = Math.sin(ba) * br;
      var bz0 = PIVOT_Z + Math.cos(ba) * br;
      var bCard = new THREE.Mesh(bollardCardGeo, bollardBokehMat);
      bCard.position.set(bx0, DECK_Y - 0.02, bz0);
      bCard.rotation.y = ba;
      bCard.renderOrder = 8;
      nearShoreGroup.add(bCard);
      var bGlow = new THREE.Sprite(bollardGlowMat.clone());
      bGlow.position.set(bx0, DECK_Y + 0.48, bz0);
      bGlow.scale.set(2.2, 1.85, 1);
      bGlow.renderOrder = 9;
      nearShoreGroup.add(bGlow);
      bollardSprites.push({ sprite: bGlow, phase: ba * 4.1 });
    }

    /* ---- 6. P6 滨河观演奶油散景虚影（真实站姿身高比例：肩部与头部自然高出 1.12m 护栏，兼顾河面与花火通透视野） ---- */
    var bokehSilhouetteGeo = new THREE.PlaneGeometry(1.88, 2.38, 4, 6);
    bokehSilhouetteGeo.translate(0, 1.16, 0);

    var crowdShaderMats = [];
    var crowdActors = [];
    var crowdGroup = new THREE.Group();

    function addSoftBokehViewer(cfg) {
      var phase = rand() * Math.PI * 2;
      var pair = textures.crowdBokehP6[cfg.v % textures.crowdBokehP6.length];
      var mat = new THREE.ShaderMaterial({
        vertexShader: BOKEH_PERSON_VERT,
        fragmentShader: BOKEH_PERSON_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uColorTex: { value: pair.colorTex },
          uMaskTex: { value: pair.maskTex },
          uTime: { value: 0 },
          uPhase: { value: phase },
          uBreeze: { value: 0.008 },
          uNight: { value: 1.0 },
          uDepthShade: { value: cfg.shade || 0.72 },
          uMoonDir: { value: moonDir },
          uFwPos: { value: fwPosArr },
          uFwCol: { value: fwColArr },
          uFwInt: { value: fwIntArr }
        }
      });
      crowdShaderMats.push(mat);

      var mesh = new THREE.Mesh(bokehSilhouetteGeo, mat);
      var sx = Math.sin(cfg.a) * cfg.r;
      var sz = PIVOT_Z + Math.cos(cfg.a) * cfg.r;
      mesh.position.set(sx, DECK_Y + 0.08 + (cfg.yOff || 0), sz);
      mesh.scale.set(cfg.flip ? -cfg.s : cfg.s, cfg.s, 1);
      mesh.rotation.y = cfg.a + (cfg.yaw || 0);
      mesh.renderOrder = cfg.ord || 22;
      crowdGroup.add(mesh);

      crowdActors.push({
        mesh: mesh,
        baseScaleY: cfg.s,
        phase: phase
      });
    }

    // P6 热闹滨河观演散景人群：竖屏核心视野与横屏漫游沿堤双排错落排布（情侣/结伴/高低错落），既热闹有烟火气又保留河面与花火通透视野
    var p6Viewers = [
      // —— 竖屏核心视野区（a ∈ [-0.075, +0.075]）：前排近景 + 次排错落，共 8 人热热闹闹 ——
      { a: -0.068, r: 31.85, v: 2, s: 1.04, flip: false, yaw:  0.10, shade: 0.80, ord: 26, yOff: -0.04 },
      { a: -0.048, r: 31.55, v: 1, s: 0.90, flip: true,  yaw:  0.04, shade: 0.72, ord: 23, yOff: -0.10 },
      { a: -0.028, r: 31.80, v: 0, s: 1.06, flip: false, yaw:  0.08, shade: 0.84, ord: 27, yOff:  0.00 },
      { a: -0.011, r: 31.48, v: 2, s: 0.84, flip: false, yaw: -0.05, shade: 0.70, ord: 22, yOff: -0.14 },
      { a:  0.008, r: 31.45, v: 0, s: 0.80, flip: true,  yaw:  0.04, shade: 0.68, ord: 22, yOff: -0.16 },
      { a:  0.029, r: 31.85, v: 1, s: 1.02, flip: true,  yaw: -0.08, shade: 0.84, ord: 27, yOff: -0.02 },
      { a:  0.049, r: 31.60, v: 0, s: 0.92, flip: false, yaw: -0.04, shade: 0.74, ord: 24, yOff: -0.08 },
      { a:  0.069, r: 31.88, v: 2, s: 1.05, flip: true,  yaw: -0.10, shade: 0.80, ord: 26, yOff: -0.03 },

      // —— 近侧翼与横屏视野区（a ∈ ±[0.10, 0.30]）：双排错落结伴 ——
      { a: -0.105, r: 31.65, v: 1, s: 0.94, flip: false, yaw:  0.08, shade: 0.74, ord: 23, yOff: -0.07 },
      { a: -0.132, r: 31.92, v: 0, s: 1.04, flip: true,  yaw:  0.06, shade: 0.80, ord: 25, yOff: -0.01 },
      { a: -0.168, r: 31.62, v: 2, s: 0.88, flip: false, yaw:  0.10, shade: 0.72, ord: 22, yOff: -0.11 },
      { a: -0.195, r: 31.95, v: 1, s: 1.02, flip: false, yaw:  0.10, shade: 0.78, ord: 24, yOff: -0.02 },
      { a: -0.245, r: 31.72, v: 0, s: 0.96, flip: true,  yaw:  0.11, shade: 0.74, ord: 23, yOff: -0.06 },
      { a: -0.285, r: 31.94, v: 2, s: 1.05, flip: false, yaw:  0.11, shade: 0.78, ord: 24, yOff:  0.00 },

      { a:  0.104, r: 31.68, v: 0, s: 0.92, flip: true,  yaw: -0.08, shade: 0.74, ord: 23, yOff: -0.08 },
      { a:  0.136, r: 31.94, v: 2, s: 1.03, flip: false, yaw: -0.06, shade: 0.80, ord: 25, yOff: -0.02 },
      { a:  0.172, r: 31.60, v: 1, s: 0.89, flip: true,  yaw: -0.10, shade: 0.72, ord: 22, yOff: -0.10 },
      { a:  0.202, r: 31.95, v: 0, s: 1.04, flip: true,  yaw: -0.10, shade: 0.78, ord: 24, yOff: -0.01 },
      { a:  0.248, r: 31.70, v: 2, s: 0.95, flip: false, yaw: -0.11, shade: 0.74, ord: 23, yOff: -0.07 },
      { a:  0.290, r: 31.92, v: 1, s: 1.02, flip: true,  yaw: -0.11, shade: 0.78, ord: 24, yOff: -0.02 },

      // —— 远侧翼与左右漫游区（a ∈ ±[0.34, 0.62]） ——
      { a: -0.345, r: 31.82, v: 1, s: 1.00, flip: false, yaw:  0.12, shade: 0.75, ord: 22, yOff: -0.03 },
      { a: -0.382, r: 31.65, v: 0, s: 0.90, flip: true,  yaw:  0.10, shade: 0.70, ord: 21, yOff: -0.09 },
      { a: -0.445, r: 31.92, v: 2, s: 1.03, flip: false, yaw:  0.12, shade: 0.74, ord: 22, yOff: -0.02 },
      { a: -0.505, r: 31.74, v: 1, s: 0.94, flip: true,  yaw:  0.12, shade: 0.70, ord: 20, yOff: -0.07 },
      { a: -0.568, r: 31.96, v: 0, s: 1.04, flip: false, yaw:  0.12, shade: 0.72, ord: 21, yOff: -0.01 },

      { a:  0.348, r: 31.85, v: 2, s: 1.01, flip: true,  yaw: -0.12, shade: 0.75, ord: 22, yOff: -0.03 },
      { a:  0.386, r: 31.66, v: 1, s: 0.91, flip: false, yaw: -0.10, shade: 0.70, ord: 21, yOff: -0.09 },
      { a:  0.448, r: 31.94, v: 0, s: 1.02, flip: true,  yaw: -0.12, shade: 0.74, ord: 22, yOff: -0.02 },
      { a:  0.510, r: 31.72, v: 2, s: 0.93, flip: false, yaw: -0.12, shade: 0.70, ord: 20, yOff: -0.07 },
      { a:  0.572, r: 31.96, v: 1, s: 1.00, flip: true,  yaw: -0.12, shade: 0.72, ord: 21, yOff: -0.02 }
    ];
    for (var pi = 0; pi < p6Viewers.length; pi++) {
      addSoftBokehViewer(p6Viewers[pi]);
    }
    scene.add(crowdGroup);

    /* ---- 6.5 夏夜花火祭氛围层：4px 光学虚化滨河提灯串 + 河面微光薄岚 ---- */
    var lanternSpanMats = [];
    var lanternHalos = [];
    var chochinHaloRedMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xff6428,
      transparent: true,
      opacity: 0.40,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var chochinHaloWarmMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffb24c,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    var festoonSpans = [
      { a0: -1.32, a1: -0.38, r: 30.65, yTop: DECK_Y + 3.45, sag: 0.46, count: 6, tex: textures.lanternSpanA },
      { a0:  0.38, a1:  1.32, r: 30.65, yTop: DECK_Y + 3.45, sag: 0.46, count: 6, tex: textures.lanternSpanB }
    ];
    for (var fs = 0; fs < festoonSpans.length; fs++) {
      var spn = festoonSpans[fs];
      var spanGeo = buildCurvedArcSpanGeometry(PIVOT_Z, spn.r, spn.yTop + 0.25, DECK_Y - 0.04, spn.a0, spn.a1, 48);
      var spanMat = new THREE.ShaderMaterial({
        vertexShader: BOKEH_LANTERN_VERT,
        fragmentShader: BOKEH_CROWD_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uColorTex: { value: spn.tex.colorTex },
          uMaskTex: { value: spn.tex.maskTex },
          uTime: { value: 0 },
          uPhase: { value: fs * 2.1 },
          uNight: { value: 1.0 },
          uDepthShade: { value: 1.0 },
          uGlowBoost: { value: 1.65 },
          uFwCol: { value: fwColArr },
          uFwInt: { value: fwIntArr }
        }
      });
      var spanMesh = new THREE.Mesh(spanGeo, spanMat);
      spanMesh.renderOrder = 8;
      scene.add(spanMesh);
      lanternSpanMats.push(spanMat);

      for (var li2 = 1; li2 <= spn.count; li2++) {
        var lu = li2 / (spn.count + 1);
        var la2 = lerp(spn.a0, spn.a1, lu);
        var ly2 = spn.yTop - Math.sin(lu * Math.PI) * spn.sag - 0.28;
        var isRed = (li2 + fs) % 2 === 0;
        var halo2 = new THREE.Sprite((isRed ? chochinHaloRedMat : chochinHaloWarmMat).clone());
        halo2.position.set(Math.sin(la2) * spn.r, ly2, PIVOT_Z + Math.cos(la2) * spn.r);
        halo2.scale.set(1.65, 1.65, 1);
        halo2.renderOrder = 9;
        scene.add(halo2);
        lanternHalos.push({
          sprite: halo2,
          baseX: halo2.position.x,
          baseOp: isRed ? 0.38 : 0.32,
          phase: la2 * 5.2 + li2
        });
      }
    }

    // 河面低空飘散的夏夜薄岚（承接烟花爆发的色光空气感，拉开人群与对岸町屋的空间层次）
    var riverMistSprites = [];
    for (var rm = 0; rm < 6; rm++) {
      var mMat = new THREE.SpriteMaterial({
        map: textures.smoke,
        color: 0x263452,
        transparent: true,
        opacity: 0.08,
        depthWrite: false
      });
      var mSp = new THREE.Sprite(mMat);
      var mAng = -0.95 + (rm / 5) * 1.90;
      var mR = 52 + (rm % 2) * 8;
      mSp.position.set(Math.sin(mAng) * mR, 5.2 + (rm % 3) * 1.6, 12.0 - Math.cos(mAng) * mR);
      mSp.scale.set(34 + (rm % 3) * 8, 12 + (rm % 2) * 4, 1);
      scene.add(mSp);
      riverMistSprites.push({
        sprite: mSp,
        baseX: mSp.position.x,
        phase: rm * 1.35
      });
    }

    /* ---- 7. 230° 环湾错落日式滨河建筑群（町屋/白墙土藏/木造旅馆/现代公寓 + 切妻/寄栋/平顶） ---- */
    var BAY_CENTER_Z = 12.0;
    var BAY_RADIUS = 72.0;
    var BAY_SPAN = 2.02;

    var wallArcGeo = new THREE.CylinderGeometry(
      BAY_RADIUS, BAY_RADIUS + 1.2, 3.0, 96, 1, true,
      Math.PI - BAY_SPAN, BAY_SPAN * 2
    );
    var farWallMesh = new THREE.Mesh(
      wallArcGeo,
      new THREE.MeshStandardMaterial({ map: textures.stone, roughness: 0.94, metalness: 0.0, side: THREE.DoubleSide })
    );
    farWallMesh.position.set(0, 0.2, BAY_CENTER_Z);
    scene.add(farWallMesh);

    var landRingGeo = new THREE.RingGeometry(BAY_RADIUS - 0.5, BAY_RADIUS + 58, 96, 1, Math.PI * 0.5 - BAY_SPAN, BAY_SPAN * 2);
    landRingGeo.rotateX(-Math.PI / 2);
    var landRingMesh = new THREE.Mesh(
      landRingGeo,
      new THREE.MeshStandardMaterial({ color: 0x0b1019, roughness: 0.98, metalness: 0.0, side: THREE.DoubleSide })
    );
    landRingMesh.position.set(0, 1.55, BAY_CENTER_Z);
    scene.add(landRingMesh);

    var buildingMats = [];
    function makeBuildingMat(mapTex, tintHex, roofSpec) {
      var mat = new THREE.ShaderMaterial({
        vertexShader: BUILDING_VERT,
        fragmentShader: BUILDING_FRAG,
        uniforms: {
          uMap: { value: mapTex || textures.facadeA.diff },
          uHasMap: { value: mapTex ? 1.0 : 0.0 },
          uTint: { value: new THREE.Color(tintHex) },
          uRoofSpec: { value: roofSpec || 0.06 },
          uNight: { value: 0.65 },
          uMoonDir: { value: moonDir },
          uFogColor: { value: fog.color },
          uFogDensity: { value: fog.density },
          uFwPos: { value: fwPosArr },
          uFwCol: { value: fwColArr },
          uFwInt: { value: fwIntArr }
        }
      });
      buildingMats.push(mat);
      return mat;
    }
    var wallMats = [
      makeBuildingMat(textures.facadeA.diff, 0x8e96a6, 0.0),
      makeBuildingMat(textures.facadeB.diff, 0x968e84, 0.0),
      makeBuildingMat(textures.facadeC.diff, 0x868f9c, 0.0),
      makeBuildingMat(textures.facadeD.diff, 0x929aa8, 0.0)
    ];
    var roofTileMats = [
      makeBuildingMat(textures.roof, 0x242d40, 0.07),
      makeBuildingMat(textures.roof, 0x322926, 0.06),
      makeBuildingMat(textures.roof, 0x1e2e38, 0.08)
    ];
    var flatRoofMat = makeBuildingMat(null, 0x181d29, 0.0);
    var eaveMat = makeBuildingMat(null, 0x11151e, 0.02);
    var detailMetalMat = makeBuildingMat(null, 0x202634, 0.05);
    var pineMat = new THREE.MeshLambertMaterial({ color: 0x0c1418 });
    var toriiGlowMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffb870,
      transparent: true,
      opacity: 0.13,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var streetLampCoreMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffe2b0,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var streetLampHaloMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffb562,
      transparent: true,
      opacity: 0.13,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var porchGlowMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffbe74,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    // 统一自然日式居家暖光色温（2500K–3100K 温润暖黄/和纸米黄，避免过曝发白刺眼）
    var HOME_LIGHT_TINTS = [
      new THREE.Color(0xffcf88),
      new THREE.Color(0xffbe70),
      new THREE.Color(0xffe0aa),
      new THREE.Color(0xf2b972)
    ];
    var winFrameMat = makeBuildingMat(null, 0x11151f, 0.02);
    var winSillMat = makeBuildingMat(null, 0x1e2432, 0.04);
    var winFrameUnitGeo = new THREE.BoxGeometry(1, 1, 1);
    var townWindows = [];
    var pendingWindowMarkers = [];
    var windowBatchMat = null;
    var winLitAttr = null;
    var winLitArray = null;
    var townGlowAlphaAttr = null;
    var townGlowAlphaArray = null;

    function addHouseWindows(house, bw, bh, bd, styleIdx, isFrontRow, xOff, zOff) {
      // H4 真实远距微光窗尺：更细腻的楼层与开间密度，呈现真实万家灯火感
      var floorH = styleIdx === 3 ? 2.05 : 2.12;
      var floors = clamp(Math.floor((bh - 0.45) / floorH), 1, 6);
      var winW = styleIdx === 3 ? 0.88 : (styleIdx === 2 ? 0.94 : (styleIdx === 1 ? 0.62 : 0.82));
      var winH = styleIdx === 3 ? 0.72 : (styleIdx === 2 ? 0.68 : (styleIdx === 1 ? 0.56 : 0.64));
      var cols = clamp(Math.floor((bw - 0.75) / (winW + 0.56)), 1, 6);
      var frontZ = zOff + bd * 0.5;
      var usableH = bh - 0.65;
      var stepY = usableH / floors;
      var spacingX = bw / (cols + 1);

      for (var fl = 0; fl < floors; fl++) {
        var wy = 0.40 + (fl + 0.52) * stepY;
        if (wy + winH * 0.5 > bh - 0.24) continue;
        var curH = (fl === 0 && styleIdx !== 1) ? Math.min(winH * 1.12, stepY * 0.66) : winH;

        if (styleIdx === 3 && fl > 0 && isFrontRow) {
          var balc = new THREE.Mesh(winFrameUnitGeo, winSillMat);
          balc.scale.set(bw * 0.88, 0.12, 0.30);
          balc.position.set(xOff, wy - curH * 0.5 - 0.10, frontZ + 0.14);
          house.add(balc);
        }

        for (var ci3 = 0; ci3 < cols; ci3++) {
          if (cols >= 3 && rand() < 0.18) continue;
          var wx = xOff - bw * 0.5 + spacingX * (ci3 + 1);

          var frame = new THREE.Mesh(winFrameUnitGeo, winFrameMat);
          frame.scale.set(winW + 0.10, curH + 0.08, 0.10);
          frame.position.set(wx, wy, frontZ + 0.025);
          house.add(frame);

          if (isFrontRow) {
            var sill = new THREE.Mesh(winFrameUnitGeo, winSillMat);
            sill.scale.set(winW + 0.18, 0.07, 0.16);
            sill.position.set(wx, wy - curH * 0.5 - 0.05, frontZ + 0.07);
            house.add(sill);
          }

          var tint = HOME_LIGHT_TINTS[Math.floor(rand() * HOME_LIGHT_TINTS.length)].clone();
          tint.offsetHSL((rand() - 0.5) * 0.015, (rand() - 0.5) * 0.06, (rand() - 0.5) * 0.06);
          var initLit = rand() < (fl === 0 ? 0.40 : 0.30) ? 1.0 : 0.0;
          var winSeed = rand();

          // 记录轻量锚点，建完街区后一次性合批为 1 个 Draw Call（100% 无损原光追视差与窗格）
          var winMarker = new THREE.Object3D();
          winMarker.position.set(wx, wy, frontZ + 0.095);
          house.add(winMarker);
          pendingWindowMarkers.push({
            obj: winMarker,
            winW: winW,
            curH: curH,
            tint: tint,
            styleIdx: styleIdx,
            initLit: initLit,
            winSeed: winSeed,
            isFrontRow: isFrontRow,
            nextToggle: 10.0 + rand() * 78.0,
            phase: rand() * Math.PI * 2.0
          });
        }
      }
    }

    var roofUnitGeos = [
      buildKirizumaRoofGeometry(1.0, 0.36, 1.0),
      buildKirizumaRoofGeometry(1.0, 0.44, 1.0),
      buildYosemuneRoofGeometry(1.0, 0.34, 1.0),
      buildYosemuneRoofGeometry(1.0, 0.42, 1.0),
      buildKatanagareRoofGeometry(1.0, 0.34, 1.0)
    ];
    var unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    var unitCylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);
    var acUnitMat = makeBuildingMat(null, 0x2f3646, 0.04);
    var gardenWallMat = makeBuildingMat(null, 0x252b38, 0.0);
    var powerWireMat = new THREE.LineBasicMaterial({
      color: 0x101622,
      transparent: true,
      opacity: 0.34
    });
    function addYagiAntenna(parent, x, y, z, yaw) {
      var ant = new THREE.Group();
      var mast = new THREE.Mesh(unitCylGeo, detailMetalMat);
      mast.scale.set(0.04, 1.55, 0.04);
      mast.position.y = 0.77;
      ant.add(mast);
      var boom = new THREE.Mesh(unitBoxGeo, detailMetalMat);
      boom.scale.set(0.95, 0.03, 0.03);
      boom.position.set(0.05, 1.38, 0);
      ant.add(boom);
      for (var ae = -2; ae <= 2; ae++) {
        var el = new THREE.Mesh(unitBoxGeo, detailMetalMat);
        var elLen = 0.56 - Math.abs(ae) * 0.07;
        el.scale.set(0.024, 0.024, elLen);
        el.position.set(ae * 0.19, 1.38, 0);
        ant.add(el);
      }
      ant.position.set(x, y, z);
      ant.rotation.y = yaw;
      parent.add(ant);
    }

    var townGroup = new THREE.Group();

    // 柔和夜色连绵林带材质（纯柔和透明混合 + 沉稳松黛色，自然融入山麓薄雾，无硬切纸片感）
    var treelineMat = new THREE.MeshBasicMaterial({
      map: textures.treelineT5,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      side: THREE.DoubleSide,
      color: 0x121b29,
      fog: true
    });
    var treelineBackMat = new THREE.MeshBasicMaterial({
      map: textures.treelineT5,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      side: THREE.DoubleSide,
      color: 0x172234,
      fog: true
    });
    var beaconRedMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xff463c,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var treelineGeo = new THREE.PlaneGeometry(1.0, 1.0);

    // 连续起伏的远山脚夜色林带（退居前排民居之后，不穿插切割前排屋顶，自然衔接山麓薄雾）
    for (var ta = -BAY_SPAN + 0.04; ta <= BAY_SPAN - 0.04; ta += 0.072) {
      var trF = BAY_RADIUS + 11.4 + (rand() - 0.5) * 3.0;
      var tw = 11.0 + rand() * 5.8;
      var th = 4.2 + rand() * 2.8;
      var tMesh = new THREE.Mesh(treelineGeo, treelineMat);
      tMesh.scale.set(tw, th, 1);
      tMesh.position.set(Math.sin(ta) * trF, 1.30 + th * 0.46, BAY_CENTER_Z - Math.cos(ta) * trF);
      tMesh.rotation.y = -ta;
      townGroup.add(tMesh);

      if (rand() < 0.78) {
        var trB = BAY_RADIUS + 22.8 + (rand() - 0.5) * 4.8;
        var twB = 14.5 + rand() * 7.5;
        var thB = 6.0 + rand() * 3.8;
        var tMeshB = new THREE.Mesh(treelineGeo, treelineBackMat);
        tMeshB.scale.set(twB, thB, 1);
        tMeshB.position.set(Math.sin(ta + 0.03) * trB, 1.40 + thB * 0.46, BAY_CENTER_Z - Math.cos(ta + 0.03) * trB);
        tMeshB.rotation.y = -(ta + 0.03);
        townGroup.add(tMeshB);
      }
    }

    // H4 紧凑连绵日式滨河街区天际线（三排高密度错落屋顶海 + 细密万家灯火 + 高楼红点警示灯）
    for (var row = 0; row < 3; row++) {
      var rBase = row === 0 ? (BAY_RADIUS + 5.8) : (row === 1 ? (BAY_RADIUS + 14.5) : (BAY_RADIUS + 24.5));
      var angStep = row === 0 ? 0.062 : (row === 1 ? 0.068 : 0.078);
      var houseIdx = 0;
      for (var ang = -BAY_SPAN + 0.04; ang <= BAY_SPAN - 0.04; ang += angStep * (0.74 + rand() * 0.44)) {
        var rJitter = rBase + (rand() - 0.5) * 3.8;
        var bx = Math.sin(ang) * rJitter;
        var bz = BAY_CENTER_Z - Math.cos(ang) * rJitter;

        // 留出少量林带空隙，让 T5 连绵雾感林带自然穿梭于紧凑日式街区间
        if (rand() < (row === 0 ? 0.09 : 0.14)) {
          continue;
        }

        var styleRoll = rand();
        var styleIdx = row === 2
          ? (styleRoll < 0.65 ? 3 : 0)
          : (styleRoll < 0.34 ? 0 : (styleRoll < 0.52 ? 1 : (styleRoll < 0.72 ? 2 : 3)));
        var bw = styleIdx === 3 ? (5.2 + rand() * 4.4) : (styleIdx === 1 ? (3.6 + rand() * 2.2) : (4.2 + rand() * 3.6));
        var bh = styleIdx === 3
          ? ((row === 0 ? 6.4 : (row === 1 ? 9.8 : 13.5)) + rand() * 5.2)
          : ((row === 0 ? 3.5 : (row === 1 ? 5.4 : 7.6)) + rand() * (row === 0 ? 2.8 : 4.2));
        var bd = styleIdx === 1 ? (3.8 + rand() * 1.6) : (4.4 + rand() * 2.6);

        var house = new THREE.Group();
        var sideSign = rand() > 0.5 ? 1 : -1;

        if (styleIdx === 3) {
          // ---- 日式写实滨河公寓 / 杂居楼（多体块退台 + 柱墩开间 + 阳台隔断/空调机 + 外置逃生梯 + 屋顶设施） ----
          var body = new THREE.Mesh(unitBoxGeo, wallMats[styleIdx]);
          body.scale.set(bw, bh, bd);
          body.position.y = bh * 0.5;
          house.add(body);

          addHouseWindows(house, bw, bh, bd, styleIdx, row === 0, 0, 0);

          // 1) 65% 概率拼接 L 型/退台副楼翼，彻底打破单一火柴盒积木感
          if (rand() < 0.65) {
            var wingW = bw * (0.38 + rand() * 0.22);
            var wingH = bh * (0.58 + rand() * 0.26);
            var wingD = bd * (0.76 + rand() * 0.22);
            var wingX = sideSign * (bw * 0.5 + wingW * 0.42);
            var wingZ = (rand() - 0.5) * bd * 0.24;
            var wingBody = new THREE.Mesh(unitBoxGeo, wallMats[houseIdx % 3 === 0 ? 0 : 3]);
            wingBody.scale.set(wingW, wingH, wingD);
            wingBody.position.set(wingX, wingH * 0.5, wingZ);
            house.add(wingBody);
            var wingPara = new THREE.Mesh(unitBoxGeo, flatRoofMat);
            wingPara.scale.set(wingW + 0.20, 0.34, wingD + 0.20);
            wingPara.position.set(wingX, wingH + 0.14, wingZ);
            house.add(wingPara);
            addHouseWindows(house, wingW, wingH, wingD, 3, row === 0, wingX, wingZ);
          }

          // 2) 外立面竖向结构柱墩（Pilaster）划分建筑开间
          var pilCount = bw > 7.2 ? 3 : 2;
          for (var pc = 0; pc < pilCount; pc++) {
            var pilX = -bw * 0.48 + (bw * 0.96) * (pc / (pilCount - 1));
            var pil = new THREE.Mesh(unitBoxGeo, flatRoofMat);
            pil.scale.set(0.24, bh, 0.18);
            pil.position.set(pilX, bh * 0.5, bd * 0.5 + 0.05);
            house.add(pil);
          }

          // 3) 逐层深凹阳台板 + 栏杆 + 户间隔断板（隔て板） + 小巧空调室外机
          var balcFloors = Math.max(2, Math.floor(bh / 2.45));
          for (var bf = 1; bf < balcFloors; bf++) {
            var by = bf * (bh / balcFloors);
            var balcSlab = new THREE.Mesh(unitBoxGeo, flatRoofMat);
            balcSlab.scale.set(bw * 0.92, 0.20, 0.54);
            balcSlab.position.set(0, by, bd * 0.5 + 0.22);
            house.add(balcSlab);
            var balcRail = new THREE.Mesh(unitBoxGeo, detailMetalMat);
            balcRail.scale.set(bw * 0.90, 0.46, 0.10);
            balcRail.position.set(0, by + 0.30, bd * 0.5 + 0.44);
            house.add(balcRail);
            // 阳台户间隔断板
            var divX = (bf % 2 === 0 ? 0.18 : -0.18) * bw;
            var divider = new THREE.Mesh(unitBoxGeo, flatRoofMat);
            divider.scale.set(0.08, 0.95, 0.44);
            divider.position.set(divX, by + 0.52, bd * 0.5 + 0.22);
            house.add(divider);
            // 偶发空调室外机
            if (row <= 1 && rand() > 0.48) {
              var ac = new THREE.Mesh(unitBoxGeo, acUnitMat);
              ac.scale.set(0.42, 0.34, 0.22);
              ac.position.set(divX + (divX > 0 ? -0.36 : 0.36), by + 0.26, bd * 0.5 + 0.24);
              house.add(ac);
            }
          }

          // 4) 一楼门厅/商店出挑雨篷（エントランス庇）
          if (row <= 1) {
            var canopy = new THREE.Mesh(unitBoxGeo, eaveMat);
            canopy.scale.set(bw * 0.62, 0.16, 0.72);
            canopy.position.set(-sideSign * bw * 0.12, 2.25, bd * 0.5 + 0.34);
            house.add(canopy);
          }

          // 5) 侧立面日式外置钢铁逃生楼梯（外階段）+ 垂直管道
          var pipeCol = new THREE.Mesh(unitBoxGeo, detailMetalMat);
          pipeCol.scale.set(0.14, bh * 0.94, 0.14);
          pipeCol.position.set(-sideSign * (bw * 0.5 + 0.06), bh * 0.47, bd * 0.34);
          house.add(pipeCol);
          if (bh > 8.0 && rand() > 0.45) {
            var stairX = -sideSign * (bw * 0.5 + 0.42);
            var sP1 = new THREE.Mesh(unitBoxGeo, detailMetalMat);
            sP1.scale.set(0.08, bh * 0.88, 0.08);
            sP1.position.set(stairX - sideSign * 0.28, bh * 0.44, -bd * 0.18);
            house.add(sP1);
            for (var sf = 1; sf < balcFloors; sf++) {
              var sy = sf * (bh / balcFloors);
              var landing = new THREE.Mesh(unitBoxGeo, detailMetalMat);
              landing.scale.set(0.76, 0.10, 1.05);
              landing.position.set(stairX, sy, -bd * 0.12);
              house.add(landing);
            }
          }

          // 6) 屋顶女儿墙 + 护栏立柱 + 楼梯间塔屋 + 架空受水槽 + 八木鱼骨天线
          var parapet = new THREE.Mesh(unitBoxGeo, flatRoofMat);
          parapet.scale.set(bw + 0.26, 0.42, bd + 0.26);
          parapet.position.y = bh + 0.17;
          house.add(parapet);
          var railTop = new THREE.Mesh(unitBoxGeo, detailMetalMat);
          railTop.scale.set(bw + 0.12, 0.06, 0.06);
          railTop.position.set(0, bh + 0.76, bd * 0.5 + 0.04);
          house.add(railTop);
          for (var rp = -2; rp <= 2; rp++) {
            var post = new THREE.Mesh(unitBoxGeo, detailMetalMat);
            post.scale.set(0.05, 0.40, 0.05);
            post.position.set(rp * (bw * 0.22), bh + 0.56, bd * 0.5 + 0.04);
            house.add(post);
          }
          if (rand() > 0.18) {
            var px = (rand() - 0.5) * bw * 0.34;
            var pz = (rand() - 0.5) * bd * 0.22;
            var pentH = 1.25 + rand() * 0.60;
            var pent = new THREE.Mesh(unitBoxGeo, flatRoofMat);
            pent.scale.set(bw * 0.34, pentH, bd * 0.34);
            pent.position.set(px, bh + 0.28 + pentH * 0.5, pz);
            house.add(pent);
            if (rand() > 0.32) {
              var tank = new THREE.Mesh(unitCylGeo, acUnitMat);
              tank.scale.set(0.88, 0.92, 0.88);
              tank.position.set(-px * 0.72, bh + 0.96, pz * 0.4);
              house.add(tank);
              var tankLeg = new THREE.Mesh(unitBoxGeo, detailMetalMat);
              tankLeg.scale.set(0.62, 0.32, 0.62);
              tankLeg.position.set(-px * 0.72, bh + 0.44, pz * 0.4);
              house.add(tankLeg);
            }
            if (rand() > 0.38) {
              addYagiAntenna(house, px + 0.35, bh + 0.28 + pentH, pz, rand() * Math.PI);
            }
          }
          // 高层公寓屋顶微弱红色航空障碍警示灯
          if (bh > 11.2 && rand() < 0.58) {
            var bSp = new THREE.Sprite(beaconRedMat);
            bSp.position.set(0, bh + 1.55, 0);
            bSp.scale.set(0.92, 0.92, 1);
            house.add(bSp);
          }
        } else {
          // ---- 日式写实一户建 / 町屋 / 滨河民居（二层错层退台下屋 + 玄关门廊 + 多坡屋顶 + 鬼瓦/落水管/八木天线） ----
          var hasSetback = (bh > 4.2 && rand() < 0.62);
          var f1H = hasSetback ? bh * 0.48 : bh;
          var f2W = hasSetback ? bw * (0.68 + rand() * 0.14) : bw;
          var f2D = hasSetback ? bd * (0.76 + rand() * 0.12) : bd;
          var f2X = hasSetback ? sideSign * (bw - f2W) * 0.42 : 0;
          var f2Z = hasSetback ? -(bd - f2D) * 0.35 : 0;

          if (hasSetback) {
            // 一楼宽基座体块
            var baseBody = new THREE.Mesh(unitBoxGeo, wallMats[styleIdx]);
            baseBody.scale.set(bw, f1H, bd);
            baseBody.position.y = f1H * 0.5;
            house.add(baseBody);
            addHouseWindows(house, bw, f1H, bd, styleIdx, row === 0, 0, 0);

            // 一楼伸出的日式下屋斜坡雨棚（单坡瓦檐）
            var shitaRoof = new THREE.Mesh(roofUnitGeos[4], roofTileMats[(houseIdx + 1) % roofTileMats.length]);
            shitaRoof.scale.set(bw * 1.06, 0.55, bd * 1.08);
            shitaRoof.position.set(0, f1H - 0.04, 0);
            house.add(shitaRoof);

            // 二楼错层退台主体
            var upperH = bh - f1H;
            var upperBody = new THREE.Mesh(unitBoxGeo, wallMats[styleIdx]);
            upperBody.scale.set(f2W, upperH, f2D);
            upperBody.position.set(f2X, f1H + upperH * 0.5, f2Z);
            house.add(upperBody);
            // 二楼窗户（抬升到 f1H 之上）
            var upperWinGroup = new THREE.Group();
            upperWinGroup.position.set(0, f1H, 0);
            addHouseWindows(upperWinGroup, f2W, upperH, f2D, styleIdx, row === 0, f2X, f2Z);
            house.add(upperWinGroup);
          } else {
            var body2 = new THREE.Mesh(unitBoxGeo, wallMats[styleIdx]);
            body2.scale.set(bw, bh, bd);
            body2.position.y = bh * 0.5;
            house.add(body2);
            addHouseWindows(house, bw, bh, bd, styleIdx, row === 0, 0, 0);

            var lowerEave = new THREE.Mesh(unitBoxGeo, eaveMat);
            lowerEave.scale.set(bw + 0.68, 0.22, bd + 0.88);
            lowerEave.position.y = bh * 0.48;
            house.add(lowerEave);
          }

          // 一楼侧面或正面附建玄关门廊 / 偏房小体块（玄関ポーチ）
          if (rand() < 0.60) {
            var annexW = 1.45 + rand() * 0.85;
            var annexH = Math.min(2.35, f1H * 0.92);
            var annexD = 1.15 + rand() * 0.55;
            var annexX = -sideSign * (bw * 0.5 + annexW * 0.36);
            var annexZ = bd * 0.16;
            var annex = new THREE.Mesh(unitBoxGeo, wallMats[(styleIdx + 1) % 3]);
            annex.scale.set(annexW, annexH, annexD);
            annex.position.set(annexX, annexH * 0.5, annexZ);
            house.add(annex);
            var annexRoof = new THREE.Mesh(roofUnitGeos[4], roofTileMats[houseIdx % roofTileMats.length]);
            annexRoof.scale.set(annexW * 1.16, 0.46, annexD * 1.16);
            annexRoof.position.set(annexX, annexH - 0.04, annexZ);
            if (sideSign < 0) annexRoof.rotation.y = Math.PI;
            house.add(annexRoof);
          }

          // 主屋顶檐口（带深出檐）
          var topEave = new THREE.Mesh(unitBoxGeo, eaveMat);
          topEave.scale.set(f2W + 0.58, 0.18, f2D + 0.68);
          topEave.position.set(f2X, bh - 0.06, f2Z);
          house.add(topEave);

          // 二层挑出晒台 / 木栏杆（ベランダ）
          if (bh > 4.2 && rand() > 0.38) {
            var verFloor = new THREE.Mesh(unitBoxGeo, eaveMat);
            verFloor.scale.set(f2W * 0.68, 0.12, 0.48);
            verFloor.position.set(f2X, f1H + 0.08, f2Z + f2D * 0.5 + 0.22);
            house.add(verFloor);
            var verRail = new THREE.Mesh(unitBoxGeo, detailMetalMat);
            verRail.scale.set(f2W * 0.66, 0.46, 0.07);
            verRail.position.set(f2X, f1H + 0.34, f2Z + f2D * 0.5 + 0.42);
            house.add(verRail);
          }

          // 竖向金属雨落水管（竪樋）
          var downspout = new THREE.Mesh(unitCylGeo, detailMetalMat);
          downspout.scale.set(0.09, bh * 0.96, 0.09);
          downspout.position.set(f2X + sideSign * (f2W * 0.5 + 0.05), bh * 0.48, f2Z + f2D * 0.5 + 0.04);
          house.add(downspout);

          // 前排部分民居门口细小暖色玄关灯 + 日式混凝土低矮围墙（ブロック塀）
          if (row === 0 && rand() > 0.52) {
            var porchSp = new THREE.Sprite(porchGlowMat);
            porchSp.position.set((rand() - 0.5) * bw * 0.45, 1.15, bd * 0.5 + 0.22);
            porchSp.scale.set(0.44, 0.44, 1);
            house.add(porchSp);
          }
          if (row === 0 && rand() > 0.45) {
            var gWall = new THREE.Mesh(unitBoxGeo, gardenWallMat);
            gWall.scale.set(bw * (0.72 + rand() * 0.35), 0.78, 0.18);
            gWall.position.set((rand() - 0.5) * 0.5, 0.39, bd * 0.5 + 0.85);
            house.add(gWall);
          }

          // 混合切妻（人字顶）、寄栋（四坡顶）与片流（日式现代单坡斜顶）
          var isKatanagare = (styleIdx === 0 && rand() < 0.34);
          var roofIdx = isKatanagare ? 4 : (styleIdx === 2 ? (2 + (houseIdx % 2)) : (houseIdx % 4));
          var roof = new THREE.Mesh(roofUnitGeos[roofIdx], roofTileMats[houseIdx % roofTileMats.length]);
          var rot90 = (roofIdx < 2 && rand() > 0.55);
          var roofH = isKatanagare
            ? (f2W * 0.62 * 0.34)
            : ((rot90 ? f2D : f2W) * 0.66 * (roofIdx % 2 === 0 ? 0.35 : 0.43));
          if (isKatanagare) {
            roof.scale.set(f2W, f2W * 0.62, f2D);
            if (sideSign < 0) roof.rotation.y = Math.PI;
          } else if (rot90) {
            roof.rotation.y = Math.PI * 0.5;
            roof.scale.set(f2D, f2D * 0.66, f2W);
          } else {
            roof.scale.set(f2W, f2W * 0.66, f2D);
          }
          roof.position.set(f2X, bh - 0.05, f2Z);
          house.add(roof);

          if (!isKatanagare) {
            var ridgeLen = rot90 ? (f2W * 1.12) : (roofIdx < 2 ? f2D * 1.14 : f2W * 0.32);
            var ridgeCap = new THREE.Mesh(unitBoxGeo, eaveMat);
            ridgeCap.scale.set(rot90 ? ridgeLen : 0.22, 0.20, rot90 ? 0.22 : ridgeLen);
            ridgeCap.position.set(f2X, bh + roofH - 0.02, f2Z);
            house.add(ridgeCap);

            // 屋脊两端鬼瓦（Onigawara）轮廓点缀
            var oniL = new THREE.Mesh(unitBoxGeo, eaveMat);
            var oniR = new THREE.Mesh(unitBoxGeo, eaveMat);
            oniL.scale.set(0.28, 0.34, 0.28);
            oniR.scale.set(0.28, 0.34, 0.28);
            if (rot90) {
              oniL.position.set(f2X - ridgeLen * 0.5, bh + roofH + 0.04, f2Z);
              oniR.position.set(f2X + ridgeLen * 0.5, bh + roofH + 0.04, f2Z);
            } else {
              oniL.position.set(f2X, bh + roofH + 0.04, f2Z - ridgeLen * 0.5);
              oniR.position.set(f2X, bh + roofH + 0.04, f2Z + ridgeLen * 0.5);
            }
            house.add(oniL, oniR);
          }

          // 日式屋顶标志性八木鱼骨电视天线（约 45% 民居带有）
          if (rand() < 0.45) {
            addYagiAntenna(house, f2X + sideSign * f2W * 0.22, bh + roofH * 0.72, f2Z, rand() * Math.PI);
          }
        }

        house.position.set(bx, 1.4, bz);
        house.rotation.y = -ang + (rand() - 0.5) * 0.08;
        townGroup.add(house);
        houseIdx++;
      }
    }

    // 远岸精致滨河路灯杆（带灯罩与向下暖光晕） + 日式电线杆与垂坠架空电线
    var streetPoleGeo = new THREE.CylinderGeometry(0.045, 0.065, 2.85, 6);
    var streetArmGeo = new THREE.BoxGeometry(0.42, 0.045, 0.045);
    var streetHoodGeo = new THREE.BoxGeometry(0.18, 0.06, 0.28);
    var utilPoleGeo = new THREE.CylinderGeometry(0.055, 0.085, 6.2, 6);
    var utilCrossGeo = new THREE.BoxGeometry(1.22, 0.055, 0.055);
    var utilPoleTops = [];
    var lampIdx = 0;
    for (var la = -BAY_SPAN + 0.10; la <= BAY_SPAN - 0.10; la += 0.21) {
      var lr = BAY_RADIUS + 1.5;
      var lx = Math.sin(la) * lr;
      var lz = BAY_CENTER_Z - Math.cos(la) * lr;
      var lampGroup = new THREE.Group();
      var pole = new THREE.Mesh(streetPoleGeo, detailMetalMat);
      pole.position.y = 1.42;
      lampGroup.add(pole);
      var arm = new THREE.Mesh(streetArmGeo, detailMetalMat);
      arm.position.set(0, 2.82, 0.18);
      arm.rotation.y = Math.PI * 0.5;
      lampGroup.add(arm);
      var hood = new THREE.Mesh(streetHoodGeo, detailMetalMat);
      hood.position.set(0, 2.84, 0.36);
      lampGroup.add(hood);
      var bulbCore = new THREE.Sprite(streetLampCoreMat);
      bulbCore.position.set(0, 2.75, 0.36);
      bulbCore.scale.set(0.34, 0.30, 1);
      lampGroup.add(bulbCore);
      var bulbHalo = new THREE.Sprite(streetLampHaloMat);
      bulbHalo.position.set(0, 2.25, 0.36);
      bulbHalo.scale.set(1.75, 1.35, 1);
      lampGroup.add(bulbHalo);
      lampGroup.position.set(lx, 1.35, lz);
      lampGroup.rotation.y = -la;
      townGroup.add(lampGroup);

      // 每隔一段点缀一根细长日式电线杆（带双横担与柱上变压器圆筒）并记录顶端坐标拉设架空电线
      if (lampIdx % 2 === 1) {
        var ua = la + 0.095;
        var ur = BAY_RADIUS + 3.4;
        var ux = Math.sin(ua) * ur;
        var uz = BAY_CENTER_Z - Math.cos(ua) * ur;
        var uGroup = new THREE.Group();
        var uPole = new THREE.Mesh(utilPoleGeo, detailMetalMat);
        uPole.position.y = 3.1;
        uGroup.add(uPole);
        var uCross1 = new THREE.Mesh(utilCrossGeo, detailMetalMat);
        uCross1.position.set(0, 5.85, 0);
        var uCross2 = new THREE.Mesh(utilCrossGeo, detailMetalMat);
        uCross2.position.set(0, 5.25, 0);
        uCross2.scale.x = 0.80;
        uGroup.add(uCross1, uCross2);
        // 日式电线杆标志性柱上灰色小变压器圆筒
        if (lampIdx % 4 === 1) {
          var xform = new THREE.Mesh(unitCylGeo, acUnitMat);
          xform.scale.set(0.28, 0.54, 0.28);
          xform.position.set(0.20, 4.55, 0);
          uGroup.add(xform);
        }
        uGroup.position.set(ux, 1.35, uz);
        uGroup.rotation.y = -ua;
        townGroup.add(uGroup);
        utilPoleTops.push(new THREE.Vector3(ux, 1.35 + 5.85, uz));
      }
      lampIdx++;
    }
    // 沿着电线杆拉设 2 条纤细自然垂坠的日式架空电线（悬链线弧度）
    for (var upi = 0; upi < utilPoleTops.length - 1; upi++) {
      var pA = utilPoleTops[upi];
      var pB = utilPoleTops[upi + 1];
      for (var strand = 0; strand < 2; strand++) {
        var wirePts = [];
        var yOffW = strand === 0 ? 0.0 : -0.55;
        var sag = strand === 0 ? 0.65 : 0.85;
        for (var ws = 0; ws <= 10; ws++) {
          var wt = ws / 10;
          var wx = lerp(pA.x, pB.x, wt);
          var wz = lerp(pA.z, pB.z, wt);
          var wy = lerp(pA.y, pB.y, wt) + yOffW - Math.sin(wt * Math.PI) * sag;
          wirePts.push(new THREE.Vector3(wx, wy, wz));
        }
        var wireGeo = new THREE.BufferGeometry().setFromPoints(wirePts);
        townGroup.add(new THREE.Line(wireGeo, powerWireMat));
      }
    }

    var toriiGroup = new THREE.Group();
    var toriiMat = makeBuildingMat(null, 0x4b1b1b, 0.16);
    var tPillarGeo = new THREE.CylinderGeometry(0.22, 0.28, 5.2, 8);
    var tPillarL = new THREE.Mesh(tPillarGeo, toriiMat);
    tPillarL.position.set(-1.9, 2.6, 0);
    var tPillarR = new THREE.Mesh(tPillarGeo, toriiMat);
    tPillarR.position.set(1.9, 2.6, 0);
    var tKasagi = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.42, 0.52), toriiMat);
    tKasagi.position.set(0, 5.15, 0);
    var tNuki = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.28, 0.34), toriiMat);
    tNuki.position.set(0, 4.15, 0);
    var tGlow = new THREE.Sprite(toriiGlowMat);
    tGlow.position.set(0, 2.8, 0.5);
    tGlow.scale.set(2.1, 2.1, 1);
    toriiGroup.add(tPillarL, tPillarR, tKasagi, tNuki, tGlow);
    var toriiAng = -0.34;
    var toriiR = BAY_RADIUS + 26.0;
    toriiGroup.position.set(Math.sin(toriiAng) * toriiR, 6.2, BAY_CENTER_Z - Math.cos(toriiAng) * toriiR);
    toriiGroup.rotation.y = -toriiAng;
    townGroup.add(toriiGroup);

    var bridgeGroup = new THREE.Group();
    var bridgeMat = new THREE.MeshLambertMaterial({ color: 0x101622 });
    var bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(66, 0.7, 2.4), bridgeMat);
    bridgeDeck.position.y = 4.2;
    bridgeGroup.add(bridgeDeck);
    for (var bp = -28; bp <= 28; bp += 14) {
      var bPier = new THREE.Mesh(new THREE.BoxGeometry(1.1, 5.0, 2.2), bridgeMat);
      bPier.position.set(bp, 1.8, 0);
      bridgeGroup.add(bPier);
    }
    var bridgeLampMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffd292,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    for (var blp = -30; blp <= 30; blp += 6) {
      var bLamp = new THREE.Sprite(bridgeLampMat);
      bLamp.position.set(blp, 5.2, 0);
      bLamp.scale.set(1.6, 1.6, 1);
      bridgeGroup.add(bLamp);
    }
    bridgeGroup.position.set(-56, 0, -54);
    bridgeGroup.rotation.y = 0.58;
    townGroup.add(bridgeGroup);

    // 无损合批优化：将对岸 8,000+ 静态部件按材质合批、1,900+ 窗户合批为 1 次绘制、500+ 灯光光晕合批为 1 次绘制、16 条架空电线合批为 1 次绘制
    (function optimizeTownGroup() {
      townGroup.updateMatrixWorld(true);

      var matBuckets = new Map();
      var glowSpecs = [];
      var wireSegPositions = [];

      var tmpPos = new THREE.Vector3();
      var tmpNorm = new THREE.Vector3();
      var tmpScale = new THREE.Vector3();
      var tmpQuat = new THREE.Quaternion();
      var tmpNormMat = new THREE.Matrix3();

      townGroup.traverse(function (obj) {
        if (obj.isMesh && obj.geometry && obj.material) {
          var bucket = matBuckets.get(obj.material);
          if (!bucket) {
            bucket = [];
            matBuckets.set(obj.material, bucket);
          }
          bucket.push(obj);
        } else if (obj.isSprite && obj.material) {
          obj.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale);
          var c = obj.material.color || new THREE.Color(0xffffff);
          glowSpecs.push({
            x: tmpPos.x, y: tmpPos.y, z: tmpPos.z,
            w: tmpScale.x, h: tmpScale.y,
            r: c.r, g: c.g, b: c.b,
            alpha: obj.material.opacity !== undefined ? obj.material.opacity : 1.0
          });
        } else if (obj.isLine && obj.geometry) {
          var lp = obj.geometry.attributes.position;
          if (lp && lp.count >= 2) {
            for (var li = 0; li < lp.count - 1; li++) {
              tmpPos.fromBufferAttribute(lp, li).applyMatrix4(obj.matrixWorld);
              wireSegPositions.push(tmpPos.x, tmpPos.y, tmpPos.z);
              tmpPos.fromBufferAttribute(lp, li + 1).applyMatrix4(obj.matrixWorld);
              wireSegPositions.push(tmpPos.x, tmpPos.y, tmpPos.z);
            }
          }
        }
      });

      var batchedGroup = new THREE.Group();

      // 1) 按材质合批静态建筑/屋顶/阳台/空调外机/天线/路灯杆/林带网格
      matBuckets.forEach(function (meshes, mat) {
        var totalVerts = 0;
        var totalIndices = 0;
        for (var i = 0; i < meshes.length; i++) {
          var g = meshes[i].geometry;
          var posAttr = g.attributes.position;
          if (!posAttr) continue;
          totalVerts += posAttr.count;
          totalIndices += g.index ? g.index.count : posAttr.count;
        }
        if (totalVerts === 0) return;

        var posOut = new Float32Array(totalVerts * 3);
        var normOut = new Float32Array(totalVerts * 3);
        var uvOut = new Float32Array(totalVerts * 2);
        var idxOut = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

        var vOffset = 0;
        var iOffset = 0;
        for (var mi = 0; mi < meshes.length; mi++) {
          var m = meshes[mi];
          var g2 = m.geometry;
          var pAttr = g2.attributes.position;
          if (!pAttr) continue;
          var nAttr = g2.attributes.normal;
          var uAttr = g2.attributes.uv;
          var count = pAttr.count;
          var mw = m.matrixWorld;
          tmpNormMat.getNormalMatrix(mw);
          var flipWinding = mw.determinant() < 0;

          for (var vi = 0; vi < count; vi++) {
            tmpPos.fromBufferAttribute(pAttr, vi).applyMatrix4(mw);
            var o3 = (vOffset + vi) * 3;
            posOut[o3] = tmpPos.x;
            posOut[o3 + 1] = tmpPos.y;
            posOut[o3 + 2] = tmpPos.z;
            if (nAttr) {
              tmpNorm.fromBufferAttribute(nAttr, vi).applyMatrix3(tmpNormMat).normalize();
              normOut[o3] = tmpNorm.x;
              normOut[o3 + 1] = tmpNorm.y;
              normOut[o3 + 2] = tmpNorm.z;
            } else {
              normOut[o3 + 1] = 1;
            }
            var o2 = (vOffset + vi) * 2;
            if (uAttr) {
              uvOut[o2] = uAttr.getX(vi);
              uvOut[o2 + 1] = uAttr.getY(vi);
            }
          }

          if (g2.index) {
            var idxArr = g2.index.array;
            for (var ii = 0; ii < idxArr.length; ii += 3) {
              if (flipWinding) {
                idxOut[iOffset++] = vOffset + idxArr[ii];
                idxOut[iOffset++] = vOffset + idxArr[ii + 2];
                idxOut[iOffset++] = vOffset + idxArr[ii + 1];
              } else {
                idxOut[iOffset++] = vOffset + idxArr[ii];
                idxOut[iOffset++] = vOffset + idxArr[ii + 1];
                idxOut[iOffset++] = vOffset + idxArr[ii + 2];
              }
            }
          } else {
            for (var ii2 = 0; ii2 < count; ii2 += 3) {
              if (flipWinding) {
                idxOut[iOffset++] = vOffset + ii2;
                idxOut[iOffset++] = vOffset + ii2 + 2;
                idxOut[iOffset++] = vOffset + ii2 + 1;
              } else {
                idxOut[iOffset++] = vOffset + ii2;
                idxOut[iOffset++] = vOffset + ii2 + 1;
                idxOut[iOffset++] = vOffset + ii2 + 2;
              }
            }
          }
          vOffset += count;
        }

        var mergedGeo = new THREE.BufferGeometry();
        mergedGeo.setAttribute("position", new THREE.BufferAttribute(posOut, 3));
        mergedGeo.setAttribute("normal", new THREE.BufferAttribute(normOut, 3));
        mergedGeo.setAttribute("uv", new THREE.BufferAttribute(uvOut, 2));
        mergedGeo.setIndex(new THREE.BufferAttribute(idxOut, 1));
        var mergedMesh = new THREE.Mesh(mergedGeo, mat);
        mergedMesh.frustumCulled = false;
        batchedGroup.add(mergedMesh);
      });

      // 2) 合批全部建筑窗户为 1 个 Draw Call（完整保留每扇窗独立光追视差、窗格样式与柔和开关灯动画）
      var wCount = pendingWindowMarkers.length;
      if (wCount > 0) {
        var wPos = new Float32Array(wCount * 4 * 3);
        var wNorm = new Float32Array(wCount * 4 * 3);
        var wRight = new Float32Array(wCount * 4 * 3);
        var wUp = new Float32Array(wCount * 4 * 3);
        var wUv = new Float32Array(wCount * 4 * 2);
        var wTint = new Float32Array(wCount * 4 * 3);
        var wStyleSeed = new Float32Array(wCount * 4 * 2);
        winLitArray = new Float32Array(wCount * 4);
        var wIdx = wCount * 4 > 65535 ? new Uint32Array(wCount * 6) : new Uint16Array(wCount * 6);

        var pCenter = new THREE.Vector3();
        var axisR = new THREE.Vector3();
        var axisU = new THREE.Vector3();
        var axisN = new THREE.Vector3();
        var cornerOffsets = [[-0.5, -0.5, 0, 0], [0.5, -0.5, 1, 0], [0.5, 0.5, 1, 1], [-0.5, 0.5, 0, 1]];

        for (var wi2 = 0; wi2 < wCount; wi2++) {
          var wm = pendingWindowMarkers[wi2];
          var mw2 = wm.obj.matrixWorld;
          pCenter.set(0, 0, 0).applyMatrix4(mw2);
          axisR.set(1, 0, 0).transformDirection(mw2).normalize();
          axisU.set(0, 1, 0).transformDirection(mw2).normalize();
          axisN.set(0, 0, 1).transformDirection(mw2).normalize();

          var baseV = wi2 * 4;
          for (var ci4 = 0; ci4 < 4; ci4++) {
            var co = cornerOffsets[ci4];
            var vx = pCenter.x + axisR.x * (co[0] * wm.winW) + axisU.x * (co[1] * wm.curH);
            var vy = pCenter.y + axisR.y * (co[0] * wm.winW) + axisU.y * (co[1] * wm.curH);
            var vz = pCenter.z + axisR.z * (co[0] * wm.winW) + axisU.z * (co[1] * wm.curH);
            var v3 = (baseV + ci4) * 3;
            var v2 = (baseV + ci4) * 2;
            wPos[v3] = vx; wPos[v3 + 1] = vy; wPos[v3 + 2] = vz;
            wNorm[v3] = axisN.x; wNorm[v3 + 1] = axisN.y; wNorm[v3 + 2] = axisN.z;
            wRight[v3] = axisR.x; wRight[v3 + 1] = axisR.y; wRight[v3 + 2] = axisR.z;
            wUp[v3] = axisU.x; wUp[v3 + 1] = axisU.y; wUp[v3 + 2] = axisU.z;
            wUv[v2] = co[2]; wUv[v2 + 1] = co[3];
            wTint[v3] = wm.tint.r; wTint[v3 + 1] = wm.tint.g; wTint[v3 + 2] = wm.tint.b;
            wStyleSeed[v2] = wm.styleIdx; wStyleSeed[v2 + 1] = wm.winSeed;
            winLitArray[baseV + ci4] = wm.initLit;
          }
          var i6 = wi2 * 6;
          wIdx[i6] = baseV; wIdx[i6 + 1] = baseV + 1; wIdx[i6 + 2] = baseV + 2;
          wIdx[i6 + 3] = baseV; wIdx[i6 + 4] = baseV + 2; wIdx[i6 + 5] = baseV + 3;

          var spillGlowIdx = -1;
          if (wm.isFrontRow) {
            spillGlowIdx = glowSpecs.length;
            glowSpecs.push({
              x: pCenter.x + axisN.x * 0.185 - axisU.x * 0.05,
              y: pCenter.y + axisN.y * 0.185 - axisU.y * 0.05,
              z: pCenter.z + axisN.z * 0.185 - axisU.z * 0.05,
              w: wm.winW * 1.65,
              h: wm.curH * 1.55,
              r: wm.tint.r, g: wm.tint.g, b: wm.tint.b,
              alpha: wm.initLit * 0.13
            });
          }
          townWindows.push({
            vBase: baseV,
            spillGlowIdx: spillGlowIdx,
            level: wm.initLit,
            targetLit: wm.initLit,
            nextToggle: wm.nextToggle,
            phase: wm.phase
          });
        }

        var winGeo = new THREE.BufferGeometry();
        winGeo.setAttribute("position", new THREE.BufferAttribute(wPos, 3));
        winGeo.setAttribute("normal", new THREE.BufferAttribute(wNorm, 3));
        winGeo.setAttribute("aRight", new THREE.BufferAttribute(wRight, 3));
        winGeo.setAttribute("aUp", new THREE.BufferAttribute(wUp, 3));
        winGeo.setAttribute("uv", new THREE.BufferAttribute(wUv, 2));
        winGeo.setAttribute("aTint", new THREE.BufferAttribute(wTint, 3));
        winGeo.setAttribute("aStyleSeed", new THREE.BufferAttribute(wStyleSeed, 2));
        winLitAttr = new THREE.BufferAttribute(winLitArray, 1);
        winGeo.setAttribute("aLit", winLitAttr);
        winGeo.setIndex(new THREE.BufferAttribute(wIdx, 1));

        windowBatchMat = new THREE.ShaderMaterial({
          vertexShader: WINDOW_VERT,
          fragmentShader: WINDOW_FRAG,
          uniforms: {
            uNight: { value: 1.0 },
            uMoonDir: { value: moonDir },
            uFogColor: { value: fog.color },
            uFogDensity: { value: fog.density },
            uFwPos: { value: fwPosArr },
            uFwCol: { value: fwColArr },
            uFwInt: { value: fwIntArr }
          }
        });
        var winBatchMesh = new THREE.Mesh(winGeo, windowBatchMat);
        winBatchMesh.frustumCulled = false;
        batchedGroup.add(winBatchMesh);
      }
      pendingWindowMarkers.length = 0;

      // 3) 合批所有城镇灯光光晕（路灯、玄关灯、窗光溢色、屋顶红灯、鸟居与大桥灯）为 1 个 Draw Call
      var gCount = glowSpecs.length;
      if (gCount > 0) {
        var gPos = new Float32Array(gCount * 4 * 3);
        var gOff = new Float32Array(gCount * 4 * 2);
        var gUv = new Float32Array(gCount * 4 * 2);
        var gCol = new Float32Array(gCount * 4 * 3);
        townGlowAlphaArray = new Float32Array(gCount * 4);
        var gIdx = gCount * 4 > 65535 ? new Uint32Array(gCount * 6) : new Uint16Array(gCount * 6);
        var quadCorners = [[-0.5, -0.5, 0, 0], [0.5, -0.5, 1, 0], [0.5, 0.5, 1, 1], [-0.5, 0.5, 0, 1]];

        for (var gi = 0; gi < gCount; gi++) {
          var gs = glowSpecs[gi];
          var gb = gi * 4;
          for (var qc = 0; qc < 4; qc++) {
            var q = quadCorners[qc];
            var q3 = (gb + qc) * 3;
            var q2 = (gb + qc) * 2;
            gPos[q3] = gs.x; gPos[q3 + 1] = gs.y; gPos[q3 + 2] = gs.z;
            gOff[q2] = q[0] * gs.w; gOff[q2 + 1] = q[1] * gs.h;
            gUv[q2] = q[2]; gUv[q2 + 1] = q[3];
            gCol[q3] = gs.r; gCol[q3 + 1] = gs.g; gCol[q3 + 2] = gs.b;
            townGlowAlphaArray[gb + qc] = gs.alpha;
          }
          var gi6 = gi * 6;
          gIdx[gi6] = gb; gIdx[gi6 + 1] = gb + 1; gIdx[gi6 + 2] = gb + 2;
          gIdx[gi6 + 3] = gb; gIdx[gi6 + 4] = gb + 2; gIdx[gi6 + 5] = gb + 3;
        }

        var glowGeo = new THREE.BufferGeometry();
        glowGeo.setAttribute("position", new THREE.BufferAttribute(gPos, 3));
        glowGeo.setAttribute("aOffset", new THREE.BufferAttribute(gOff, 2));
        glowGeo.setAttribute("uv", new THREE.BufferAttribute(gUv, 2));
        glowGeo.setAttribute("aColor", new THREE.BufferAttribute(gCol, 3));
        townGlowAlphaAttr = new THREE.BufferAttribute(townGlowAlphaArray, 1);
        glowGeo.setAttribute("aAlpha", townGlowAlphaAttr);
        glowGeo.setIndex(new THREE.BufferAttribute(gIdx, 1));

        var glowBatchMat = new THREE.ShaderMaterial({
          vertexShader: BILLBOARD_GLOW_VERT,
          fragmentShader: BILLBOARD_GLOW_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: {
            uMap: { value: textures.glow }
          }
        });
        var glowBatchMesh = new THREE.Mesh(glowGeo, glowBatchMat);
        glowBatchMesh.frustumCulled = false;
        batchedGroup.add(glowBatchMesh);
      }

      // 4) 合批全部垂坠架空电线为 1 个 LineSegments
      if (wireSegPositions.length > 0) {
        var wireBatchGeo = new THREE.BufferGeometry();
        wireBatchGeo.setAttribute("position", new THREE.Float32BufferAttribute(wireSegPositions, 3));
        var wireBatch = new THREE.LineSegments(wireBatchGeo, powerWireMat);
        wireBatch.frustumCulled = false;
        batchedGroup.add(wireBatch);
      }

      // 清空零碎子层级，替换为合批后的极简渲染节点
      while (townGroup.children.length > 0) {
        townGroup.remove(townGroup.children[townGroup.children.length - 1]);
      }
      while (batchedGroup.children.length > 0) {
        townGroup.add(batchedGroup.children[0]);
      }
    })();

    scene.add(townGroup);

    /* ---- 8. 远水区日式花火打上台船（发射驳船）& 漂浮水灯 ---- */
    var barges = [];
    var bargeAngles = [-0.62, -0.30, 0.0, 0.31, 0.64];
    var bargeHullMat = new THREE.MeshStandardMaterial({ color: 0x161c26, roughness: 0.86, metalness: 0.20 });
    var bargeRedLineMat = new THREE.MeshStandardMaterial({ color: 0x3e1919, roughness: 0.85, metalness: 0.10 });
    var bargeDeckMat = new THREE.MeshStandardMaterial({ color: 0x202733, roughness: 0.92, metalness: 0.08 });
    var bargeRackMat = new THREE.MeshStandardMaterial({ color: 0x241d18, roughness: 0.94, metalness: 0.05 });
    var bargeMortarMat = new THREE.MeshStandardMaterial({ color: 0x2c3442, roughness: 0.68, metalness: 0.45 });
    var bargeRailMat = new THREE.MeshStandardMaterial({ color: 0x353f52, roughness: 0.72, metalness: 0.38 });
    var bargeShelterMat = new THREE.MeshStandardMaterial({ color: 0x1d2430, roughness: 0.84, metalness: 0.16 });
    var bargeWindowMat = new THREE.MeshBasicMaterial({ color: 0xffc670 });
    var bargeHullGeo = new THREE.BoxGeometry(4.8, 0.38, 1.95);
    var bargeWaterlineGeo = new THREE.BoxGeometry(4.86, 0.12, 2.0);
    var bargeDeckGeo = new THREE.BoxGeometry(4.6, 0.08, 1.82);
    var bargeRampGeo = new THREE.BoxGeometry(0.65, 0.30, 1.82);
    var bargeGunwaleLongGeo = new THREE.BoxGeometry(4.86, 0.12, 0.10);
    var bargeGunwaleShortGeo = new THREE.BoxGeometry(0.10, 0.12, 1.98);
    var bargeRailLongGeo = new THREE.BoxGeometry(4.6, 0.05, 0.05);
    var bargePostGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.42, 6);
    var bargeRackGeo = new THREE.BoxGeometry(2.35, 0.24, 0.96);
    var bargeMortarGeo = new THREE.CylinderGeometry(0.095, 0.115, 0.76, 8);
    var bargeShelterGeo = new THREE.BoxGeometry(0.88, 0.72, 0.86);
    var bargeShelterRoofGeo = new THREE.BoxGeometry(0.98, 0.08, 0.96);
    var bargeBollardGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.18, 6);
    var bargeMastGeo = new THREE.CylinderGeometry(0.032, 0.045, 1.45, 6);
    var navPortMat = new THREE.SpriteMaterial({
      map: textures.glow, color: 0xff4438, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false
    });
    var navStbdMat = new THREE.SpriteMaterial({
      map: textures.glow, color: 0x38e890, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false
    });
    for (var bi = 0; bi < bargeAngles.length; bi++) {
      var bang = bargeAngles[bi];
      var br2 = 57.5 + (bi % 2 === 0 ? 0 : 3.2);
      var bx2 = Math.sin(bang) * br2;
      var bz2 = BAY_CENTER_Z - Math.cos(bang) * br2;

      var bg = new THREE.Group();
      // 钢制浮箱船体 + 暗红吃水防污漆线 + 甲板
      var hull = new THREE.Mesh(bargeHullGeo, bargeHullMat);
      hull.position.y = 0.14;
      bg.add(hull);
      var wline = new THREE.Mesh(bargeWaterlineGeo, bargeRedLineMat);
      wline.position.y = 0.04;
      bg.add(wline);
      var deck = new THREE.Mesh(bargeDeckGeo, bargeDeckMat);
      deck.position.y = 0.35;
      bg.add(deck);
      // 船艏/船艉斜坡收口
      var bowRamp = new THREE.Mesh(bargeRampGeo, bargeHullMat);
      bowRamp.position.set(-2.55, 0.22, 0);
      bowRamp.rotation.z = -0.34;
      bg.add(bowRamp);
      var sternRamp = new THREE.Mesh(bargeRampGeo, bargeHullMat);
      sternRamp.position.set(2.55, 0.22, 0);
      sternRamp.rotation.z = 0.34;
      bg.add(sternRamp);
      // 四周舷墙压边与安全护栏
      for (var gz = -1; gz <= 1; gz += 2) {
        var gwL = new THREE.Mesh(bargeGunwaleLongGeo, bargeRailMat);
        gwL.position.set(0, 0.39, gz * 0.94);
        bg.add(gwL);
        var railL = new THREE.Mesh(bargeRailLongGeo, bargeRailMat);
        railL.position.set(0, 0.68, gz * 0.92);
        bg.add(railL);
        for (var px = -2.1; px <= 2.11; px += 1.05) {
          var post = new THREE.Mesh(bargePostGeo, bargeRailMat);
          post.position.set(px, 0.56, gz * 0.92);
          bg.add(post);
        }
      }
      for (var gx = -1; gx <= 1; gx += 2) {
        var gwS = new THREE.Mesh(bargeGunwaleShortGeo, bargeRailMat);
        gwS.position.set(gx * 2.38, 0.39, 0);
        bg.add(gwS);
        var bollard = new THREE.Mesh(bargeBollardGeo, bargeRailMat);
        bollard.position.set(gx * 2.16, 0.47, 0.62);
        bg.add(bollard);
      }
      // 花火打上筒木钢支架 + 6门扇形交错发射炮筒
      var rack = new THREE.Mesh(bargeRackGeo, bargeRackMat);
      rack.position.set(-0.45, 0.48, 0);
      bg.add(rack);
      for (var mi = 0; mi < 6; mi++) {
        var row = mi < 3 ? -1 : 1;
        var col = (mi % 3) - 1;
        var mortar = new THREE.Mesh(bargeMortarGeo, bargeMortarMat);
        mortar.position.set(-0.45 + col * 0.68 + row * 0.14, 0.78, row * 0.24);
        mortar.rotation.z = -col * 0.14;
        mortar.rotation.x = row * 0.08;
        bg.add(mortar);
      }
      // 右侧防爆操作掩体 + 暖色小观察窗
      var shelter = new THREE.Mesh(bargeShelterGeo, bargeShelterMat);
      shelter.position.set(1.42, 0.72, -0.05);
      bg.add(shelter);
      var shelterRoof = new THREE.Mesh(bargeShelterRoofGeo, bargeRailMat);
      shelterRoof.position.set(1.42, 1.11, -0.05);
      bg.add(shelterRoof);
      var sWin = new THREE.Mesh(unitBoxGeo, bargeWindowMat);
      sWin.scale.set(0.32, 0.12, 0.04);
      sWin.position.set(1.42, 0.80, 0.39);
      bg.add(sWin);
      // 细工作灯杆 + 精致暖色桅顶工作灯（不喧宾夺主） + 左红右绿航行信号灯
      var mast = new THREE.Mesh(bargeMastGeo, bargeRailMat);
      mast.position.set(1.88, 1.08, -0.45);
      bg.add(mast);
      var beacon = new THREE.Sprite(new THREE.SpriteMaterial({
        map: textures.glow,
        color: 0xffb258,
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      beacon.position.set(1.88, 1.82, -0.45);
      beacon.scale.set(0.56, 0.56, 1);
      bg.add(beacon);
      var portLight = new THREE.Sprite(navPortMat);
      portLight.position.set(-2.36, 0.56, 0.78);
      portLight.scale.set(0.34, 0.34, 1);
      bg.add(portLight);
      var stbdLight = new THREE.Sprite(navStbdMat);
      stbdLight.position.set(2.36, 0.56, 0.78);
      stbdLight.scale.set(0.34, 0.34, 1);
      bg.add(stbdLight);

      bg.position.set(bx2, 0, bz2);
      bg.rotation.y = -bang;
      scene.add(bg);
      barges.push({ group: bg, beacon: beacon, x: bx2, z: bz2, phase: bi * 1.7 });
    }

    var riverLanterns = [];
    var toroBoxGeo = new THREE.BoxGeometry(0.28, 0.34, 0.28);
    var toroMat = new THREE.MeshBasicMaterial({ color: 0xffca7a });
    var lanternGlowMat = new THREE.SpriteMaterial({
      map: textures.glow,
      color: 0xffb866,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    for (var rl = 0; rl < 30; rl++) {
      var lg = new THREE.Group();
      var lBox = new THREE.Mesh(toroBoxGeo, toroMat);
      lBox.position.y = 0.20;
      var lHalo = new THREE.Sprite(lanternGlowMat);
      lHalo.position.y = 0.26;
      lHalo.scale.set(1.5, 1.15, 1);
      lg.add(lBox, lHalo);
      var rlx = (rand() - 0.5) * 110;
      var rlz = -46 + rand() * 38;
      lg.position.set(rlx, 0, rlz);
      scene.add(lg);
      riverLanterns.push({ group: lg, speed: 0.32 + rand() * 0.36, phase: rand() * Math.PI * 2 });
    }

    /* ---- 9. 实时 3D 物理烟花系统（10 种经典日式花火样式 + 定时大烟花高潮秀） ---- */
    var MAX_PARTICLES = 20000;
    var pPositions = new Float32Array(MAX_PARTICLES * 3);
    var pColors = new Float32Array(MAX_PARTICLES * 3);
    var pSizes = new Float32Array(MAX_PARTICLES);
    var pAlphas = new Float32Array(MAX_PARTICLES);
    var pMotions = new Float32Array(MAX_PARTICLES * 3);

    var particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute("position", new THREE.BufferAttribute(pPositions, 3));
    particleGeo.setAttribute("aColor", new THREE.BufferAttribute(pColors, 3));
    particleGeo.setAttribute("aSize", new THREE.BufferAttribute(pSizes, 1));
    particleGeo.setAttribute("aAlpha", new THREE.BufferAttribute(pAlphas, 1));
    particleGeo.setAttribute("aMotion", new THREE.BufferAttribute(pMotions, 3));

    var particleMat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT,
      fragmentShader: SPARK_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uScale: { value: 440.0 },
        uViewport: { value: new THREE.Vector2(1024, 1024) }
      }
    });
    var particlePoints = new THREE.Points(particleGeo, particleMat);
    particlePoints.frustumCulled = false;
    scene.add(particlePoints);

    var FLASH_POOL = 16;
    var flashPool = [];
    for (var fl = 0; fl < FLASH_POOL; fl++) {
      var fSp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: textures.glow,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      }));
      fSp.visible = false;
      scene.add(fSp);
      flashPool.push({ sprite: fSp, active: false, age: 0, life: 0.36, maxScale: 24 });
    }

    function spawnFlash(x, y, z, color, scaleMul) {
      var mul = scaleMul || 1.0;
      for (var i = 0; i < flashPool.length; i++) {
        var f = flashPool[i];
        if (!f.active) {
          f.active = true;
          f.age = 0;
          f.life = 0.34 + 0.14 * mul;
          f.maxScale = (22 + Math.random() * 10) * mul;
          f.sprite.position.set(x, y, z);
          f.sprite.material.color.copy(color).lerp(new THREE.Color(0xffffff), 0.36);
          f.sprite.visible = true;
          return;
        }
      }
    }

    var SMOKE_POOL = 28;
    var smokePool = [];
    for (var sk = 0; sk < SMOKE_POOL; sk++) {
      var smSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: textures.smoke,
        color: 0x9aa8c4,
        transparent: true,
        opacity: 0,
        depthWrite: false
      }));
      smSprite.visible = false;
      scene.add(smSprite);
      smokePool.push({
        sprite: smSprite,
        active: false,
        age: 0,
        life: 6.5,
        vx: 0,
        vy: 0,
        vz: 0,
        baseScale: 11
      });
    }

    function spawnSmoke(x, y, z, color, scaleMul) {
      var mul = scaleMul || 1.0;
      for (var i = 0; i < smokePool.length; i++) {
        var s = smokePool[i];
        if (!s.active) {
          s.active = true;
          s.age = 0;
          s.life = 5.5 + Math.random() * 3.0;
          s.vx = 0.75 + Math.random() * 0.45;
          s.vy = 0.25 + Math.random() * 0.2;
          s.vz = (Math.random() - 0.5) * 0.3;
          s.baseScale = (10 + Math.random() * 6) * mul;
          s.sprite.position.set(x, y, z);
          s.sprite.material.color.copy(color).lerp(new THREE.Color(0x6e7b94), 0.62);
          s.sprite.material.opacity = 0;
          s.sprite.visible = true;
          return;
        }
      }
    }

    // 22 组真实日式花火大会高饱和金属盐配色（主色 / 副色 / 芯色，兼顾 HDR 下不发白）
    var PALETTES = [
      [0xffcc48, 0xff7b1c, 0xfff0b0], // 0  黄金锦冠（炭火和火金）
      [0xff3d7a, 0xff9ec4, 0xffe896], // 1  樱花绯粉
      [0x28b8ff, 0x8ae4ff, 0xff5ca8], // 2  夏夜琉璃蓝
      [0xa64dff, 0xff6ee2, 0x42ecff], // 3  紫阳花霓紫
      [0x1ce888, 0x9cffd4, 0xffe048], // 4  翡翠孔雀绿
      [0xff2c3c, 0xffa630, 0xffe894], // 5  深绯红金
      [0xffe042, 0xff3b78, 0x26c6ff], // 6  夏祭三原彩
      [0x2e6cff, 0xa864ff, 0xffe9a8], // 7  深海钴蓝星河
      [0xff6218, 0xffd838, 0xff264e], // 8  金鱼柑橘红莲
      [0x00e6c8, 0x3894ff, 0xe498ff], // 9  极光青碧
      [0xff38b8, 0xffd632, 0x32f0b4], // 10 糖果缤纷彩
      [0xffe296, 0xd99e44, 0xff7426], // 11 古典和火炭金
      [0xff2448, 0x1ee678, 0xffe462], // 12 红叶翠竹（红绿撞色）
      [0x2674ff, 0xffd238, 0x80e8ff], // 13 梵高星夜（钴蓝灿金）
      [0xb438ff, 0x1ce8b8, 0xff78d4], // 14 极光紫翠
      [0xff2a9c, 0x2ce0ff, 0xfff08a], // 15 霓虹玫粉冰蓝
      [0xff2838, 0xe8f4ff, 0xff88a0], // 16 红白祝贺（绯红银闪）
      [0x20e060, 0xffe838, 0x78ffb8], // 17 初夏新绿柠檬
      [0xff7a22, 0xc248ff, 0xffe278], // 18 夕霞橙紫
      [0x00d8f0, 0xff4872, 0xffe670], // 19 珊瑚海蓝
      [0xe0f0ff, 0x70b8ff, 0xffd680], // 20 银冠流星（钛白冰蓝）
      [0xff4668, 0xff9430, 0x38e4ff]  // 21 热带晚霞三色
    ];

    var REGULAR_TYPES = [
      "chrysanthemum", // 传统拉丝菊
      "kamuro",        // 锦冠·黄金柳
      "tripleRing",    // 三重芯变化菊
      "senrin",        // 彩色千轮菊
      "saturn",        // 宇宙土星环
      "palm",          // 夏夜椰树
      "heart",         // 面向镜头浪漫心形
      "dahlia",        // 高亮宝石大丽花
      "crossette",     // 飞游星·二次分裂
      "colorShift",    // 变色牡丹
      "sakura",        // 五瓣八重樱花
      "butterfly",     // 彩蝶翩飞
      "star",          // 五芒星花火
      "doubleRing",    // 双环交叉·原子环
      "rainbowPeony",  // 七彩全光谱牡丹
      "weepingWillow"  // 银柳垂丝瀑布
    ];

    var shells = [];
    var sparks = [];
    var burstLights = [];
    var subBursts = [];
    var scheduledLaunches = [];
    var nextAutoLaunch = 0.55;
    var nextGrandShow = 6.2;
    var grandShowIndex = 0;

    function pushSpark(opts) {
      if (sparks.length >= MAX_PARTICLES - 12) return;
      sparks.push({
        x: opts.x,
        y: opts.y,
        z: opts.z,
        vx: opts.vx,
        vy: opts.vy,
        vz: opts.vz,
        r: opts.r,
        g: opts.g,
        b: opts.b,
        r2: opts.r2 !== undefined ? opts.r2 : opts.r,
        g2: opts.g2 !== undefined ? opts.g2 : opts.g,
        b2: opts.b2 !== undefined ? opts.b2 : opts.b,
        shiftColor: !!opts.shiftColor,
        age: opts.age || 0,
        life: opts.life,
        size: opts.size,
        drag: opts.drag,
        grav: opts.grav,
        strobe: !!opts.strobe,
        phase: Math.random() * 6.283185,
        trailRate: opts.trailRate || 0,
        trailAcc: 0,
        trailSize: opts.trailSize || 1.45,
        trailLife: opts.trailLife || 0.34,
        splitAt: opts.splitAt || 0,
        splitDone: false
      });
    }

    function launchFirework(targetX, targetY, targetZ, opts) {
      opts = opts || {};
      var barge = opts.bargeIdx !== undefined
        ? barges[opts.bargeIdx % barges.length]
        : barges[Math.floor(Math.random() * barges.length)];
      var sx = barge.x + (Math.random() - 0.5) * 2.2;
      var sz = barge.z + (Math.random() - 0.5) * 1.4;
      var tx = targetX !== undefined ? targetX : (sx + (Math.random() - 0.5) * 18);
      var ty = targetY !== undefined ? targetY : (22 + Math.random() * 16);
      var tz = targetZ !== undefined ? targetZ : (sz - 4 - Math.random() * 12);
      var isGrand = !!opts.isGrand;
      var flightTime = opts.flightTime || (isGrand ? (1.42 + Math.random() * 0.25) : (1.02 + Math.random() * 0.42));
      var pal = opts.palette || PALETTES[Math.floor(Math.random() * PALETTES.length)];
      var type = opts.type || REGULAR_TYPES[Math.floor(Math.random() * REGULAR_TYPES.length)];

      shells.push({
        x: sx,
        y: 0.9,
        z: sz,
        vx: (tx - sx) / flightTime,
        vy: (ty - 0.9 + 0.5 * 9.2 * flightTime * flightTime) / flightTime,
        vz: (tz - sz) / flightTime,
        age: 0,
        fuse: flightTime,
        c1: new THREE.Color(pal[0]),
        c2: new THREE.Color(pal[1]),
        c3: new THREE.Color(pal[2] || pal[1]),
        type: type,
        scale: opts.scale || (isGrand ? 1.58 : 1.0),
        isGrand: isGrand,
        trailAcc: 0
      });
    }

    function spawnMiniFlower(x, y, z, col, col2, radiusSpeed, count) {
      for (var i = 0; i < count; i++) {
        var phi = Math.acos(1 - 2 * ((i + 0.5) / count));
        var theta = Math.PI * (1 + Math.sqrt(5)) * i + Math.random() * 0.2;
        var spd = radiusSpeed * (0.82 + Math.random() * 0.30);
        var c = (i % 4 === 0) ? col2 : col;
        pushSpark({
          x: x, y: y, z: z,
          vx: Math.sin(phi) * Math.cos(theta) * spd,
          vy: Math.cos(phi) * spd,
          vz: Math.sin(phi) * Math.sin(theta) * spd,
          r: c.r, g: c.g, b: c.b,
          life: 1.25 + Math.random() * 0.55,
          size: 1.60 + Math.random() * 0.55,
          drag: 2.35,
          grav: 3.4,
          strobe: Math.random() > 0.55,
          trailRate: 0.030,
          trailSize: 0.96,
          trailLife: 0.34
        });
      }
      spawnFlash(x, y, z, col, 0.55);
      burstLights.push({
        pos: new THREE.Vector3(x, y, z),
        col: col.clone(),
        age: 0,
        life: 1.0,
        peak: 0.72
      });
    }

    function triggerGrandShowcase() {
      var mode = grandShowIndex % 4;
      grandShowIndex++;
      if (mode === 0) {
        // 压轴一：正三尺玉（巨型三重芯黄金锦冠 + 8 朵延时彩色千轮小花）
        launchFirework(0, 35.5, -42, {
          bargeIdx: 2,
          type: "grandSanshaku",
          palette: [0xffd24c, 0xff3b82, 0x26d0ff],
          isGrand: true,
          scale: 1.62,
          flightTime: 1.55
        });
      } else if (mode === 1) {
        // 压轴二：五船速射星雨拱门（Starmine 彩虹扇形齐射）
        var starminePals = [PALETTES[1], PALETTES[8], PALETTES[17], PALETTES[9], PALETTES[3]];
        var starmineTypes = ["sakura", "dahlia", "rainbowPeony", "dahlia", "sakura"];
        var reverse = Math.random() > 0.5;
        for (var i = 0; i < 5; i++) {
          var idx = reverse ? (4 - i) : i;
          var norm = (idx - 2) / 2.0;
          scheduledLaunches.push({
            delay: i * 0.17,
            tx: norm * 24.0,
            ty: 25.0 + (1.0 - Math.abs(norm)) * 9.5,
            tz: -38.0 - (1.0 - Math.abs(norm)) * 4.0,
            opts: {
              bargeIdx: idx,
              type: starmineTypes[idx],
              palette: starminePals[idx],
              scale: 1.15,
              flightTime: 1.12
            }
          });
        }
        // 拱门尾声中央补一发巨型锦冠
        scheduledLaunches.push({
          delay: 0.95,
          tx: 0,
          ty: 36.0,
          tz: -42.0,
          opts: {
            bargeIdx: 2,
            type: "kamuro",
            palette: PALETTES[0],
            isGrand: true,
            scale: 1.48,
            flightTime: 1.45
          }
        });
      } else if (mode === 2) {
        // 压轴三：百花园·千轮星海（左右双千轮 + 中央巨型黄金柳）
        launchFirework(-16, 28.5, -39, {
          bargeIdx: 1,
          type: "senrin",
          palette: PALETTES[10],
          scale: 1.25,
          flightTime: 1.18
        });
        launchFirework(16, 28.5, -39, {
          bargeIdx: 3,
          type: "senrin",
          palette: PALETTES[12],
          scale: 1.25,
          flightTime: 1.24
        });
        scheduledLaunches.push({
          delay: 0.45,
          tx: 0,
          ty: 35.0,
          tz: -41.0,
          opts: {
            bargeIdx: 2,
            type: "weepingWillow",
            palette: PALETTES[20],
            isGrand: true,
            scale: 1.54,
            flightTime: 1.42
          }
        });
      } else {
        // 压轴四：彩蝶樱舞·七彩创造花火（左右双彩蝶 + 双环交叉 + 中央七彩牡丹）
        launchFirework(-15, 29.0, -38, {
          bargeIdx: 1,
          type: "butterfly",
          palette: PALETTES[15],
          scale: 1.22,
          flightTime: 1.16
        });
        launchFirework(15, 29.0, -38, {
          bargeIdx: 3,
          type: "butterfly",
          palette: PALETTES[14],
          scale: 1.22,
          flightTime: 1.22
        });
        scheduledLaunches.push({
          delay: 0.50,
          tx: 0,
          ty: 34.5,
          tz: -41.0,
          opts: {
            bargeIdx: 2,
            type: "rainbowPeony",
            palette: PALETTES[6],
            isGrand: true,
            scale: 1.46,
            flightTime: 1.38
          }
        });
      }
    }

    function explodeShell(sh) {
      var sc = sh.scale || 1.0;
      var type = sh.type;
      var c1 = sh.c1;
      var c2 = sh.c2;
      var c3 = sh.c3;

      if (type === "grandSanshaku") {
        // 正三尺玉：外层宏大绵密细丝黄金锦冠 + 中层丰盈霓虹菊 + 内芯密珠 + 8 朵延时彩色千轮
        var outerN = 560;
        for (var g1 = 0; g1 < outerN; g1++) {
          var phi1 = Math.acos(1 - 2 * ((g1 + 0.5) / outerN));
          var th1 = Math.PI * (1 + Math.sqrt(5)) * g1 + Math.random() * 0.1;
          var spd1 = 22.5 * sc * (0.84 + Math.random() * 0.26);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(phi1) * Math.cos(th1) * spd1,
            vy: Math.cos(phi1) * spd1,
            vz: Math.sin(phi1) * Math.sin(th1) * spd1,
            r: c1.r, g: c1.g, b: c1.b,
            r2: 1.0, g2: 0.62, b2: 0.24,
            shiftColor: true,
            life: 3.05 + Math.random() * 1.1,
            size: 1.88 + Math.random() * 0.62,
            drag: 1.38,
            grav: 5.2,
            strobe: Math.random() > 0.42,
            trailRate: 0.022,
            trailSize: 1.12,
            trailLife: 0.56
          });
        }
        var midN = 260;
        for (var g2 = 0; g2 < midN; g2++) {
          var phi2 = Math.acos(1 - 2 * ((g2 + 0.5) / midN));
          var th2 = Math.PI * (1 + Math.sqrt(5)) * g2;
          var spd2 = 13.8 * sc * (0.86 + Math.random() * 0.22);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(phi2) * Math.cos(th2) * spd2,
            vy: Math.cos(phi2) * spd2,
            vz: Math.sin(phi2) * Math.sin(th2) * spd2,
            r: c2.r, g: c2.g, b: c2.b,
            life: 2.0 + Math.random() * 0.65,
            size: 1.78,
            drag: 1.85,
            grav: 4.0,
            strobe: true,
            trailRate: 0.036,
            trailSize: 0.96,
            trailLife: 0.34
          });
        }
        var coreN = 140;
        for (var g3 = 0; g3 < coreN; g3++) {
          var phi3 = Math.acos(1 - 2 * ((g3 + 0.5) / coreN));
          var th3 = Math.PI * (1 + Math.sqrt(5)) * g3;
          var spd3 = 7.4 * sc * (0.85 + Math.random() * 0.25);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(phi3) * Math.cos(th3) * spd3,
            vy: Math.cos(phi3) * spd3,
            vz: Math.sin(phi3) * Math.sin(th3) * spd3,
            r: c3.r, g: c3.g, b: c3.b,
            life: 1.55 + Math.random() * 0.45,
            size: 1.62,
            drag: 2.1,
            grav: 3.4
          });
        }
        // 周边 8 朵延时彩色千轮子花
        for (var sb = 0; sb < 8; sb++) {
          var sang = (sb / 8) * Math.PI * 2.0 + Math.random() * 0.35;
          var sRad = (10.5 + Math.random() * 4.5) * sc;
          var subPal = PALETTES[(sb * 2 + 1) % PALETTES.length];
          subBursts.push({
            delay: 0.45 + Math.random() * 0.42,
            x: sh.x + Math.cos(sang) * sRad,
            y: sh.y + Math.sin(sang) * sRad * 0.72 + (Math.random() - 0.5) * 2.5,
            z: sh.z + (Math.random() - 0.5) * 6.0,
            col: new THREE.Color(subPal[0]),
            col2: new THREE.Color(subPal[1]),
            speed: 8.8,
            count: 105
          });
        }
      } else if (type === "kamuro") {
        // 锦冠·黄金柳：漫天绵密细丝金瀑优雅垂落
        var kCount = Math.round(440 * sc);
        var gold1 = new THREE.Color(0xffe69c);
        var gold2 = new THREE.Color(0xff9a38);
        for (var k = 0; k < kCount; k++) {
          var kPhi = Math.acos(1 - 2 * ((k + 0.5) / kCount));
          var kTh = Math.PI * (1 + Math.sqrt(5)) * k + Math.random() * 0.15;
          var kSpd = 14.5 * sc * (0.74 + Math.random() * 0.40);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(kPhi) * Math.cos(kTh) * kSpd,
            vy: Math.cos(kPhi) * kSpd,
            vz: Math.sin(kPhi) * Math.sin(kTh) * kSpd,
            r: gold1.r, g: gold1.g, b: gold1.b,
            r2: gold2.r, g2: gold2.g, b2: gold2.b,
            shiftColor: true,
            life: 2.90 + Math.random() * 1.15,
            size: 1.80,
            drag: 1.32,
            grav: 5.5,
            strobe: Math.random() > 0.48,
            trailRate: 0.019,
            trailSize: 1.08,
            trailLife: 0.58
          });
        }
      } else if (type === "tripleRing") {
        // 三重芯变化菊：外/中/内三层饱满绵密同心异色星环
        var layers = [
          { n: Math.round(280 * sc), spd: 18.2 * sc, col: c1, life: 2.15, size: 1.80, trail: 0.024 },
          { n: Math.round(185 * sc), spd: 11.8 * sc, col: c2, life: 1.80, size: 1.66, trail: 0.032 },
          { n: Math.round(108 * sc), spd: 6.2 * sc,  col: c3, life: 1.45, size: 1.52, trail: 0 }
        ];
        for (var li = 0; li < layers.length; li++) {
          var ly = layers[li];
          for (var j = 0; j < ly.n; j++) {
            var lPhi = Math.acos(1 - 2 * ((j + 0.5) / ly.n));
            var lTh = Math.PI * (1 + Math.sqrt(5)) * j;
            var lSpd = ly.spd * (0.88 + Math.random() * 0.20);
            pushSpark({
              x: sh.x, y: sh.y, z: sh.z,
              vx: Math.sin(lPhi) * Math.cos(lTh) * lSpd,
              vy: Math.cos(lPhi) * lSpd,
              vz: Math.sin(lPhi) * Math.sin(lTh) * lSpd,
              r: ly.col.r, g: ly.col.g, b: ly.col.b,
              life: ly.life + Math.random() * 0.45,
              size: ly.size,
              drag: 1.92,
              grav: 4.1,
              strobe: li === 0 && Math.random() > 0.65,
              trailRate: ly.trail,
              trailSize: 1.02,
              trailLife: 0.42
            });
          }
        }
      } else if (type === "senrin") {
        // 彩色千轮菊：中心柔光引爆 + 周边 7~9 朵饱满五彩小花连环盛放
        for (var s0 = 0; s0 < 110; s0++) {
          var spPhi = Math.acos(1 - 2 * ((s0 + 0.5) / 110));
          var spTh = Math.PI * (1 + Math.sqrt(5)) * s0;
          var spSpd = 9.5 * sc * (0.7 + Math.random() * 0.5);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(spPhi) * Math.cos(spTh) * spSpd,
            vy: Math.cos(spPhi) * spSpd,
            vz: Math.sin(spPhi) * Math.sin(spTh) * spSpd,
            r: 1.0, g: 0.92, b: 0.72,
            life: 0.80 + Math.random() * 0.35,
            size: 1.52,
            drag: 2.6,
            grav: 3.0
          });
        }
        var subCount = sc > 1.15 ? 9 : 7;
        for (var si2 = 0; si2 < subCount; si2++) {
          var a2 = (si2 / subCount) * Math.PI * 2.0 + Math.random() * 0.45;
          var rr = (6.8 + Math.random() * 5.2) * sc;
          var spPal = PALETTES[Math.floor(Math.random() * PALETTES.length)];
          subBursts.push({
            delay: 0.22 + Math.random() * 0.38,
            x: sh.x + Math.cos(a2) * rr,
            y: sh.y + Math.sin(a2) * rr * 0.78 + (Math.random() - 0.5) * 3.0,
            z: sh.z + (Math.random() - 0.5) * 7.0,
            col: new THREE.Color(spPal[0]),
            col2: new THREE.Color(spPal[1]),
            speed: 7.8 * sc,
            count: 102
          });
        }
      } else if (type === "saturn") {
        // 宇宙土星环：丰盈球芯 + 倾斜 3D 绵密赤道星环
        var coreCount = Math.round(175 * sc);
        for (var sc1 = 0; sc1 < coreCount; sc1++) {
          var cPhi = Math.acos(1 - 2 * ((sc1 + 0.5) / coreCount));
          var cTh = Math.PI * (1 + Math.sqrt(5)) * sc1;
          var cSpd = 9.2 * sc * (0.84 + Math.random() * 0.26);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(cPhi) * Math.cos(cTh) * cSpd,
            vy: Math.cos(cPhi) * cSpd,
            vz: Math.sin(cPhi) * Math.sin(cTh) * cSpd,
            r: c2.r, g: c2.g, b: c2.b,
            life: 1.85 + Math.random() * 0.55,
            size: 1.75,
            drag: 2.05,
            grav: 3.6
          });
        }
        var ringCount = Math.round(230 * sc);
        var tiltX = (Math.random() > 0.5 ? 1 : -1) * (0.36 + Math.random() * 0.28);
        var tiltZ = (Math.random() - 0.5) * 0.52;
        var cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
        var cosZ = Math.cos(tiltZ), sinZ = Math.sin(tiltZ);
        for (var sr = 0; sr < ringCount; sr++) {
          var ra = (sr / ringCount) * Math.PI * 2.0;
          var rSpd = 18.5 * sc * (0.93 + Math.random() * 0.14);
          var rx0 = Math.cos(ra) * rSpd;
          var ry0 = (Math.random() - 0.5) * 0.9;
          var rz0 = Math.sin(ra) * rSpd;
          // 绕 X、Z 轴倾斜形成面向观众的优雅土星光环
          var ry1 = ry0 * cosX - rz0 * sinX;
          var rz1 = ry0 * sinX + rz0 * cosX;
          var rx2 = rx0 * cosZ - ry1 * sinZ;
          var ry2 = rx0 * sinZ + ry1 * cosZ;
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: rx2, vy: ry2, vz: rz1,
            r: c1.r, g: c1.g, b: c1.b,
            life: 2.15 + Math.random() * 0.45,
            size: 1.90,
            drag: 1.88,
            grav: 3.6,
            strobe: sr % 3 === 0,
            trailRate: 0.028,
            trailSize: 0.98,
            trailLife: 0.34
          });
        }
      } else if (type === "palm") {
        // 夏夜椰树：13 道细腻明亮的抛物线星束 + 浓密拉丝金尾
        var arms = 13;
        for (var pa = 0; pa < arms; pa++) {
          var pAng = (pa / arms) * Math.PI * 2.0 + Math.random() * 0.22;
          var pElev = 0.20 + Math.random() * 0.65;
          var ax = Math.cos(pAng) * Math.cos(pElev);
          var ay = Math.sin(pElev);
          var az = Math.sin(pAng) * Math.cos(pElev);
          for (var pb = 0; pb < 20; pb++) {
            var pSpd = (12.2 + pb * 0.56) * sc;
            pushSpark({
              x: sh.x, y: sh.y, z: sh.z,
              vx: ax * pSpd + (Math.random() - 0.5) * 0.78,
              vy: ay * pSpd + (Math.random() - 0.5) * 0.78,
              vz: az * pSpd + (Math.random() - 0.5) * 0.78,
              r: c1.r, g: c1.g, b: c1.b,
              r2: c2.r, g2: c2.g, b2: c2.b,
              shiftColor: true,
              life: 2.35 + Math.random() * 0.65,
              size: 2.05 + (pb === 19 ? 0.5 : 0),
              drag: 1.48,
              grav: 6.2,
              strobe: pb > 14,
              trailRate: 0.017,
              trailSize: 1.15,
              trailLife: 0.52
            });
          }
        }
      } else if (type === "heart") {
        // 面向镜头展开的 3D 细腻绵密浪漫心形（随镜头朝向自动正对观众）
        var hCount = Math.round(250 * sc);
        var rightX = Math.cos(currentYaw);
        var rightZ = -Math.sin(currentYaw);
        var fwdX = -Math.sin(currentYaw);
        var fwdZ = -Math.cos(currentYaw);
        for (var hi = 0; hi < hCount; hi++) {
          var ht = (hi / hCount) * Math.PI * 2.0;
          var hx = 16.0 * Math.pow(Math.sin(ht), 3);
          var hy = 13.0 * Math.cos(ht) - 5.0 * Math.cos(2 * ht) - 2.0 * Math.cos(3 * ht) - Math.cos(4 * ht);
          var hScale = 0.86 * sc;
          var depthJ = (Math.random() - 0.5) * 1.1;
          var hCol = (hi % 4 === 0) ? c2 : c1;
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: hx * hScale * rightX + depthJ * fwdX,
            vy: hy * hScale + 1.5,
            vz: hx * hScale * rightZ + depthJ * fwdZ,
            r: hCol.r, g: hCol.g, b: hCol.b,
            life: 2.15 + Math.random() * 0.55,
            size: 2.02,
            drag: 2.08,
            grav: 2.8,
            strobe: Math.random() > 0.60,
            trailRate: 0.032,
            trailSize: 1.00,
            trailLife: 0.34
          });
        }
      } else if (type === "dahlia") {
        // 高亮宝石大丽花：丰盈璀璨星体干脆绽放
        var dCount = Math.round(230 * sc);
        for (var di = 0; di < dCount; di++) {
          var dPhi = Math.acos(1 - 2 * ((di + 0.5) / dCount));
          var dTh = Math.PI * (1 + Math.sqrt(5)) * di + Math.random() * 0.14;
          var dSpd = 19.6 * sc * (0.82 + Math.random() * 0.32);
          var dCol = (di % 3 === 0) ? c2 : c1;
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(dPhi) * Math.cos(dTh) * dSpd,
            vy: Math.cos(dPhi) * dSpd,
            vz: Math.sin(dPhi) * Math.sin(dTh) * dSpd,
            r: dCol.r, g: dCol.g, b: dCol.b,
            life: 1.75 + Math.random() * 0.65,
            size: 2.35 + Math.random() * 0.60,
            drag: 2.18,
            grav: 4.5,
            strobe: Math.random() > 0.72,
            trailRate: 0.038,
            trailSize: 1.00,
            trailLife: 0.28
          });
        }
      } else if (type === "crossette") {
        // 飞游星·二次分裂：星体飞出后空中裂成精致十字星花
        var crCount = Math.round(62 * sc);
        for (var ci = 0; ci < crCount; ci++) {
          var crPhi = Math.acos(1 - 2 * ((ci + 0.5) / crCount));
          var crTh = Math.PI * (1 + Math.sqrt(5)) * ci + Math.random() * 0.2;
          var crSpd = 17.4 * sc * (0.82 + Math.random() * 0.28);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(crPhi) * Math.cos(crTh) * crSpd,
            vy: Math.cos(crPhi) * crSpd,
            vz: Math.sin(crPhi) * Math.sin(crTh) * crSpd,
            r: c1.r, g: c1.g, b: c1.b,
            r2: c2.r, g2: c2.g, b2: c2.b,
            life: 1.15 + Math.random() * 0.25,
            size: 2.30,
            drag: 1.68,
            grav: 4.0,
            trailRate: 0.022,
            trailSize: 1.08,
            trailLife: 0.38,
            splitAt: 0.62 + Math.random() * 0.22
          });
        }
      } else if (type === "sakura") {
        // 日式五瓣八重樱花：面向观众绽放的五瓣花轮廓 + 金色花蕊
        var skCount = Math.round(240 * sc);
        var sRightX = Math.cos(currentYaw), sRightZ = -Math.sin(currentYaw);
        var sFwdX = -Math.sin(currentYaw), sFwdZ = -Math.cos(currentYaw);
        var rot0 = (Math.random() - 0.5) * 0.45;
        for (var si = 0; si < skCount; si++) {
          var st = (si / skCount) * Math.PI * 2.0;
          var petal = 0.58 + 0.42 * Math.cos(5.0 * st) - 0.10 * Math.cos(10.0 * st);
          var sr = (15.8 * petal) * sc * (0.94 + Math.random() * 0.12);
          var sx0 = Math.cos(st + rot0) * sr;
          var sy0 = Math.sin(st + rot0) * sr;
          var dj = (Math.random() - 0.5) * 1.0;
          var skCol = (si % 5 === 0) ? c2 : c1;
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: sx0 * sRightX + dj * sFwdX,
            vy: sy0 + 1.0,
            vz: sx0 * sRightZ + dj * sFwdZ,
            r: skCol.r, g: skCol.g, b: skCol.b,
            r2: c2.r, g2: c2.g, b2: c2.b,
            shiftColor: true,
            life: 2.15 + Math.random() * 0.50,
            size: 1.98,
            drag: 2.05,
            grav: 2.9,
            strobe: Math.random() > 0.58,
            trailRate: 0.030,
            trailSize: 0.98,
            trailLife: 0.34
          });
        }
        // 中心金色花蕊
        for (var sc2 = 0; sc2 < 52; sc2++) {
          var sPhi = Math.acos(1 - 2 * ((sc2 + 0.5) / 52));
          var sTh = Math.PI * (1 + Math.sqrt(5)) * sc2;
          var sSpd = 5.2 * sc * (0.75 + Math.random() * 0.40);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(sPhi) * Math.cos(sTh) * sSpd,
            vy: Math.cos(sPhi) * sSpd + 0.6,
            vz: Math.sin(sPhi) * Math.sin(sTh) * sSpd,
            r: c3.r, g: c3.g, b: c3.b,
            life: 1.75 + Math.random() * 0.45,
            size: 1.85,
            drag: 2.25,
            grav: 2.6,
            strobe: true
          });
        }
      } else if (type === "butterfly") {
        // 彩蝶翩飞：面向观众展开的绚丽对称蝶翼 + 发光蝶身
        var bfCount = Math.round(250 * sc);
        var bRightX = Math.cos(currentYaw), bRightZ = -Math.sin(currentYaw);
        var bFwdX = -Math.sin(currentYaw), bFwdZ = -Math.cos(currentYaw);
        for (var bi2 = 0; bi2 < bfCount; bi2++) {
          var bt = (bi2 / bfCount) * Math.PI * 2.0;
          var br = Math.exp(Math.cos(bt)) - 2.0 * Math.cos(4.0 * bt) + Math.pow(Math.sin(bt / 12.0), 5);
          var bx0 = Math.sin(bt) * br * 4.55 * sc;
          var by0 = Math.cos(bt) * br * 4.55 * sc;
          var bdj = (Math.random() - 0.5) * 1.1;
          var wingOuter = Math.abs(bx0) > 7.2 * sc;
          var bfCol = wingOuter ? c1 : c2;
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: bx0 * bRightX + bdj * bFwdX,
            vy: by0 + 1.2,
            vz: bx0 * bRightZ + bdj * bFwdZ,
            r: bfCol.r, g: bfCol.g, b: bfCol.b,
            r2: c3.r, g2: c3.g, b2: c3.b,
            shiftColor: wingOuter,
            life: 2.20 + Math.random() * 0.50,
            size: 1.96,
            drag: 2.02,
            grav: 2.7,
            strobe: Math.random() > 0.52,
            trailRate: 0.030,
            trailSize: 0.96,
            trailLife: 0.34
          });
        }
      } else if (type === "star") {
        // 五芒星花火：锐利明亮的五角星光廓 + 闪耀内芯
        var stPts = 5;
        var stPerEdge = Math.round(24 * sc);
        var stRightX = Math.cos(currentYaw), stRightZ = -Math.sin(currentYaw);
        var stFwdX = -Math.sin(currentYaw), stFwdZ = -Math.cos(currentYaw);
        var stRot = (Math.random() - 0.5) * 0.4;
        var verts = [];
        for (var sv = 0; sv < stPts * 2; sv++) {
          var sa = (sv / (stPts * 2)) * Math.PI * 2.0 + Math.PI * 0.5 + stRot;
          var rad = (sv % 2 === 0 ? 17.5 : 7.4) * sc;
          verts.push([Math.cos(sa) * rad, Math.sin(sa) * rad]);
        }
        for (var se = 0; se < verts.length; se++) {
          var vA = verts[se];
          var vB = verts[(se + 1) % verts.length];
          for (var sp2 = 0; sp2 < stPerEdge; sp2++) {
            var u = sp2 / stPerEdge;
            var vx0 = lerp(vA[0], vB[0], u) + (Math.random() - 0.5) * 0.45;
            var vy0 = lerp(vA[1], vB[1], u) + (Math.random() - 0.5) * 0.45;
            var sdj = (Math.random() - 0.5) * 0.9;
            var stCol = (sp2 % 4 === 0) ? c2 : c1;
            pushSpark({
              x: sh.x, y: sh.y, z: sh.z,
              vx: vx0 * stRightX + sdj * stFwdX,
              vy: vy0 + 1.0,
              vz: vx0 * stRightZ + sdj * stFwdZ,
              r: stCol.r, g: stCol.g, b: stCol.b,
              life: 2.10 + Math.random() * 0.48,
              size: 1.98,
              drag: 2.05,
              grav: 2.8,
              strobe: Math.random() > 0.56,
              trailRate: 0.032,
              trailSize: 0.96,
              trailLife: 0.32
            });
          }
        }
      } else if (type === "doubleRing") {
        // 双环交叉·原子环花火：两道正交倾角撞色光环 + 闪耀星核
        var drCount = Math.round(160 * sc);
        for (var ringIdx = 0; ringIdx < 2; ringIdx++) {
          var tX = (ringIdx === 0 ? 0.52 : -0.52) + (Math.random() - 0.5) * 0.16;
          var tZ = (ringIdx === 0 ? 0.48 : -0.48) + (Math.random() - 0.5) * 0.16;
          var cX = Math.cos(tX), sX = Math.sin(tX), cZ = Math.cos(tZ), sZ = Math.sin(tZ);
          var rCol = ringIdx === 0 ? c1 : c2;
          for (var dr = 0; dr < drCount; dr++) {
            var da = (dr / drCount) * Math.PI * 2.0;
            var dSpd2 = 17.6 * sc * (0.94 + Math.random() * 0.12);
            var rx0 = Math.cos(da) * dSpd2;
            var ry0 = (Math.random() - 0.5) * 0.7;
            var rz0 = Math.sin(da) * dSpd2;
            var ry1 = ry0 * cX - rz0 * sX;
            var rz1 = ry0 * sX + rz0 * cX;
            var rx2 = rx0 * cZ - ry1 * sZ;
            var ry2 = rx0 * sZ + ry1 * cZ;
            pushSpark({
              x: sh.x, y: sh.y, z: sh.z,
              vx: rx2, vy: ry2, vz: rz1,
              r: rCol.r, g: rCol.g, b: rCol.b,
              life: 2.15 + Math.random() * 0.45,
              size: 1.92,
              drag: 1.92,
              grav: 3.4,
              strobe: dr % 3 === 0,
              trailRate: 0.028,
              trailSize: 0.96,
              trailLife: 0.34
            });
          }
        }
        for (var drc = 0; drc < 72; drc++) {
          var dcPhi = Math.acos(1 - 2 * ((drc + 0.5) / 72));
          var dcTh = Math.PI * (1 + Math.sqrt(5)) * drc;
          var dcSpd = 6.8 * sc * (0.80 + Math.random() * 0.32);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(dcPhi) * Math.cos(dcTh) * dcSpd,
            vy: Math.cos(dcPhi) * dcSpd,
            vz: Math.sin(dcPhi) * Math.sin(dcTh) * dcSpd,
            r: c3.r, g: c3.g, b: c3.b,
            life: 1.80 + Math.random() * 0.45,
            size: 1.88,
            drag: 2.15,
            grav: 3.2,
            strobe: true
          });
        }
      } else if (type === "rainbowPeony") {
        // 七彩全光谱牡丹：按球面经度/纬度分瓣绽放红橙黄绿青蓝紫七彩星光
        var rbCols = [
          new THREE.Color(0xff2a48), new THREE.Color(0xff7e1e), new THREE.Color(0xffe032),
          new THREE.Color(0x1ce878), new THREE.Color(0x18e0ff), new THREE.Color(0x3a72ff),
          new THREE.Color(0xb44cff)
        ];
        var rbN = Math.round(380 * sc);
        for (var rbi = 0; rbi < rbN; rbi++) {
          var rPhi = Math.acos(1 - 2 * ((rbi + 0.5) / rbN));
          var rTh = Math.PI * (1 + Math.sqrt(5)) * rbi + Math.random() * 0.14;
          var rSpd2 = 17.8 * sc * (0.84 + Math.random() * 0.28);
          var bandIdx = Math.floor((((rTh % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * rbCols.length) % rbCols.length;
          var rbC = rbCols[bandIdx];
          var rbNext = rbCols[(bandIdx + 1) % rbCols.length];
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(rPhi) * Math.cos(rTh) * rSpd2,
            vy: Math.cos(rPhi) * rSpd2,
            vz: Math.sin(rPhi) * Math.sin(rTh) * rSpd2,
            r: rbC.r, g: rbC.g, b: rbC.b,
            r2: rbNext.r, g2: rbNext.g, b2: rbNext.b,
            shiftColor: true,
            life: 2.15 + Math.random() * 0.65,
            size: 1.98 + Math.random() * 0.52,
            drag: 1.96,
            grav: 3.9,
            strobe: Math.random() > 0.60,
            trailRate: 0.026,
            trailSize: 1.00,
            trailLife: 0.40
          });
        }
      } else if (type === "weepingWillow") {
        // 银柳垂丝瀑布：修长柔滑的高重力垂柳光幕，末梢渐变色闪烁
        var wwN = Math.round(320 * sc);
        for (var wwi = 0; wwi < wwN; wwi++) {
          var wPhi = Math.acos(1 - 2 * ((wwi + 0.5) / wwN));
          var wTh = Math.PI * (1 + Math.sqrt(5)) * wwi + Math.random() * 0.16;
          var wSpd = 15.8 * sc * (0.76 + Math.random() * 0.34);
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(wPhi) * Math.cos(wTh) * wSpd,
            vy: Math.cos(wPhi) * wSpd + 3.2,
            vz: Math.sin(wPhi) * Math.sin(wTh) * wSpd,
            r: c1.r, g: c1.g, b: c1.b,
            r2: c2.r, g2: c2.g, b2: c2.b,
            shiftColor: true,
            life: 3.25 + Math.random() * 0.95,
            size: 1.80 + Math.random() * 0.55,
            drag: 1.32,
            grav: 6.4,
            strobe: Math.random() > 0.45,
            trailRate: 0.018,
            trailSize: 1.12,
            trailLife: 0.62
          });
        }
      } else {
        // 传统丰盈细丝拉丝菊（chrysanthemum）与变色牡丹（colorShift）
        var isShift = (type === "colorShift");
        var n = Math.round((isShift ? 380 : 410) * sc);
        for (var i = 0; i < n; i++) {
          var phi = Math.acos(1 - 2 * ((i + 0.5) / n));
          var theta = Math.PI * (1 + Math.sqrt(5)) * i + Math.random() * 0.14;
          var spd = (isShift ? 16.4 : 17.8) * sc * (0.82 + Math.random() * 0.28);
          var col = (!isShift && Math.random() > 0.72) ? c2 : c1;
          pushSpark({
            x: sh.x, y: sh.y, z: sh.z,
            vx: Math.sin(phi) * Math.cos(theta) * spd,
            vy: Math.cos(phi) * spd,
            vz: Math.sin(phi) * Math.sin(theta) * spd,
            r: col.r, g: col.g, b: col.b,
            r2: c2.r, g2: c2.g, b2: c2.b,
            shiftColor: isShift,
            life: 2.05 + Math.random() * 0.85,
            size: isShift ? (1.76 + Math.random() * 0.58) : (1.66 + Math.random() * 0.52),
            drag: isShift ? 2.08 : 1.88,
            grav: 4.2,
            strobe: isShift && Math.random() > 0.52,
            trailRate: isShift ? 0.042 : 0.021,
            trailSize: 1.02,
            trailLife: 0.46
          });
        }
      }

      var flashScale = sh.isGrand ? 1.85 : sc;
      spawnFlash(sh.x, sh.y, sh.z, c1, flashScale);
      spawnSmoke(sh.x, sh.y, sh.z, c1, sh.isGrand ? 1.55 : sc);
      burstLights.push({
        pos: new THREE.Vector3(sh.x, sh.y, sh.z),
        col: c1.clone(),
        age: 0,
        life: sh.isGrand ? 2.8 : 1.95,
        peak: sh.isGrand ? 2.35 : 1.48
      });
    }

    launchFirework(-11, 27, -36, { type: "sakura", palette: PALETTES[1] });
    launchFirework(13, 31, -38, { type: "rainbowPeony", palette: PALETTES[6] });

    /* ---- 10. 每帧更新与渲染 ---- */
    var duskFogCol = new THREE.Color(0x282438);
    var nightFogCol = new THREE.Color(0x0c1324);
    var currentFogCol = new THREE.Color(0x0c1324);
    var duskHemiSky = new THREE.Color(0x545c8a);
    var nightHemiSky = new THREE.Color(0x243860);

    function updateScene(dt, t) {
      var targetNight = nightMode ? 1.0 : 0.0;
      nightFactor = lerp(nightFactor, targetNight, Math.min(1, dt * 2.8));

      currentFogCol.copy(duskFogCol).lerp(nightFogCol, nightFactor);
      fog.color.copy(currentFogCol);
      fog.density = lerp(0.0054, 0.0064, nightFactor);
      hemiLight.color.copy(duskHemiSky).lerp(nightHemiSky, nightFactor);
      hemiLight.intensity = lerp(0.92, 0.56, nightFactor);
      moonLight.intensity = lerp(0.48, 0.70, nightFactor);

      // 每户人家的窗户独立计时，隔一段较长时间自然地开灯或关灯（直接写入合批缓冲，零额外 Draw Call）
      if (windowBatchMat) {
        windowBatchMat.uniforms.uNight.value = nightFactor;
        windowBatchMat.uniforms.uFogDensity.value = fog.density;
      }
      var spillMul = lerp(0.10, 0.21, nightFactor);
      var litLerp = Math.min(1, dt * 1.65);
      for (var wi = 0; wi < townWindows.length; wi++) {
        var tw = townWindows[wi];
        tw.nextToggle -= dt;
        if (tw.nextToggle <= 0) {
          tw.targetLit = tw.targetLit > 0.5 ? 0.0 : 1.0;
          tw.nextToggle = 38.0 + Math.random() * 88.0;
        }
        tw.level = lerp(tw.level, tw.targetLit, litLerp);
        var litVal = tw.level > 0.002 ? clamp(tw.level * (1.0 + Math.sin(t * 0.9 + tw.phase) * 0.015), 0.0, 1.0) : 0.0;
        var vb = tw.vBase;
        winLitArray[vb] = litVal;
        winLitArray[vb + 1] = litVal;
        winLitArray[vb + 2] = litVal;
        winLitArray[vb + 3] = litVal;
        if (tw.spillGlowIdx >= 0 && townGlowAlphaArray) {
          var gb2 = tw.spillGlowIdx * 4;
          var spA = litVal * spillMul;
          townGlowAlphaArray[gb2] = spA;
          townGlowAlphaArray[gb2 + 1] = spA;
          townGlowAlphaArray[gb2 + 2] = spA;
          townGlowAlphaArray[gb2 + 3] = spA;
        }
      }
      if (winLitAttr) winLitAttr.needsUpdate = true;
      if (townGlowAlphaAttr) townGlowAlphaAttr.needsUpdate = true;

      if (orbitEnabled) {
        orbitPhase += dt * ORBIT_SPEED;
        targetYaw = Math.sin(orbitPhase) * MAX_YAW;
      }
      currentYaw = lerp(currentYaw, targetYaw, Math.min(1, dt * 4.5));
      var yawVel = (currentYaw - prevYaw) / Math.max(dt, 0.004);
      prevYaw = currentYaw;
      smoothRoll = lerp(smoothRoll, clamp(-yawVel * 0.11, -0.028, 0.028), Math.min(1, dt * 4.0));

      var pivotX = 0;
      var pivotY = 12.2 + Math.sin(t * 0.34) * 0.22;
      lastPivotX = pivotX;
      lastPivotY = pivotY;
      var camHeight = DECK_Y + 1.63 + Math.sin(t * 0.48 + 0.6) * 0.06;

      camera.position.set(
        pivotX + Math.sin(currentYaw) * CAM_ORBIT_R,
        camHeight,
        PIVOT_Z + Math.cos(currentYaw) * CAM_ORBIT_R
      );
      camera.lookAt(pivotX, pivotY, PIVOT_Z);
      camera.rotateZ(smoothRoll);

      skyDome.position.copy(camera.position);

      for (var bs = 0; bs < bollardSprites.length; bs++) {
        bollardSprites[bs].sprite.material.opacity = 0.38 + 0.08 * Math.sin(t * 2.2 + bollardSprites[bs].phase);
      }

      for (var bi = 0; bi < barges.length; bi++) {
        var bg = barges[bi];
        bg.group.position.y = Math.sin(t * 1.4 + bg.phase) * 0.08;
        bg.group.rotation.z = Math.sin(t * 1.1 + bg.phase) * 0.03;
        bg.beacon.material.opacity = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 3.8 + bg.phase));
      }

      for (var rl = 0; rl < riverLanterns.length; rl++) {
        var ln = riverLanterns[rl];
        ln.group.position.x += ln.speed * dt;
        if (ln.group.position.x > 60) ln.group.position.x = -60;
        ln.group.position.y = Math.sin(t * 1.8 + ln.phase) * 0.04;
      }

      // 定时触发大型压轴烟花秀（正三尺玉 / 五船速射星雨拱门 / 百花园千轮星海）
      nextGrandShow -= dt;
      if (nextGrandShow <= 0) {
        triggerGrandShowcase();
        nextGrandShow = 16.5 + Math.random() * 5.0;
        nextAutoLaunch = Math.max(nextAutoLaunch, 3.2);
      }

      // 延时编排齐射队列
      for (var sl = scheduledLaunches.length - 1; sl >= 0; sl--) {
        scheduledLaunches[sl].delay -= dt;
        if (scheduledLaunches[sl].delay <= 0) {
          var item = scheduledLaunches[sl];
          launchFirework(item.tx, item.ty, item.tz, item.opts);
          scheduledLaunches.splice(sl, 1);
        }
      }

      // 千轮菊延时子花爆裂队列
      for (var sbIdx = subBursts.length - 1; sbIdx >= 0; sbIdx--) {
        subBursts[sbIdx].delay -= dt;
        if (subBursts[sbIdx].delay <= 0) {
          var sub = subBursts[sbIdx];
          spawnMiniFlower(sub.x, sub.y, sub.z, sub.col, sub.col2, sub.speed, sub.count);
          subBursts.splice(sbIdx, 1);
        }
      }

      nextAutoLaunch -= dt;
      if (nextAutoLaunch <= 0) {
        launchFirework();
        if (Math.random() > 0.54) {
          launchFirework();
        }
        nextAutoLaunch = 1.45 + Math.random() * 1.65;
      }

      var writeIdx = 0;
      for (var si = shells.length - 1; si >= 0; si--) {
        var sh = shells[si];
        var sPrevX = sh.x;
        var sPrevY = sh.y;
        var sPrevZ = sh.z;
        sh.age += dt;
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt - 0.5 * 9.2 * dt * dt;
        sh.z += sh.vz * dt;
        sh.vy -= 9.2 * dt;

        // 子帧连续插值拖尾：把 60fps 单帧跳跃细分为 4~6 段连贯金尾，彻底消除“虚线断节”
        sh.trailAcc += dt;
        var shellInterval = sh.isGrand ? 0.0028 : 0.0036;
        var shellSteps = Math.min(8, Math.floor(sh.trailAcc / shellInterval));
        if (shellSteps > 0) {
          sh.trailAcc -= shellSteps * shellInterval;
          for (var sst = 0; sst < shellSteps && sparks.length < MAX_PARTICLES - 24; sst++) {
            var sf = (sst + 1) / shellSteps;
            pushSpark({
              x: lerp(sPrevX, sh.x, sf),
              y: lerp(sPrevY, sh.y, sf),
              z: lerp(sPrevZ, sh.z, sf),
              vx: sh.vx * 0.05 + (Math.random() - 0.5) * (sh.isGrand ? 0.34 : 0.18),
              vy: -0.9 + (Math.random() - 0.5) * 0.22,
              vz: sh.vz * 0.05 + (Math.random() - 0.5) * (sh.isGrand ? 0.34 : 0.18),
              r: 1.0, g: 0.90, b: 0.62,
              r2: 1.0, g2: 0.58, b2: 0.26,
              shiftColor: true,
              age: (1.0 - sf) * dt,
              life: sh.isGrand ? 0.52 : 0.38,
              size: sh.isGrand ? 1.36 : 1.02,
              drag: 2.0,
              grav: 1.4,
              strobe: sh.isGrand
            });
          }
        }

        if (sh.age >= sh.fuse) {
          explodeShell(sh);
          shells.splice(si, 1);
        } else if (writeIdx < MAX_PARTICLES - 1) {
          // 直接绘制带速度拖影的炽亮升空弹头，让发射光线如丝带般连贯顺滑
          pPositions[writeIdx * 3] = sh.x;
          pPositions[writeIdx * 3 + 1] = sh.y;
          pPositions[writeIdx * 3 + 2] = sh.z;
          pColors[writeIdx * 3] = 1.0;
          pColors[writeIdx * 3 + 1] = 0.94;
          pColors[writeIdx * 3 + 2] = 0.72;
          pSizes[writeIdx] = sh.isGrand ? 1.95 : 1.50;
          pAlphas[writeIdx] = 0.96;
          pMotions[writeIdx * 3] = sh.x - sPrevX;
          pMotions[writeIdx * 3 + 1] = sh.y - sPrevY;
          pMotions[writeIdx * 3 + 2] = sh.z - sPrevZ;
          writeIdx++;
        }
      }

      for (var ki = sparks.length - 1; ki >= 0; ki--) {
        var sp = sparks[ki];
        sp.age += dt;
        if (sp.age >= sp.life) {
          sparks[ki] = sparks[sparks.length - 1];
          sparks.pop();
          continue;
        }
        var prevX = sp.x;
        var prevY = sp.y;
        var prevZ = sp.z;
        var damp = Math.exp(-sp.drag * dt);
        sp.vx *= damp;
        sp.vy = sp.vy * damp - sp.grav * dt;
        sp.vz *= damp;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.z += sp.vz * dt;

        var p = sp.age / sp.life;

        // 飞游星二次分裂（Crossette）：星体中途炸裂为 4~5 瓣十字火花
        if (sp.splitAt > 0 && !sp.splitDone && p >= sp.splitAt) {
          sp.splitDone = true;
          var branches = 4;
          var baseAng = Math.random() * Math.PI * 2.0;
          for (var brk = 0; brk < branches; brk++) {
            var ba2 = baseAng + (brk / branches) * Math.PI * 2.0;
            var bElev = (brk % 2 === 0 ? 0.42 : -0.42) + (Math.random() - 0.5) * 0.2;
            var bSpd = 7.4 + Math.random() * 2.2;
            pushSpark({
              x: sp.x, y: sp.y, z: sp.z,
              vx: sp.vx * 0.35 + Math.cos(ba2) * Math.cos(bElev) * bSpd,
              vy: sp.vy * 0.35 + Math.sin(bElev) * bSpd,
              vz: sp.vz * 0.35 + Math.sin(ba2) * Math.cos(bElev) * bSpd,
              r: sp.r2, g: sp.g2, b: sp.b2,
              life: 0.82 + Math.random() * 0.35,
              size: 1.38,
              drag: 2.3,
              grav: 4.0,
              strobe: true
            });
          }
          sparks[ki] = sparks[sparks.length - 1];
          sparks.pop();
          continue;
        }

        // 传统拉丝菊 / 锦冠 / 椰树子帧插值余烬拖尾，高速爆裂也连贯不断节
        if (sp.trailRate > 0 && p < 0.76 && sparks.length < MAX_PARTICLES - 24) {
          sp.trailAcc += dt;
          var tSteps = Math.min(3, Math.floor(sp.trailAcc / sp.trailRate));
          if (tSteps > 0) {
            sp.trailAcc -= tSteps * sp.trailRate;
            for (var ts = 0; ts < tSteps && sparks.length < MAX_PARTICLES - 24; ts++) {
              var tf = (ts + 1) / tSteps;
              pushSpark({
                x: lerp(prevX, sp.x, tf),
                y: lerp(prevY, sp.y, tf),
                z: lerp(prevZ, sp.z, tf),
                vx: sp.vx * 0.08 + (Math.random() - 0.5) * 0.30,
                vy: sp.vy * 0.08 - 0.3,
                vz: sp.vz * 0.08 + (Math.random() - 0.5) * 0.30,
                r: lerp(sp.r, 1.0, 0.25),
                g: lerp(sp.g, 0.78, 0.25),
                b: lerp(sp.b, 0.42, 0.25),
                age: (1.0 - tf) * dt,
                life: sp.trailLife * (0.8 + Math.random() * 0.4),
                size: sp.trailSize,
                drag: 2.6,
                grav: 1.5
              });
            }
          }
        }

        var fadeTail = clamp((1.0 - p) / 0.26, 0.0, 1.0);
        var smoothTail = fadeTail * fadeTail * (3.0 - 2.0 * fadeTail);
        var alpha = Math.pow(1.0 - p, 1.55) * (0.25 + 0.75 * smoothTail);
        if (sp.strobe && p > 0.32) {
          var twinkleEnv = clamp((p - 0.32) / 0.18, 0.0, 1.0);
          var twinkle = 0.68 + 0.32 * Math.sin(t * 14.0 + sp.phase);
          alpha *= lerp(1.0, twinkle, twinkleEnv);
        }

        var cr = sp.shiftColor ? lerp(sp.r, sp.r2, clamp(p * 1.4, 0, 1)) : sp.r;
        var cg = sp.shiftColor ? lerp(sp.g, sp.g2, clamp(p * 1.4, 0, 1)) : sp.g;
        var cb = sp.shiftColor ? lerp(sp.b, sp.b2, clamp(p * 1.4, 0, 1)) : sp.b;

        if (writeIdx < MAX_PARTICLES) {
          pPositions[writeIdx * 3] = sp.x;
          pPositions[writeIdx * 3 + 1] = sp.y;
          pPositions[writeIdx * 3 + 2] = sp.z;
          pColors[writeIdx * 3] = cr;
          pColors[writeIdx * 3 + 1] = cg;
          pColors[writeIdx * 3 + 2] = cb;
          pSizes[writeIdx] = sp.size * (1.0 - p * 0.42);
          pAlphas[writeIdx] = alpha;
          pMotions[writeIdx * 3] = sp.x - prevX;
          pMotions[writeIdx * 3 + 1] = sp.y - prevY;
          pMotions[writeIdx * 3 + 2] = sp.z - prevZ;
          writeIdx++;
        }
      }
      particleGeo.setDrawRange(0, writeIdx);
      particleGeo.attributes.position.needsUpdate = true;
      particleGeo.attributes.aColor.needsUpdate = true;
      particleGeo.attributes.aSize.needsUpdate = true;
      particleGeo.attributes.aAlpha.needsUpdate = true;
      particleGeo.attributes.aMotion.needsUpdate = true;

      for (var fli = 0; fli < flashPool.length; fli++) {
        var fp = flashPool[fli];
        if (!fp.active) continue;
        fp.age += dt;
        if (fp.age >= fp.life) {
          fp.active = false;
          fp.sprite.visible = false;
          continue;
        }
        var fProg = fp.age / fp.life;
        var fScale = fp.maxScale * (0.35 + fProg * 0.95);
        fp.sprite.scale.set(fScale, fScale, 1);
        fp.sprite.material.opacity = Math.pow(1 - fProg, 2.2) * 0.72;
      }

      for (var sm = 0; sm < smokePool.length; sm++) {
        var s = smokePool[sm];
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          s.sprite.visible = false;
          continue;
        }
        s.sprite.position.x += s.vx * dt;
        s.sprite.position.y += s.vy * dt;
        s.sprite.position.z += s.vz * dt;
        var spProg = s.age / s.life;
        var sc3 = s.baseScale * (0.7 + spProg * 1.45);
        s.sprite.scale.set(sc3, sc3 * 0.82, 1);
        var fade = spProg < 0.18 ? (spProg / 0.18) : (1 - (spProg - 0.18) / 0.82);
        s.sprite.material.opacity = fade * 0.24;
      }

      for (var bl = burstLights.length - 1; bl >= 0; bl--) {
        burstLights[bl].age += dt;
        if (burstLights[bl].age >= burstLights[bl].life) {
          burstLights.splice(bl, 1);
        }
      }

      for (var li = 0; li < 4; li++) {
        if (li < burstLights.length) {
          var b = burstLights[li];
          var bp = b.age / b.life;
          var inten = b.peak * (bp < 0.08 ? bp / 0.08 : Math.pow(1 - (bp - 0.08) / 0.92, 2.2));
          fwPosArr[li].copy(b.pos);
          fwColArr[li].copy(b.col);
          fwIntArr[li] = inten;
        } else {
          fwIntArr[li] = 0;
        }
      }

      for (var pl2 = 0; pl2 < fwPointLights.length; pl2++) {
        if (fwIntArr[pl2] > 0.01) {
          fwPointLights[pl2].position.copy(fwPosArr[pl2]);
          fwPointLights[pl2].color.copy(fwColArr[pl2]);
          fwPointLights[pl2].intensity = fwIntArr[pl2] * 3.0;
        } else {
          fwPointLights[pl2].intensity = 0;
        }
      }

      skyMat.uniforms.uTime.value = t;
      skyMat.uniforms.uNight.value = nightFactor;
      waterMat.uniforms.uTime.value = t;
      waterMat.uniforms.uNight.value = nightFactor;
      waterMat.uniforms.uFogDensity.value = fog.density;
      for (var mmi = 0; mmi < mountainMats.length; mmi++) {
        mountainMats[mmi].uniforms.uFogDensity.value = fog.density;
      }
      for (var bmi = 0; bmi < buildingMats.length; bmi++) {
        buildingMats[bmi].uniforms.uNight.value = nightFactor;
        buildingMats[bmi].uniforms.uFogDensity.value = fog.density;
      }

      railBokehMat.uniforms.uNight.value = nightFactor;
      bollardBokehMat.uniforms.uNight.value = nightFactor;
      for (var lsm = 0; lsm < lanternSpanMats.length; lsm++) {
        lanternSpanMats[lsm].uniforms.uTime.value = t;
        lanternSpanMats[lsm].uniforms.uNight.value = nightFactor;
      }
      // 更新前景极简散景虚影（P6 风格：轻柔呼吸起伏与微幅自然重心晃动）
      for (var csm = 0; csm < crowdShaderMats.length; csm++) {
        crowdShaderMats[csm].uniforms.uTime.value = t;
        crowdShaderMats[csm].uniforms.uNight.value = nightFactor;
      }
      for (var cm = 0; cm < crowdActors.length; cm++) {
        var ac = crowdActors[cm];
        var breath = Math.sin(t * 1.15 + ac.phase);
        var sway = Math.sin(t * 0.42 + ac.phase * 1.3);
        ac.mesh.scale.y = ac.baseScaleY * (1.0 + breath * 0.012);
        ac.mesh.rotation.z = sway * 0.024;
      }

      // 夏夜微风轻拂 4px 虚化提灯串与光晕
      for (var lhi = 0; lhi < lanternHalos.length; lhi++) {
        var lh = lanternHalos[lhi];
        lh.sprite.position.x = lh.baseX + Math.sin(t * 1.4 + lh.phase) * 0.025;
        lh.sprite.material.opacity = lh.baseOp * (0.86 + 0.14 * Math.sin(t * 2.6 + lh.phase));
      }

      // 河面薄岚承接实时烟花散射色光，增强空气透视氛围
      var mistR = lerp(0.24, 0.12, nightFactor);
      var mistG = lerp(0.20, 0.16, nightFactor);
      var mistB = lerp(0.32, 0.28, nightFactor);
      var mistBoost = 0;
      for (var mi = 0; mi < 4; mi++) {
        if (fwIntArr[mi] > 0.01) {
          var w = fwIntArr[mi] * 0.28;
          mistR += fwColArr[mi].r * w;
          mistG += fwColArr[mi].g * w;
          mistB += fwColArr[mi].b * w;
          mistBoost += fwIntArr[mi];
        }
      }
      var mistOp = clamp(0.065 + mistBoost * 0.045, 0.06, 0.16);
      for (var rms = 0; rms < riverMistSprites.length; rms++) {
        var mObj = riverMistSprites[rms];
        mObj.sprite.position.x = mObj.baseX + Math.sin(t * 0.16 + mObj.phase) * 4.5;
        mObj.sprite.material.color.setRGB(clamp(mistR, 0, 1), clamp(mistG, 0, 1), clamp(mistB, 0, 1));
        mObj.sprite.material.opacity = mistOp;
      }
    }

    return {
      isNight: function () {
        return nightMode;
      },
      toggleDayNight: function () {
        nightMode = !nightMode;
      },
      isOrbiting: function () {
        return orbitEnabled;
      },
      toggleOrbit: function () {
        orbitEnabled = !orbitEnabled;
        if (orbitEnabled) {
          orbitPhase = Math.asin(clamp(currentYaw / MAX_YAW, -1, 1));
        }
      },
      getYawNormalized: function () {
        return clamp(currentYaw / MAX_YAW, -1, 1);
      },
      setYawNormalized: function (norm) {
        orbitEnabled = false;
        targetYaw = clamp(norm, -1, 1) * MAX_YAW;
      },
      onTap: function (nx, ny) {
        var spreadX = 52 * clamp(camera.aspect, 0.52, 1.35);
        var tx = (nx - 0.5) * spreadX + Math.sin(currentYaw) * 18;
        var ty = lerp(38, 16, clamp(ny, 0.06, 0.72));
        var tz = -32 - Math.random() * 14;
        if (Math.random() < 0.20) {
          launchFirework(tx, Math.max(ty, 30), tz - 4, {
            type: "grandSanshaku",
            isGrand: true,
            scale: 1.52,
            flightTime: 1.38
          });
        } else {
          launchFirework(tx, ty, tz);
        }
      },
      draw: function (ctx, w, h, t) {
        var rawDt = lastTime ? clamp(t - lastTime, 0.004, 0.045) : (1 / 60);
        lastTime = t;
        // 帧步长低通平滑：吸收浏览器 VSync 毫秒级抖动，保证镜头、水波与花火匀速丝滑
        smoothDt = rawDt > 0.036 ? rawDt : lerp(smoothDt, rawDt, 0.28);
        var dt = smoothDt;

        updateScene(dt, t);

        // 原生贴合显示屏物理分辨率（仅对超 4K 多屏做 3840 安全上限保护），释放极致高清画质
        var maxDim = 3840;
        var scale = Math.min(1, maxDim / Math.max(w, h));
        var rw = Math.max(64, Math.round(w * scale));
        var rh = Math.max(64, Math.round(h * scale));

        if (renderer.domElement.width !== rw || renderer.domElement.height !== rh) {
          renderer.setSize(rw, rh, false);
        }
        var aspect = rw / rh;
        var targetFov = aspect < 1 ? clamp(48 + (1 - aspect) * 34, 48, 68) : 48;
        if (Math.abs(camera.aspect - aspect) > 0.001 || Math.abs(camera.fov - targetFov) > 0.05) {
          camera.aspect = aspect;
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }
        // 倒影贴图无损轻量化（0.38x，长边封顶 640px：经水面 6 层波纹与 3 次光锥拉丝后肉眼几乎无差异，省 ~55% 反射片元负载）
        var rtScale = Math.min(0.38, 640 / Math.max(rw, rh));
        var rtW = Math.max(128, Math.round(rw * rtScale));
        var rtH = Math.max(128, Math.round(rh * rtScale));
        if (reflRT.width !== rtW || reflRT.height !== rtH) {
          reflRT.setSize(rtW, rtH);
        }
        // 1:1 原生分辨率线性 HDR 主缓冲 + 轻量抗锯齿光学辉光缓冲（封顶 440px，兼顾细腻光晕与低 GPU 负载）
        if (hdrRT.width !== rw || hdrRT.height !== rh) {
          hdrRT.setSize(rw, rh);
        }
        var bScale = Math.min(0.22, 440 / Math.max(rw, rh));
        var bW = Math.max(64, Math.round(rw * bScale));
        var bH = Math.max(64, Math.round(rh * bScale));
        if (bloomRT1.width !== bW || bloomRT1.height !== bH) {
          bloomRT1.setSize(bW, bH);
          bloomRT2.setSize(bW, bH);
        }

        // Pass 1：渲染 16-bit 线性 HDR 平面镜面反射贴图（完整保留 >1.0 烟花与灯火能量供水面光锥采样）
        mirrorCamera.fov = camera.fov;
        mirrorCamera.aspect = aspect;
        mirrorCamera.updateProjectionMatrix();
        mirrorCamera.position.set(camera.position.x, -camera.position.y, camera.position.z);
        mirrorCamera.up.set(0, 1, 0);
        mirrorCamera.lookAt(lastPivotX, -lastPivotY, PIVOT_Z);
        mirrorCamera.rotateZ(-smoothRoll);
        mirrorCamera.updateMatrixWorld(true);

        reflMatrix.copy(reflBiasMatrix)
          .multiply(mirrorCamera.projectionMatrix)
          .multiply(mirrorCamera.matrixWorldInverse);

        waterMesh.visible = false;
        nearShoreGroup.visible = false;
        crowdGroup.visible = false;
        skyDome.position.copy(mirrorCamera.position);
        particleMat.uniforms.uScale.value = rtH * 0.58;
        particleMat.uniforms.uViewport.value.set(rtW, rtH);
        renderer.setRenderTarget(reflRT);
        renderer.clear();
        renderer.render(scene, mirrorCamera);

        // Pass 2：恢复前景与河面，1:1 原生分辨率渲染至线性 HDR 主缓冲
        waterMesh.visible = true;
        nearShoreGroup.visible = true;
        crowdGroup.visible = true;
        skyDome.position.copy(camera.position);
        particleMat.uniforms.uScale.value = rh * 0.50;
        particleMat.uniforms.uViewport.value.set(rw, rh);
        renderer.setRenderTarget(hdrRT);
        renderer.clear();
        renderer.render(scene, camera);

        // Pass 3：4-tap 抗锯齿预滤波 + 软膝提取线性 HDR 超亮高光（烟花焰心、爆闪、弯月、水面强反光光锥）
        postQuad.material = hdrBrightMat;
        hdrBrightMat.uniforms.uSceneTex.value = hdrRT.texture;
        hdrBrightMat.uniforms.uTexel.value.set(1 / rw, 1 / rh);
        renderer.setRenderTarget(bloomRT1);
        renderer.render(postScene, postCamera);

        // Pass 4 & 5：水平 + 垂直零跳格 1:1 逐像素 9-tap 高斯光学辉光散射
        postQuad.material = hdrBlurMat;
        hdrBlurMat.uniforms.uTex.value = bloomRT1.texture;
        hdrBlurMat.uniforms.uDir.value.set(1.0 / bW, 0);
        renderer.setRenderTarget(bloomRT2);
        renderer.render(postScene, postCamera);

        hdrBlurMat.uniforms.uTex.value = bloomRT2.texture;
        hdrBlurMat.uniforms.uDir.value.set(0, 1.0 / bH);
        renderer.setRenderTarget(bloomRT1);
        renderer.render(postScene, postCamera);

        // Pass 6：合成 HDR 辉光 + 暗部层次分离 + 电影 ACES Filmic 色调映射输出至屏幕
        postQuad.material = hdrCompositeMat;
        hdrCompositeMat.uniforms.uSceneTex.value = hdrRT.texture;
        hdrCompositeMat.uniforms.uBloomTex.value = bloomRT1.texture;
        hdrCompositeMat.uniforms.uInvRes.value.set(1 / rw, 1 / rh);
        hdrCompositeMat.uniforms.uTime.value = t;
        renderer.setRenderTarget(null);
        renderer.render(postScene, postCamera);

        ctx.drawImage(renderer.domElement, 0, 0, w, h);
      }
    };
  }

  window.createHanabiFestivalWallpaper = createHanabiFestivalWallpaper;
})();
