import { buildCurvedBandGeometry, buildCurvedArcSpanGeometry } from "./geometry.js";
import { BOKEH_RAIL_VERT, BOKEH_CROWD_FRAG, BOKEH_STATIC_VERT, BOKEH_PERSON_VERT, BOKEH_PERSON_FRAG, BOKEH_LANTERN_VERT } from "./bokeh-shaders.js";
import { lerp } from "./math.js";

function createPromenade({ scene, textures, rand, moonDir, fwPosArr, fwColArr, fwIntArr }) {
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


  return { DECK_Y, CAM_ORBIT_R, PIVOT_Z, bollardSprites, crowdShaderMats, crowdActors, lanternHalos, riverMistSprites, nearShoreGroup, crowdGroup, railBokehMat, bollardBokehMat, lanternSpanMats };
}

export { createPromenade };
