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

export { getSharedRenderer, getHdrRenderTargetType };
