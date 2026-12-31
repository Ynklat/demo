function createBoats({ scene, textures, rand, BAY_CENTER_Z, unitBoxGeo }) {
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


  return { barges, riverLanterns };
}

export { createBoats };
