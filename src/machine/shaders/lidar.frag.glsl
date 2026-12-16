varying vec3 vColor;
void main(){
  float r=length(gl_PointCoord-.5);
  gl_FragColor=vec4(vColor,.34*(1.-smoothstep(.32,.5,r)));
}
