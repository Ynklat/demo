import { lerp } from "./math.js";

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

export { buildCurvedBandGeometry, buildKirizumaRoofGeometry, buildYosemuneRoofGeometry, buildKatanagareRoofGeometry, buildCurvedArcSpanGeometry };
