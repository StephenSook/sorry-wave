// Orthographic rays are parallel, including when the camera pans to a record.
uniform vec3 uSize;
varying vec3 vBack;
varying vec3 vTowardEye;

void main() {
  vBack = position + 0.5 * uSize;
  vTowardEye = normalize(inverse(modelViewMatrix)[2].xyz);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
