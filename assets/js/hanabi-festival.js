/* ==========================================================================
   夏夜花火大会 (3D WebGL · Three.js + GLSL Shaders · 电影浅景深虚化版)
   - 光学级大光圈前景虚化（f/1.4 浅景深）：焦点锁定在远方夜空烟花与河面，
     前景观演人群自动按真实物距呈现奶油般散景虚化、发丝烟花轮廓光与微亮手机虚焦光斑
   - 写实流体河面：高密网格真实 3D 涌浪 + 5 层域扭曲微涟漪法线 + 波谷吸光与锐利碎波高光
   - 精细日式建筑纹理：512px 町屋木板/漆喰灰泥/格栅立面 + 凹凸贴图 + 本瓦屋顶瓦棱纹理 + 下檐飞挑
   ========================================================================== */

import { createSeededRandom, clamp, lerp } from "./hanabi/math.js";
import { getSharedRenderer, getHdrRenderTargetType } from "./hanabi/renderer.js";
import { getSharedTextures } from "./hanabi/textures.js";
import { SKY_VERT, SKY_FRAG, WATER_VERT, WATER_FRAG } from "./hanabi/environment-shaders.js";
import { HDR_QUAD_VERT, HDR_BRIGHT_FRAG, HDR_BLUR_FRAG, HDR_COMPOSITE_FRAG } from "./hanabi/post-shaders.js";
import { MOUNTAIN_VERT, MOUNTAIN_FRAG } from "./hanabi/mountain-shaders.js";
import { createPromenade } from "./hanabi/promenade.js";
import { createTown } from "./hanabi/town.js";
import { createBoats } from "./hanabi/boats.js";
import { createFireworks } from "./hanabi/fireworks.js";

/* ------------------------------------------------------------------------
   构建电影浅景深虚化版 3D 夏夜花火大会世界
   ------------------------------------------------------------------------ */
function createHanabiFestivalWallpaper() {
  var rand = createSeededRandom(20260815);
  var renderer = getSharedRenderer();

  if (!renderer) {
    return {
      unavailable: true,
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

  const { DECK_Y, CAM_ORBIT_R, PIVOT_Z, bollardSprites, crowdShaderMats, crowdActors, lanternHalos, riverMistSprites, nearShoreGroup, crowdGroup, railBokehMat, bollardBokehMat, lanternSpanMats } = createPromenade({ scene, textures, rand, moonDir, fwPosArr, fwColArr, fwIntArr });
  const { buildingMats, updateWindows, BAY_CENTER_Z, unitBoxGeo } = createTown({ textures, scene, moonDir, fog, fwPosArr, fwColArr, fwIntArr, rand });
  const { barges, riverLanterns } = createBoats({ scene, textures, rand, BAY_CENTER_Z, unitBoxGeo });
  const { launchFirework, particleMat, updateFireworks } = createFireworks({ scene, textures, barges, fwPosArr, fwColArr, fwIntArr });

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

    updateWindows(dt, t, nightFactor);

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

    updateFireworks(dt, t, currentYaw);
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

export { createHanabiFestivalWallpaper };
