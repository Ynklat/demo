import { createSeededRandom, clamp } from "./math.js";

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

export { createBokehRailingTexture, createBokehBollardPair, createBokehLanternSpanPair, createP6BokehSilhouette, createSoftTreelineTexture };
