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

export { SPARK_VERT, SPARK_FRAG };
