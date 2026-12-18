// Based on the three.js volume rendering example pattern (VolumeRenderShader1, MIT).
uniform highp sampler3D uDensity;
uniform vec3 uSize;
uniform vec3 uGold;
uniform float uCut;
varying vec3 vBack;
varying vec3 vTowardEye;

float toFace(float p, float dir, float size) {
  if (abs(dir) < 0.000001) return 1e6;
  return ((dir > 0.0 ? size : 0.0) - p) / dir;
}

void main() {
  // The camera stays above the floor. End each ray at the date plane or a side,
  // whichever comes first. A back face above the cut has no visible segment.
  float span = min(toFace(vBack.x, vTowardEye.x, uSize.x),
                   toFace(vBack.y, vTowardEye.y, uSize.y));
  span = min(span, (min(uCut, uSize.z) - vBack.z) / vTowardEye.z);
  if (span <= 0.0) discard;

  float steps = min(48.0, ceil(48.0 * span / uSize.z));
  float stride = span / steps;
  float alpha = 0.0;
  for (int i = 0; i < 48; i++) {
    if (float(i) >= steps || alpha >= 0.6) break;
    vec3 p = vBack + (float(i) + 0.5) * stride * vTowardEye;
    float density = texture(uDensity, p / uSize).r;
    alpha += (1.0 - alpha) * density * stride * 0.025;
  }
  gl_FragColor = vec4(uGold, alpha);
  #include <colorspace_fragment>
}
