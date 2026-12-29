import { createSeededRandom } from "./math.js";
import { createBokehRailingTexture, createBokehBollardPair, createBokehLanternSpanPair, createP6BokehSilhouette, createSoftTreelineTexture } from "./bokeh.js";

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

export { getSharedTextures };
