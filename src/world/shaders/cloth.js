// Linen: laundry, flags and the apartment's curtains. A loose weave with slubs,
// matt, and thin: the sun and the sky behind it come through, so a sheet against
// the light glows and its folds, twice as thick, stay darker.
export const CLOTH_PARS = /* glsl */`
uniform sampler2D uNoise;
varying vec3 vClothP;
float ppThread = 0.5;
`;

export const CLOTH_SURFACE = /* glsl */`
{
  // threads both ways, from one tileable noise stretched along each (fades with its mipmaps)
  vec2 q = vec2(vClothP.x + vClothP.z * 0.7, vClothP.y);
  float warp = texture2D(uNoise, q * vec2(4.6, 0.17)).g;
  float weft = texture2D(uNoise, q.yx * vec2(5.3, 0.21) + 0.37).g;
  ppThread = 0.5 * (warp + weft);
  diffuseColor.rgb *= 0.88 + 0.24 * ppThread;
}
`;

/** After lights_fragment_end: what comes through from the far side. */
export const CLOTH_LIGHT = /* glsl */`
{
  // the open weave lets more by where the threads are thin
  float thin = 0.75 + 0.5 * (1.0 - ppThread);
  vec3 dye = sqrt(max(diffuseColor.rgb, vec3(0.0)));   // light takes the colour on its way through
  vec3 through = vec3(0.0);
#if NUM_DIR_LIGHTS > 0
  // directLight still holds the sun, already dimmed by the shadow map
  through += directLight.color * max(dot(-normal, directLight.direction), 0.0) * 0.42;
#endif
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
  through += getIBLIrradiance(-normal) * 0.36;
#endif
  reflectedLight.directDiffuse += through * dye * diffuseColor.rgb * thin * RECIPROCAL_PI;
}
`;
