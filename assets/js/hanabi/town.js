import { clamp, lerp } from "./math.js";
import { buildKirizumaRoofGeometry, buildYosemuneRoofGeometry, buildKatanagareRoofGeometry } from "./geometry.js";
import { WINDOW_VERT, WINDOW_FRAG, BILLBOARD_GLOW_VERT, BILLBOARD_GLOW_FRAG } from "./town-shaders.js";
import { BUILDING_VERT, BUILDING_FRAG } from "./building-shaders.js";

function createTown({ textures, scene, moonDir, fog, fwPosArr, fwColArr, fwIntArr, rand }) {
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
      if (obj instanceof THREE.Mesh && obj.geometry && obj.material) {
        var bucket = matBuckets.get(obj.material);
        if (!bucket) {
          bucket = [];
          matBuckets.set(obj.material, bucket);
        }
        bucket.push(obj);
      } else if (obj instanceof THREE.Sprite && obj.material) {
        obj.matrixWorld.decompose(tmpPos, tmpQuat, tmpScale);
        var c = obj.material.color || new THREE.Color(0xffffff);
        glowSpecs.push({
          x: tmpPos.x, y: tmpPos.y, z: tmpPos.z,
          w: tmpScale.x, h: tmpScale.y,
          r: c.r, g: c.g, b: c.b,
          alpha: obj.material.opacity !== undefined ? obj.material.opacity : 1.0
        });
      } else if (obj instanceof THREE.Line && obj.geometry) {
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

  function updateWindows(dt, t, nightFactor) {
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
  }

  return { buildingMats, updateWindows, BAY_CENTER_Z, unitBoxGeo };
}

export { createTown };
