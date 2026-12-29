import { lerp, clamp } from "./math.js";
import { SPARK_VERT, SPARK_FRAG } from "./spark-shaders.js";

function createFireworks({ scene, textures, barges, fwPosArr, fwColArr, fwIntArr }) {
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

  function explodeShell(sh, currentYaw) {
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

  function updateFireworks(dt, t, currentYaw) {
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
        explodeShell(sh, currentYaw);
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
  }

  return { launchFirework, particleMat, updateFireworks };
}

export { createFireworks };
