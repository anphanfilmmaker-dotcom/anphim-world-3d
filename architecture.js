import * as T from 'three';
import {createGhibliTreeParts, getGhibliCanopyMaterial} from './ghibli-foliage.js';
import {createAnPhim3DLogo} from './anphim-logo-3d.js';

let _archBushGeo = null;
function getArchBushGeo() {
  if (!_archBushGeo) _archBushGeo = createGhibliTreeParts('bush').canopy;
  return _archBushGeo;
}

/**
 * World-space tri-planar procedural architectural surface shader (ZERO extra draw calls,
 * ZERO external network textures, works seamlessly on BoxGeometry, ExtrudeGeometry & batched meshes).
 * Kinds: 'plaster' | 'stone' | 'wood' | 'terracotta' | 'roof' | 'glass'
 */
export function applyArchSurface(material, kind = 'plaster') {
  if (!material || material.userData?.archSurfaceApplied === kind) return material;
  material.userData = {...(material.userData || {}), archSurfaceApplied: kind};
  if (kind === 'glass') {
    material.roughness = Math.min(material.roughness ?? 0.24, 0.14);
    material.metalness = Math.max(material.metalness ?? 0.12, 0.22);
  }
  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile(shader, renderer);
    shader.vertexShader = 'varying vec3 vArchWPos;\nvarying vec3 vArchWNorm;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
       {
         vec4 awp = vec4(transformed, 1.0);
         vec3 awn = objectNormal;
         #ifdef USE_INSTANCING
           awp = instanceMatrix * awp;
           awn = mat3(instanceMatrix) * awn;
         #endif
         vArchWPos = (modelMatrix * awp).xyz;
         vArchWNorm = normalize(mat3(modelMatrix) * awn);
       }`
    );

    let commonHelpers = `
      varying vec3 vArchWPos;
      varying vec3 vArchWNorm;
      float archHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
      float archNoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(archHash(i), archHash(i + vec2(1.0, 0.0)), f.x),
                   mix(archHash(i + vec2(0.0, 1.0)), archHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float archFbm(vec2 p){
        float v = 0.0, a = 0.5;
        mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
        for(int i = 0; i < 3; i++){ v += a * archNoise(p); p = m * p * 2.04 + vec2(3.7, 7.1); a *= 0.5; }
        return v;
      }
      vec2 archTriUV(vec3 p, vec3 n){
        vec3 an = abs(n);
        if (an.y > 0.72) return p.xz;
        return (an.x > an.z) ? vec2(p.z, p.y) : vec2(p.x, p.y);
      }
    `;

    let colorSnippet = '';
    let roughSnippet = '';
    let glassReflSnippet = '';

    if (kind === 'plaster') {
      colorSnippet = `
        {
          float camD = length(vViewPosition);
          float fade = 1.0 - smoothstep(55.0, 175.0, camD);
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          float fw = fwidth(uv.x) + fwidth(uv.y);
          float aaFade = clamp(1.0 - fw * 1.4, 0.0, 1.0) * fade;
          // Architectural travertine / limestone cladding panels on walls (1.65m x 0.85m staggered courses)
          float isWall = 1.0 - step(0.72, abs(vArchWNorm.y));
          float pRow = floor(uv.y / 0.85);
          vec2 pCell = vec2(uv.x / 1.65 + mod(pRow, 2.0) * 0.5, uv.y / 0.85);
          vec2 pId = floor(pCell);
          vec2 pF = fract(pCell);
          float jX = smoothstep(0.0, 0.018, pF.x) * smoothstep(0.0, 0.018, 1.0 - pF.x);
          float jY = smoothstep(0.0, 0.032, pF.y) * smoothstep(0.0, 0.032, 1.0 - pF.y);
          float joint = isWall * (1.0 - jX * jY) * 0.16 * aaFade;
          float panelTone = isWall * (archHash(pId) - 0.5) * 0.11 * fade;
          // Tactile hand-troweled stucco plaster grain & subtle mineral variation
          float broad = archFbm(uv * 0.38) - 0.5;
          float fine  = archNoise(uv * 6.5) - 0.5;
          float micro = archNoise(uv * 22.0) - 0.5;
          // Warm architectural grounding near building base
          float groundAO = mix(0.86, 1.0, smoothstep(0.0, 1.8, vArchWPos.y));
          float modAmt = (broad * 0.18 + fine * 0.12 + micro * 0.07 + panelTone - joint) * fade;
          diffuseColor.rgb *= groundAO * (1.0 + modAmt);
          diffuseColor.rgb *= mix(vec3(0.97, 0.98, 1.02), vec3(1.04, 0.99, 0.92), clamp(broad + 0.5, 0.0, 1.0) * 0.45 * fade);
        }
      `;
      roughSnippet = `
        {
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          roughnessFactor = clamp(roughnessFactor + (archNoise(uv * 4.5) - 0.5) * 0.24, 0.58, 0.96);
        }
      `;
    } else if (kind === 'stone') {
      colorSnippet = `
        {
          float camD = length(vViewPosition);
          float fade = 1.0 - smoothstep(50.0, 165.0, camD);
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          float fw = fwidth(uv.x) + fwidth(uv.y);
          float aaFade = clamp(1.0 - fw * 1.6, 0.0, 1.0) * fade;
          // Bold coursed carved ashlar stone blocks (0.48m course height x 1.15m staggered length)
          float row = floor(uv.y / 0.48);
          float stagger = mod(row, 2.0) * 0.5;
          vec2 cell = vec2(uv.x / 1.15 + stagger, uv.y / 0.48);
          vec2 cid = floor(cell);
          vec2 cf = fract(cell);
          float mortarX = smoothstep(0.0, 0.032, cf.x) * smoothstep(0.0, 0.032, 1.0 - cf.x);
          float mortarY = smoothstep(0.0, 0.062, cf.y) * smoothstep(0.0, 0.062, 1.0 - cf.y);
          float mortar = (1.0 - mortarX * mortarY) * aaFade;
          float blockTone = (archHash(cid) - 0.5) * 0.18;
          float grit = (archFbm(uv * 3.8) - 0.5) * 0.15 + (archNoise(uv * 18.0) - 0.5) * 0.09;
          diffuseColor.rgb *= (1.0 + (blockTone + grit) * fade - mortar * 0.26);
        }
      `;
      roughSnippet = `
        {
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          roughnessFactor = clamp(roughnessFactor + (archNoise(uv * 5.5) - 0.5) * 0.24, 0.62, 0.98);
        }
      `;
    } else if (kind === 'wood') {
      colorSnippet = `
        {
          float camD = length(vViewPosition);
          float fade = 1.0 - smoothstep(48.0, 150.0, camD);
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          float plankIdx = floor(uv.x / 0.22);
          float plankF = fract(uv.x / 0.22);
          float seam = 1.0 - smoothstep(0.0, 0.065, plankF) * smoothstep(0.0, 0.065, 1.0 - plankF);
          float plankTone = (archHash(vec2(plankIdx, floor(uv.y / 2.2))) - 0.5) * 0.18;
          float grain = (archNoise(vec2(uv.x * 18.0, uv.y * 1.6 + plankIdx * 3.7)) - 0.5) * 0.18;
          diffuseColor.rgb *= (1.0 + (plankTone + grain - seam * 0.26) * fade);
        }
      `;
      roughSnippet = `
        {
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          roughnessFactor = clamp(roughnessFactor + (archNoise(vec2(uv.x * 14.0, uv.y * 1.5)) - 0.5) * 0.24, 0.48, 0.90);
        }
      `;
    } else if (kind === 'terracotta') {
      colorSnippet = `
        {
          float camD = length(vViewPosition);
          float fade = 1.0 - smoothstep(55.0, 170.0, camD);
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          // Warm kiln-fired clay barrel-tile flutes & horizontal overlapping courses
          float rib = sin(uv.x * 19.0) * 0.5 + 0.5;
          float courseF = fract(uv.y * 2.5);
          float overlap = 1.0 - smoothstep(0.0, 0.12, courseF);
          float mottle = (archFbm(uv * 1.5) - 0.5) * 0.20;
          diffuseColor.rgb *= (1.0 + ((rib - 0.5) * 0.20 - overlap * 0.17 + mottle) * fade);
        }
      `;
    } else if (kind === 'roof') {
      colorSnippet = `
        {
          float camD = length(vViewPosition);
          float fade = 1.0 - smoothstep(55.0, 170.0, camD);
          vec2 uv = archTriUV(vArchWPos, vArchWNorm);
          float seamF = fract(uv.x / 0.85);
          float seam = 1.0 - smoothstep(0.0, 0.048, seamF) * smoothstep(0.0, 0.048, 1.0 - seamF);
          float panelTone = (archHash(vec2(floor(uv.x / 0.85), floor(uv.y / 2.2))) - 0.5) * 0.14;
          float grain = (archNoise(uv * 7.5) - 0.5) * 0.09;
          diffuseColor.rgb *= (1.0 + (panelTone + grain - seam * 0.22) * fade);
        }
      `;
    } else if (kind === 'glass') {
      if (!material.userData.uGlassWalkFade) material.userData.uGlassWalkFade = { value: 0.0 };
      shader.uniforms.uGlassWalkFade = material.userData.uGlassWalkFade;
      shader.uniforms.uGlassSky = archGlassUniforms.uGlassSky;
      shader.uniforms.uGlassSkyLoaded = archGlassUniforms.uGlassSkyLoaded;
      shader.uniforms.uGlassSunStrength = archGlassUniforms.uGlassSunStrength;
      shader.uniforms.uGlassSunDir = archGlassUniforms.uGlassSunDir;
      commonHelpers += '\nuniform float uGlassWalkFade;\nuniform sampler2D uGlassSky;\nuniform float uGlassSkyLoaded;\nuniform float uGlassSunStrength;\nuniform vec3 uGlassSunDir;\n';
      colorSnippet = `
        {
          // Clean, sleek architectural tinted deep moss-green glass (ZERO fake horizontal stripes or blinds!)
          float softGrad = mix(0.88, 1.06, clamp(vArchWPos.y / 26.0, 0.0, 1.0));
          diffuseColor.rgb *= mix(softGrad, 1.0, uGlassWalkFade);
        }
      `;
      glassReflSnippet = `
        {
          // Real architectural curtain-wall glass: Schlick Fresnel mirror reflection of the ACTUAL stylized campus sky panorama
          // (same Ghibli cerulean + fluffy clouds as the sky dome), ground/city bounce below the horizon, sharp sun glint, day/night aware.
          vec3 gView = normalize(cameraPosition - vArchWPos);
          vec3 gNorm = normalize(vArchWNorm);
          if (!gl_FrontFacing) gNorm = -gNorm;
          // Subtle large-pane waviness (real float-glass distortion) so reflections never look like flat paint
          vec2 gWave = vec2(archNoise(vArchWPos.xy * 0.55 + vArchWPos.zz * 0.31), archNoise(vArchWPos.zy * 0.52 + 7.3)) - 0.5;
          vec3 gNormW = normalize(gNorm + vec3(gWave.x, gWave.y * 0.5, gWave.y) * 0.035);
          vec3 gRefl = reflect(-gView, gNormW);
          float cosV = clamp(dot(gNorm, gView), 0.0, 1.0);
          float gFres = 0.06 + 0.94 * pow(1.0 - cosV, 4.0);
          float dayF = smoothstep(0.08, 0.24, uGlassSunStrength);

          // Sky above the horizon
          float h = clamp(gRefl.y, 0.0, 1.0);
          vec3 skyCol = mix(vec3(0.62, 0.86, 0.99), vec3(0.20, 0.55, 0.93), smoothstep(0.0, 0.70, h));
          if (uGlassSkyLoaded > 0.5) {
            vec3 rd = normalize(gRefl + vec3(0.0, 0.035, 0.0));
            vec2 suv = vec2(fract(atan(rd.z, -rd.x) / 6.2831853 + 1.0), clamp(1.0 - acos(clamp(rd.y, -1.0, 1.0)) / 3.14159265, 0.002, 0.998));
            vec3 photo = texture2D(uGlassSky, suv).rgb;
            float lum = dot(photo, vec3(0.299, 0.587, 0.114));
            float blueChroma = clamp((photo.b - photo.r) * 3.1, 0.0, 1.0);
            float cloudMask = clamp(smoothstep(0.10, 0.68, 1.0 - blueChroma) * smoothstep(0.30, 0.66, lum), 0.0, 1.0);
            vec3 cloudCol = mix(vec3(0.76, 0.87, 0.98), vec3(1.0, 0.99, 0.97), smoothstep(0.40, 0.84, lum));
            skyCol = mix(skyCol, cloudCol, cloudMask);
          }
          vec3 nightSky = mix(vec3(0.05, 0.08, 0.17), vec3(0.10, 0.15, 0.30), h);
          skyCol = mix(nightSky, skyCol, dayF);
          // Below the horizon: soft green campus / ground bounce (darker, like real glass reflecting lawns & trees)
          vec3 groundCol = mix(vec3(0.16, 0.24, 0.13), vec3(0.30, 0.38, 0.24), smoothstep(-0.55, 0.0, gRefl.y)) * mix(0.35, 1.0, dayF);
          vec3 reflCol = mix(groundCol, skyCol, smoothstep(-0.06, 0.05, gRefl.y));
          // Tint the mirror reflection by the glass body colour (deep moss-green coated glazing)
          vec3 tintC = clamp(diffuseColor.rgb * 2.6, 0.0, 1.0);
          reflCol *= mix(vec3(1.0), tintC, 0.24);

          // Sharp sun glint on the pane
          vec3 hv = normalize(normalize(uGlassSunDir) + gView);
          float glint = pow(max(dot(gNormW, hv), 0.0), 220.0) * 2.4 + pow(max(dot(gNormW, hv), 0.0), 28.0) * 0.18;

          float camD = length(cameraPosition - vArchWPos);
          float farFade = 1.0 - smoothstep(320.0, 820.0, camD) * 0.65;
          float sideScale = gl_FrontFacing ? 1.0 : 0.14;
          float reflScale = mix(1.0, 0.32, uGlassWalkFade) * sideScale * farFade;
          // After dark the panes stop acting like mirrors: the lit rooms behind them take over
          float nightF = 1.0 - dayF;
          float reflAmt = clamp(0.40 + gFres * 0.58, 0.0, 0.90) * reflScale * mix(1.0, 0.28, nightF);
          // Deepen the glass body a touch so the mirrored sky & clouds read with real contrast
          gl_FragColor.rgb *= mix(1.0, 0.82, reflScale * dayF);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, reflCol, reflAmt);
          gl_FragColor.rgb += vec3(1.0, 0.97, 0.88) * glint * dayF * reflScale;

          // ===== NIGHT: warm lit interiors behind the glass =====
          // No invented rectangles: the real mullion/frame geometry already draws the window grid, so the interior light
          // is a SOFT, continuous field (rooms fading into each other, a few dimmer areas) that never cuts across a frame.
          if (nightF > 0.01) {
            float facade = 1.0 - smoothstep(0.55, 0.85, abs(gNorm.y));          // walls only, never roofs/skylights
            float along = abs(gNorm.x) > abs(gNorm.z) ? vArchWPos.z : vArchWPos.x;
            vec2 fp = vec2(along, vArchWPos.y);
            // Broad room-to-room brightness (5-8 m scale) + soft dimmer zones (offices with lights off), all smooth
            float roomN = archNoise(fp * vec2(0.16, 0.22) + vec2(vArchWPos.x * 0.013, vArchWPos.z * 0.017) * 9.0);
            float dimN  = archNoise(fp * vec2(0.09, 0.13) + 31.7);
            float level = mix(0.55, 1.0, roomN) * mix(0.30, 1.0, smoothstep(0.22, 0.48, dimN));
            // Gentle ceiling-light pools along each floor (smooth sine, no hard bands)
            float pools = 0.90 + 0.10 * sin(along * 1.35 + vArchWPos.y * 0.4) * sin(vArchWPos.y * 2.05);
            vec3 roomCol = mix(vec3(1.00, 0.72, 0.40), vec3(1.00, 0.90, 0.72), archNoise(fp * 0.07 + 5.3));
            vec3 interior = roomCol * level * pools;
            float glowAmt = nightF * facade * (gl_FrontFacing ? 1.0 : 0.6) * mix(1.0, 0.35, uGlassWalkFade);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, interior, glowAmt * 0.86);
          }
          gl_FragColor.a *= mix(1.0, 0.60, uGlassWalkFade);
        }
      `;
    }

    shader.fragmentShader = commonHelpers + shader.fragmentShader;
    if (colorSnippet) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n${colorSnippet}`
      );
    }
    if (roughSnippet) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\n${roughSnippet}`
      );
    }
    if (glassReflSnippet) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `${glassReflSnippet}\n#include <dithering_fragment>`
      );
    }
  };
  material.customProgramCacheKey = () => `anphim-arch-surface-v4-${kind}`;
  return material;
}

/**
 * Shared uniforms for architectural glass reflections. main.js wires these to the live sky dome uniforms
 * (sky panorama texture, sun strength for day/night, sun direction) so every pane reflects the real sky.
 */
export const archGlassUniforms = (globalThis.__anphimArchGlassUniforms ||= {
  uGlassSky: { value: null },
  uGlassSkyLoaded: { value: 0 },
  uGlassSunStrength: { value: 0.28 },
  uGlassSunDir: { value: new T.Vector3(-0.476, 0.774, 0.417) }
});

export function createArchitecture(P) {
  const mat = (key, rough = 0.8) => new T.MeshStandardMaterial({
    color: P.colors[key] || '#ffffff',
    roughness: rough,
    metalness: key === 'glass' ? 0.12 : 0
  });
  const cloneArch = (source, extraUserData = null) => {
    const c = source.clone();
    const surfaceKind = source.userData?.archSurfaceApplied;
    c.userData = {...(extraUserData || {})};
    if (surfaceKind) applyArchSurface(c, surfaceKind);
    return c;
  };

  const M = {
    cream: applyArchSurface(mat('plaster'), 'plaster'),
    stone: applyArchSurface(mat('stone'), 'stone'),
    glass: applyArchSurface(mat('glass', 0.16), 'glass'),
    moss: mat('brandMoss'),
    orange: applyArchSurface(mat('brandOrange', 0.6), 'terracotta'),
    dark: applyArchSurface(mat('frame'), 'roof'),
    metal: applyArchSurface(mat('asphalt'), 'roof'),
    white: applyArchSurface(mat('roadMarking'), 'plaster'),
    walk: applyArchSurface(new T.MeshStandardMaterial({ color: P.colors.walk || '#dca658', roughness: 0.82 }), 'wood'),
    terracotta: applyArchSurface(new T.MeshStandardMaterial({ color: P.colors.terracotta || '#b76e4b', roughness: 0.86 }), 'terracotta'),
    roofDark: applyArchSurface(new T.MeshStandardMaterial({ color: '#1e293b', roughness: 0.38, metalness: 0.20 }), 'roof'),
    solarFrame: new T.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.35, metalness: 0.60 }),
    solarCell: new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.15, metalness: 0.85 }),
    bankGreen: applyArchSurface(new T.MeshStandardMaterial({ color: 0x1b5e20, roughness: 0.45 }), 'plaster'),
    supabaseGreen: new T.MeshStandardMaterial({ color: '#3ECF8E', roughness: 0.20, metalness: 0.20, emissive: '#166534', emissiveIntensity: 0.25 }),
    supabaseDark: new T.MeshStandardMaterial({ color: '#249361', roughness: 0.25, metalness: 0.20, emissive: '#0f3f20', emissiveIntensity: 0.15 }),
    metaBlue: new T.MeshStandardMaterial({ color: '#0081FB', roughness: 0.25, metalness: 0.35 }),
    gold: new T.MeshStandardMaterial({ color: P.colors.brass || '#C4A469', roughness: 0.30, metalness: 0.80 })
  };
  M.glass.color.set(P.colors.referenceGlass || '#1F5A4A'); // approved deep moss-green architectural glass

  const boxes = new Map();
  // Khối lớn (thân nhà, cánh nhà, tấm mái) được bo 4 cạnh đứng để ra dáng "chunky" như ảnh tham chiếu; chi tiết nhỏ vẫn là hộp vuông.
  // Hình bo nằm trong mặt phẳng XZ, đùn theo Y và canh giữa quanh gốc, đúng quy ước của BoxGeometry.
  // Mặt bên lùi vào 0.008: nhiều chi tiết (cánh kính, băng tường) được dựng trùng mặt với thân nhà, lùi vào để chúng luôn nằm trên, không bị chớp mặt.
  function chunkyBox(w, h, d) {
    const r = Math.min(0.45, w * 0.12, d * 0.12), hw = w / 2 - 0.008, hd = d / 2 - 0.008, shape = new T.Shape();
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0);
    shape.lineTo(hw, hd - r);
    shape.absarc(hw - r, hd - r, r, 0, Math.PI / 2);
    shape.lineTo(-hw + r, hd);
    shape.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI);
    shape.lineTo(-hw, -hd + r);
    shape.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5);
    const geo = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 3 });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -h / 2, 0);
    // Trả về BufferGeometry thường: main.js nhận diện "vai" HQ bằng geometry.type === 'ExtrudeGeometry'
    return new T.BufferGeometry().copy(geo);
  }
  function box(g, w, h, d, x, y, z, m = M.cream) {
    const chunky = w >= 2.4 && d >= 2.4 && h >= 0.15 && m !== M.glass, k = [w, h, d, chunky].join('/');
    if (!boxes.has(k)) boxes.set(k, chunky ? chunkyBox(w, h, d) : new T.BoxGeometry(w, h, d));
    const b = new T.Mesh(boxes.get(k), m);
    b.position.set(x, y + h / 2, z);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    return b;
  }

  function cylinder(g, r, h, x, y, z, m = M.stone, n = 16) {
    const b = new T.Mesh(new T.CylinderGeometry(r, r, h, n), m);
    b.position.set(x, y + h / 2, z);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    return b;
  }

  function beam(g, a, b, w, d, m) {
    const A = new T.Vector3(...a), B = new T.Vector3(...b);
    const mesh = new T.Mesh(new T.BoxGeometry(w, A.distanceTo(B), d), m);
    mesh.position.copy(A.clone().add(B).multiplyScalar(0.5));
    mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), B.sub(A).normalize());
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  }

  function sign(g, text, w, h, x, y, z, bgColor = P.colors.brandMoss, textColor = P.colors.plaster) {
    if (typeof document === 'undefined') {
      const mesh = new T.Mesh(new T.PlaneGeometry(w, h), M.moss);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    }
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 192;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 1024, 192);
    ctx.fillStyle = textColor;
    ctx.font = 'bold 125px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 512, 100, 980);
    const tx = new T.CanvasTexture(c);
    tx.colorSpace = T.SRGBColorSpace;
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tx }));
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  }

  function windows(g, w, h, d, x, y, z, rows = 2, cols = 4, glassMat = M.glass) {
    const alongX = w >= d;
    const pane = box(g, w, h, d, x, y, z, glassMat);
    pane.userData.windowPane = {alongX, rows, cols};
    if (glassMat?.userData?.hqFloor1Glass) {
      pane.userData.hqFloor1Glass = true;
      pane.userData.noBatch = true;
    }
    if (alongX) {
      for (let i = 0; i <= cols; i++) box(g, 0.07, h + 0.1, d + 0.04, x - w / 2 + i * w / cols, y - 0.04, z, M.cream);
      for (let i = 1; i < rows; i++) box(g, w + 0.06, 0.065, d + 0.05, x, y + i * h / rows, z, M.cream);
    } else {
      for (let i = 0; i <= cols; i++) box(g, w + 0.04, h + 0.1, 0.07, x, y - 0.04, z - d / 2 + i * d / cols, M.cream);
      for (let i = 1; i < rows; i++) box(g, w + 0.05, 0.065, d + 0.06, x, y + i * h / rows, z, M.cream);
    }
  }

  function front(g, w, h, d, rows = 2, cols = 4) {
    windows(g, w - 0.45, h - 0.6, 0.07, 0, 0.3, d / 2 + 0.025, rows, cols);
  }

  function entry(g, w, z, h = 2) {
    windows(g, w, h, 0.12, 0, 0.1, z, 1, 2);
    box(g, w + 0.5, 0.18, 1.1, 0, h + 0.12, z + 0.35, M.orange);
  }

  function shell(g, w, h, d, rows = 2, cols = 4) {
    box(g, w, h, d, 0, 0, 0);
    front(g, w, h, d, rows, cols);
    windows(g, 0.07, h - 0.7, d - 0.5, w / 2 + 0.025, 0.3, 0, rows, cols);
    box(g, w + 0.25, 0.2, d + 0.25, 0, h, 0);
  }

  // ==========================================
  // --- STYLIZED 5-LAYER PARCEL PREFAB KIT ---
  // ==========================================

  // Layer 1: Courtyard Apron Pad with Curb & Perimeter Shading
  function apronPad(g, w, d, options = {}) {
    const curbW = options.curbWidth || 0.22;
    const curbH = options.curbHeight || 0.08;
    const padThickness = options.padThickness || 0.12;
    const padMat = options.material || M.walk;
    const curbMat = options.curbMaterial || M.stone;
    const entranceW = options.entranceWidth || 3.2;

    // 1. Warm Apron Slab (Tầng sân gạch cam ấm tiếp địa)
    box(g, w, padThickness, d, 0, 0, 0, padMat);

    // 2. Perimeter Stone Curb (Bó vỉa đá xám ấm)
    // Back curb
    box(g, w + curbW * 2, curbH, curbW, 0, padThickness, -d / 2 - curbW / 2, curbMat);
    // Left curb
    box(g, curbW, curbH, d, -w / 2 - curbW / 2, padThickness, 0, curbMat);
    // Right curb
    box(g, curbW, curbH, d, w / 2 + curbW / 2, padThickness, 0, curbMat);
    // Front curb wings
    const frontWingW = (w - entranceW) / 2;
    if (frontWingW > 0.3) {
      box(g, frontWingW, curbH, curbW, -w / 2 + frontWingW / 2, padThickness, d / 2 + curbW / 2, curbMat);
      box(g, frontWingW, curbH, curbW, w / 2 - frontWingW / 2, padThickness, d / 2 + curbW / 2, curbMat);
    }
  }

  // Layer 2 & 3: Chunky Stylized Massing Body & Parapet
  function stylizedShell(g, w, h, d, options = {}) {
    const plinthH = options.plinthHeight || 0.40;
    const plinthExt = options.plinthExtend || 0.16;
    const parapetH = options.parapetHeight || 0.42;
    const parapetExt = options.parapetExtend || 0.30; // >= 0.28m chunky overhang
    const beltLevels = options.beltLevels || [];
    const bodyMat = options.bodyMaterial || M.cream;
    const plinthMat = options.plinthMaterial || M.stone;
    const trimMat = options.trimMaterial || M.orange;

    // Plinth base
    box(g, w + plinthExt * 2, plinthH, d + plinthExt * 2, 0, 0, 0, plinthMat);
    // Main wall body
    const bodyH = h - plinthH;
    box(g, w, bodyH, d, 0, plinthH, 0, bodyMat);

    // Dark belt courses
    for (const by of beltLevels) {
      if (by > plinthH && by < h) {
        box(g, w + 0.10, 0.14, d + 0.10, 0, by, 0, M.moss);
        box(g, w + 0.14, 0.05, d + 0.14, 0, by + 0.045, 0, trimMat);
      }
    }

    // Chunky Parapet
    box(g, w + parapetExt * 1.4, 0.16, d + parapetExt * 1.4, 0, h - 0.04, 0, plinthMat);
    box(g, w + parapetExt * 2, parapetH, d + parapetExt * 2, 0, h + 0.10, 0, bodyMat);
    box(g, w + parapetExt * 2 + 0.06, 0.08, d + parapetExt * 2 + 0.06, 0, h + 0.10 + parapetH, 0, trimMat);
    // Recessed roof surface
    box(g, w + 0.08, 0.04, d + 0.08, 0, h + 0.06, 0, M.stone);
  }

  // Layer 4: Recessed Glazing (Deep Teal Window Units)
  function recessedWindows(g, w, h, d, x, y, z, rows = 2, cols = 4, options = {}) {
    const glassMat = options.glassMaterial || M.glass;
    const mullionMat = options.mullionMaterial || M.cream;
    const sillMat = M.stone;
    const isSide = options.axis === 'z';
    const depth = options.depth || 0.14;
    const bottomY = y - h / 2;
    const topY = y + h / 2;

    if (!isSide) {
      // Mặt trước / sau (Front / Back): w theo trục X, h theo trục Y
      // 1. Tấm kính teal thanh mảnh phẳng chuẩn ở cao độ từ bottomY tới topY
      box(g, w, h, 0.06, x, bottomY, z, glassMat).userData.windowPane = {alongX:true, rows, cols};

      // 2. Nan chia ô cửa sổ (mullions) viền nổi chia khung thanh thoát
      for (let c = 1; c < cols; c++) {
        box(g, 0.08, h, 0.08, x - w / 2 + c * (w / cols), bottomY, z, mullionMat);
      }
      for (let r = 1; r < rows; r++) {
        box(g, w, 0.08, 0.08, x, bottomY + r * (h / rows) - 0.04, z, mullionMat);
      }

      // 3. Gờ bậu cửa đá (sill) và nẹp trên (lintel) ôm khít chuẩn xác
      box(g, w + 0.16, 0.14, depth + 0.08, x, bottomY - 0.14, z, sillMat);
      box(g, w + 0.16, 0.12, depth + 0.04, x, topY, z, mullionMat);
    } else {
      // Mặt bên hông (Side facade): thickness theo trục X, h theo trục Y, w theo trục Z
      // 1. Tấm kính teal thanh mảnh phẳng chuẩn
      box(g, 0.06, h, w, x, bottomY, z, glassMat).userData.windowPane = {alongX:false, rows, cols};

      // 2. Nan chia ô cửa sổ
      for (let c = 1; c < cols; c++) {
        box(g, 0.08, h, 0.08, x, bottomY, z - w / 2 + c * (w / cols), mullionMat);
      }
      for (let r = 1; r < rows; r++) {
        box(g, 0.08, 0.08, w, x, bottomY + r * (h / rows) - 0.04, z, mullionMat);
      }

      // 3. Gờ bậu cửa đá (sill) và nẹp trên (lintel)
      box(g, depth + 0.08, 0.14, w + 0.16, x, bottomY - 0.14, z, sillMat);
      box(g, depth + 0.04, 0.12, w + 0.16, x, topY, z, mullionMat);
    }
  }

  // Layer 5: Roof Kitbash (Solar Arrays, HVAC Chillers, Planters)
  function roofKitbash(g, w, d, y, options = {}) {
    // Photovoltaic Solar Array
    if (options.solar !== false) {
      const numPanels = options.solarCount || 2;
      const startX = options.solarStartX || -w * 0.22;
      for (let i = 0; i < numPanels; i++) {
        const sx = startX + i * 2.1;
        const sz = options.solarZ || -d * 0.14;
        box(g, 1.8, 0.08, 2.6, sx, y + 0.28, sz, M.solarFrame);
        box(g, 1.65, 0.06, 2.45, sx, y + 0.34, sz, M.solarCell);
        for (let gx = -0.55; gx <= 0.55; gx += 0.38) {
          box(g, 0.02, 0.02, 2.45, sx + gx, y + 0.38, sz, M.white);
        }
      }
    }

    // Heavy Industrial HVAC Unit
    if (options.hvac !== false) {
      const hx = options.hvacX || w * 0.24;
      const hz = options.hvacZ || -d * 0.18;
      box(g, 2.0, 1.2, 1.6, hx, y + 0.08, hz, M.metal);
      box(g, 2.1, 0.10, 1.7, hx, y + 1.28, hz, M.dark);
      cylinder(g, 0.40, 0.12, hx - 0.50, y + 1.32, hz, M.dark, 16);
      cylinder(g, 0.40, 0.12, hx + 0.50, y + 1.32, hz, M.dark, 16);
      cylinder(g, 0.32, 0.04, hx - 0.50, y + 1.40, hz, M.stone, 12);
      cylinder(g, 0.32, 0.04, hx + 0.50, y + 1.40, hz, M.stone, 12);
    }

    // Rooftop Greenery Planter (botanical airy shrub style matching Campus foliage!)
    if (options.planter) {
      const px = options.planterX || -w * 0.24;
      const pz = options.planterZ || d * 0.22;
      box(g, 2.2, 0.38, 1.1, px, y + 0.08, pz, M.cream);
      box(g, 2.0, 0.08, 0.9, px, y + 0.42, pz, M.stone);
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      for (const [ox, sc, ry] of [[-0.52, 0.52, 0.3], [0.02, 0.58, 1.8], [0.54, 0.50, 3.1]]) {
        const bm = new T.Mesh(bGeo, leafMat);
        bm.position.set(px + ox, y + 0.44, pz);
        bm.rotation.y = ry;
        bm.scale.setScalar(sc);
        bm.castShadow = bm.receiveShadow = true;
        g.add(bm);
      }
    }
  }


  // -------------------------------------------------------------
  // HELPER DỰNG BỤI CÂY LOW-POLY CRYSTAL / FACETED BUSH (CHUẨN THEO ẢNH MẪU SẾP GỬI)
  // -------------------------------------------------------------
  function createFacetedBush(options = {}) {
    const bush = new T.Group();
    bush.name = 'faceted-crystal-bush';

    // Tông màu xanh gradient low-poly: xanh lục bảo tươi, xanh ngọc sáng và xanh rừng sâu
    const bushGreenMat = new T.MeshStandardMaterial({
      color: 0x2FA84F,
      roughness: 0.62,
      metalness: 0.05,
      flatShading: true
    });

    const bushBrightMat = new T.MeshStandardMaterial({
      color: 0x4CD97B,
      roughness: 0.55,
      metalness: 0.05,
      flatShading: true
    });

    const bushDeepMat = new T.MeshStandardMaterial({
      color: 0x1A5C30,
      roughness: 0.70,
      metalness: 0.05,
      flatShading: true
    });

    const trunkMat = new T.MeshStandardMaterial({
      color: 0x4A3728,
      roughness: 0.85,
      flatShading: true
    });

    const potMat = new T.MeshStandardMaterial({
      color: 0xDDD0BA, // Màu chậu đá sa thạch đồng bộ với sảnh đón
      roughness: 0.75,
      flatShading: true
    });

    const s = options.scale || 1.0;
    const rot = options.rotY || 0;

    // 1. Chậu cây đá hình bát giác thanh lịch (Octagonal Planter Pot)
    const potGeo = new T.CylinderGeometry(0.30 * s, 0.24 * s, 0.22 * s, 8);
    const potMesh = new T.Mesh(potGeo, potMat);
    potMesh.position.y = 0.11 * s;
    potMesh.castShadow = true;
    potMesh.receiveShadow = true;
    bush.add(potMesh);

    // Gốc cây gỗ nhỏ
    const trunkGeo = new T.CylinderGeometry(0.06 * s, 0.08 * s, 0.35 * s, 6);
    const trunkMesh = new T.Mesh(trunkGeo, trunkMat);
    trunkMesh.position.y = 0.26 * s;
    trunkMesh.castShadow = true;
    bush.add(trunkMesh);

    // 2. Cụm tán lá tơi tự nhiên đồng bộ 100% với hệ cây Campus (ghibli-foliage.js, bỏ low-poly crystal!)
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    const c1 = new T.Mesh(bGeo, leafMat);
    c1.position.y = 0.26 * s;
    c1.rotation.y = rot;
    c1.scale.set(0.68 * s, 0.92 * s, 0.68 * s);
    c1.castShadow = c1.receiveShadow = true;
    bush.add(c1);

    const c2 = new T.Mesh(bGeo, leafMat);
    c2.position.y = 0.62 * s;
    c2.rotation.y = rot + 1.45;
    c2.scale.set(0.52 * s, 0.72 * s, 0.52 * s);
    c2.castShadow = c2.receiveShadow = true;
    bush.add(c2);

    return bush;
  }

  // -------------------------------------------------------------
  // HELPER DỰNG DẢI HÀNG RÀO BỤI CÂY SHRUB HEDGES (CHUẨN THEO ẢNH MẪU SẾP GỬI)
  // Màu sắc chuẩn 100% theo bảng màu chung dự án AN PHIM (campus-palette.json)
  // -------------------------------------------------------------
  function createShrubHedgeRow(options = {}) {
    const hedge = new T.Group();
    hedge.name = options.name || 'shrub-hedge-row';

    const length = options.length || 5.4;      // Chiều dài dải hàng rào (m)
    const baseHeight = options.height || 0.88; // Chiều cao trung bình (m)
    const baseDepth = options.depth || 0.62;   // Bề dày hàng rào (m)

    // Palette lá cây đồng bộ tuyệt đối với campus-palette.json:
    // canopyDark (#386B43), canopyMid (#4C8050), canopyLight (#79A85F), soil (#8D795A)
    const colDark = P.colors.canopyDark || '#386B43';
    const colMid = P.colors.canopyMid || '#4C8050';
    const colLight = P.colors.canopyLight || '#79A85F';
    const colStem = 0x4A3728;
    const colSoil = P.colors.soil || '#8D795A';

    const matDark = new T.MeshStandardMaterial({
      color: colDark,
      roughness: 0.86,
      metalness: 0.0,
      flatShading: true
    });
    const matMid = new T.MeshStandardMaterial({
      color: colMid,
      roughness: 0.84,
      metalness: 0.0,
      flatShading: true
    });
    const matLight = new T.MeshStandardMaterial({
      color: colLight,
      roughness: 0.80,
      metalness: 0.0,
      flatShading: true
    });
    const stemMat = new T.MeshStandardMaterial({
      color: colStem,
      roughness: 0.92,
      flatShading: true
    });
    const soilMat = new T.MeshStandardMaterial({
      color: colSoil,
      roughness: 0.98,
      flatShading: true
    });

    // 1. Thảm đất / rãnh mùn bồn cây bên dưới (Mulch Soil Bed)
    const soilGeo = new T.BoxGeometry(length + 0.12, 0.04, baseDepth * 0.78);
    const soilMesh = new T.Mesh(soilGeo, soilMat);
    soilMesh.position.y = 0.02;
    soilMesh.receiveShadow = true;
    soilMesh.userData.isShrubHedge = true;
    hedge.add(soilMesh);

    // 2. Các cành nhánh gỗ bên dưới (Woody Branch Stems) lộ ra tự nhiên ở chân bụi cây
    const numStems = Math.floor(length / 0.5);
    const stemStep = length / (numStems + 1);
    for (let i = 1; i <= numStems; i++) {
      const sx = -length / 2 + i * stemStep;
      const branchCount = 2 + (i % 2);
      for (let b = 0; b < branchCount; b++) {
        const branchGeo = new T.CylinderGeometry(0.016, 0.024, 0.34, 5);
        const branchMesh = new T.Mesh(branchGeo, stemMat);
        const angZ = ((b - (branchCount - 1) / 2) * 0.24) + Math.sin(i * 3.1) * 0.12;
        const angX = Math.cos(i * 2.7 + b) * 0.15;
        branchMesh.rotation.z = angZ;
        branchMesh.rotation.x = angX;
        branchMesh.position.set(sx + (b - 0.5) * 0.07, 0.17, Math.sin(i * 4.2 + b) * 0.06);
        branchMesh.castShadow = true;
        branchMesh.receiveShadow = true;
        branchMesh.userData.isShrubHedge = true;
        hedge.add(branchMesh);
      }
    }

    // 3. Hàng rào bụi lá tơi tự nhiên đồng bộ 100% với hệ cây Campus (bỏ 74 quả cầu low-poly!)
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    const count = Math.max(4, Math.round(length / 0.65));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const cx = -length / 2 + t * length;
      const seed = Math.sin(i * 12.9898 + 45.123) * 43758.5453;
      const rnd1 = seed - Math.floor(seed);
      const rnd2 = ((seed * 1.37) - Math.floor(seed * 1.37));
      const m = new T.Mesh(bGeo, leafMat);
      m.position.set(cx, 0.06, (rnd2 - 0.5) * 0.10);
      m.rotation.y = rnd1 * Math.PI * 2;
      const scXZ = 0.56 + rnd1 * 0.18;
      const scY = (baseHeight / 0.92) * (0.85 + rnd2 * 0.25);
      m.scale.set(scXZ, scY, Math.max(0.45, baseDepth * 0.55));
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.isShrubHedge = true;
      hedge.add(m);
    }

    return hedge;
  }

  // -------------------------------------------------------------
  // HELPER DỰNG BẢNG HIỆU 3D NỔI CHỮ "BANK" (Extruded 3D Titanium Gray Letters on Emerald Fascia)
  // -------------------------------------------------------------
  function create3DBankSignage(targetGroup, posX, posY, posZ) {
    const lettersGroup = new T.Group();
    lettersGroup.name = 'bank-3d-prominent-signage';
    lettersGroup.userData.toggleKey = 'sign';

    // Vật liệu chữ BANK: Xám titan kim loại sang trọng (Titanium / Platinum Metallic Gray) theo yêu cầu của Sếp
    const grayMat = new T.MeshStandardMaterial({
      color: 0xCFD5DC,
      roughness: 0.28,
      metalness: 0.45,
      emissive: 0x22262a,
      emissiveIntensity: 0.20
    });

    // Khung viền bảng hiệu kim loại
    const frameMat = new T.MeshStandardMaterial({
      color: 0x363D45,
      roughness: 0.32,
      metalness: 0.65
    });

    // Nền bảng hiệu: Xanh lục bảo tài chính cao cấp (Financial Deep Emerald Green)
    const emeraldMat = new T.MeshStandardMaterial({
      color: 0x0B4D2B,
      roughness: 0.35,
      metalness: 0.15
    });

    const extrudeSettings = {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.012,
      bevelSegments: 2
    };

    // Chữ B
    function makeB(w = 0.52, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.16;
      const midY = h * 0.5;
      s.moveTo(0, 0);
      s.lineTo(w - r, 0);
      s.quadraticCurveTo(w, 0, w, r * 0.8);
      s.quadraticCurveTo(w, midY - 0.02, w - 0.08, midY);
      s.quadraticCurveTo(w, midY + 0.02, w, midY + r * 0.8);
      s.quadraticCurveTo(w, h, w - r, h);
      s.lineTo(0, h);
      s.closePath();

      const topHole = new T.Path();
      const pad = t * 0.95;
      topHole.moveTo(t, midY + 0.04);
      topHole.lineTo(w - t - 0.08, midY + 0.04);
      topHole.quadraticCurveTo(w - t, midY + 0.04, w - t, midY + 0.10);
      topHole.lineTo(w - t, h - pad - 0.06);
      topHole.quadraticCurveTo(w - t, h - pad, w - t - 0.08, h - pad);
      topHole.lineTo(t, h - pad);
      topHole.closePath();
      s.holes.push(topHole);

      const botHole = new T.Path();
      botHole.moveTo(t, pad);
      botHole.lineTo(w - t - 0.08, pad);
      botHole.quadraticCurveTo(w - t, pad, w - t, pad + 0.06);
      botHole.lineTo(w - t, midY - 0.10);
      botHole.quadraticCurveTo(w - t, midY - 0.04, w - t - 0.08, midY - 0.04);
      botHole.lineTo(t, midY - 0.04);
      botHole.closePath();
      s.holes.push(botHole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ A
    function makeA(w = 0.52, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const hw = w * 0.5;
      const topW = 0.14;
      const htw = topW * 0.5;
      s.moveTo(0, 0);
      s.lineTo(t * 1.15, 0);
      s.lineTo(w * 0.26, h * 0.30);
      s.lineTo(w * 0.74, h * 0.30);
      s.lineTo(w - t * 1.15, 0);
      s.lineTo(w, 0);
      s.lineTo(hw + htw, h);
      s.lineTo(hw - htw, h);
      s.closePath();

      const hole = new T.Path();
      hole.moveTo(w * 0.31, h * 0.41);
      hole.lineTo(w * 0.69, h * 0.41);
      hole.lineTo(hw, h - t * 1.2);
      hole.closePath();
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ N
    function makeN(w = 0.50, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      s.moveTo(0, 0);
      s.lineTo(t, 0);
      s.lineTo(t, h - t * 1.8);
      s.lineTo(w - t, 0);
      s.lineTo(w, 0);
      s.lineTo(w, h);
      s.lineTo(w - t, h);
      s.lineTo(w - t, t * 1.8);
      s.lineTo(t, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ K
    function makeK(w = 0.48, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      s.moveTo(0, 0);
      s.lineTo(t, 0);
      s.lineTo(t, h * 0.36);
      s.lineTo(w - t * 0.8, 0);
      s.lineTo(w, 0);
      s.lineTo(t + 0.14, h * 0.46);
      s.lineTo(w, h);
      s.lineTo(w - t * 0.9, h);
      s.lineTo(t, h * 0.56);
      s.lineTo(t, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // 1. Hộp bảng hiệu nổi 3D (3D Facade Sign Box)
    // Khung viền kim loại xám sẫm
    box(lettersGroup, 4.20, 1.05, 0.22, 0, 0, 0, frameMat);
    // Tấm nền xanh lục bảo tài chính lọt lòng
    box(lettersGroup, 3.98, 0.86, 0.25, 0, 0, 0.02, emeraldMat);
    // Gờ chỉ vát viền xám sáng trang trí trên và dưới
    box(lettersGroup, 4.24, 0.05, 0.27, 0, 0.49, 0.02, grayMat);
    box(lettersGroup, 4.24, 0.05, 0.27, 0, -0.49, 0.02, grayMat);
    // 2 chấu đèn chiếu LED nhỏ trên nóc bảng
    box(lettersGroup, 0.14, 0.06, 0.16, -1.2, 0.54, 0.08, grayMat);
    box(lettersGroup, 0.14, 0.06, 0.16, 1.2, 0.54, 0.08, grayMat);

    // 2. Lắp đặt 4 con chữ 3D BANK nổi màu xám
    const letters = [
      { geo: makeB(), w: 0.52 },
      { geo: makeA(), w: 0.52 },
      { geo: makeN(), w: 0.50 },
      { geo: makeK(), w: 0.48 }
    ];

    const gap = 0.24;
    const totalW = letters.reduce((sum, item) => sum + item.w, 0) + (letters.length - 1) * gap;
    let currX = -totalW * 0.5;

    letters.forEach(item => {
      const mesh = new T.Mesh(item.geo, grayMat);
      mesh.position.set(currX, -0.31, 0.12);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lettersGroup.add(mesh);
      currX += item.w + gap;
    });

    lettersGroup.position.set(posX, posY, posZ);
    targetGroup.add(lettersGroup);
  }

  // ==========================================
  // --- PILOT 1A: APPROVED STYLIZED BANK ---
  // ==========================================
  function bankBuilding() {
    const g = new T.Group();
    g.name = 'approved-stylized-bank';

    // 1. Tầng 1: Courtyard Apron & Curb (14.2m x 12.0m)
    apronPad(g, 14.2, 12.0, { entranceWidth: 4.2 });

    // 2. Stepped Plinth (Bậc tam cấp sảnh chính chuẩn xác, phẳng phiu)
    // Bậc 1 (chân thềm thấp nhất, vươn ra xa nhất đón khách):
    box(g, 7.2, 0.12, 0.60, 0, 0.00, 5.50, M.stone);
    // Bậc 2 (bậc giữa):
    box(g, 6.8, 0.12, 0.60, 0, 0.12, 4.95, M.stone);
    // Bậc 3 (sảnh dừng trên cùng rộng rãi, cốt sàn cao nhất):
    box(g, 6.4, 0.14, 1.25, 0, 0.24, 4.35, M.stone);
    box(g, 6.2, 0.02, 1.15, 0, 0.31, 4.35, M.walk);

    // 3. Khối sảnh giao dịch chính (Main Banking Hall: 9.6m x 6.4m x 8.0m)
    stylizedShell(g, 9.6, 6.4, 8.0, {
      parapetExtend: 0.32,
      beltLevels: [3.4]
    });

    // 4. Khối văn phòng phụ (Executive Wing bên phải giật cấp: 4.0m x 4.8m x 6.2m)
    const wingG = new T.Group();
    wingG.userData.toggleKey = 'executiveWing';
    box(wingG, 4.0, 0.35, 6.2, 5.6, 0, -0.6, M.stone);
    box(wingG, 3.8, 4.4, 6.0, 5.6, 0.35, -0.6, M.cream);
    box(wingG, 4.2, 0.38, 6.4, 5.6, 4.75, -0.6, M.stone);
    box(wingG, 4.3, 0.08, 6.5, 5.6, 5.10, -0.6, M.orange);
    // Side wing punch windows
    recessedWindows(wingG, 2.6, 1.4, 0.1, 5.6, 2.4, 2.42, 1, 2);
    recessedWindows(wingG, 2.6, 1.4, 0.1, 5.6, 4.0, 2.42, 1, 2);
    g.add(wingG);

    // 5. Cổng sảnh Colonnade Bề Thế & Mái đón AN PHIM Orange Canopy
    const porticoG = new T.Group();
    porticoG.userData.toggleKey = 'portico';
    // Bố trí 4 cột trụ cổ điển chia 2 cặp đối xứng hai bên, giải phóng hoàn toàn lối vào chính giữa rộng 3.3m:
    const columnPositions = [-2.55, -1.65, 1.65, 2.55];
    for (const x of columnPositions) {
      // Chân đế cột đá sa thạch
      box(porticoG, 0.54, 0.22, 0.54, x, 0.35, 4.45, M.stone);
      // Thân cột chính vững chãi màu kem sa thạch
      box(porticoG, 0.44, 3.85, 0.44, x, 0.57, 4.45, M.cream);
      // Vòng chỉ cam thanh lịch dưới đầu cột
      box(porticoG, 0.48, 0.06, 0.48, x, 4.36, 4.45, M.orange);
      // Đầu cột vát gờ trang trí (Abacus Capital)
      box(porticoG, 0.56, 0.18, 0.56, x, 4.42, 4.45, M.stone);
    }
    // Dầm văng chính (Architrave / Cornice) kết nối qua đỉnh các cột:
    box(porticoG, 6.6, 0.45, 1.25, 0, 4.60, 4.45, M.stone);
    box(porticoG, 6.7, 0.08, 1.30, 0, 4.83, 4.45, M.orange);

    // Mái đón sảnh chữ U màu cam AN PHIM Canopy:
    box(porticoG, 6.2, 0.22, 1.70, 0, 3.55, 4.75, M.orange);
    box(porticoG, 5.9, 0.06, 0.10, 0, 3.64, 5.58, M.white); // Gờ chỉ LED trắng mặt trước
    // Cụm đèn downlight âm trần sảnh chiếu sáng lối vào:
    cylinder(porticoG, 0.18, 0.04, -0.90, 3.42, 4.70, M.white, 12);
    cylinder(porticoG, 0.18, 0.04, 0.90, 3.42, 4.70, M.white, 12);
    g.add(porticoG);

    // 6. BỘ CHỮ 3D NỔI "BANK" ĐÙN KHỐI VÀNG KIM TRÊN NỀN LỤC BẢO SANG TRỌNG
    create3DBankSignage(g, 0, 5.30, 4.50);

    // 7. Cửa sảnh kính ra vào chính và vách kính thông tầng
    // Khung vòm sảnh bao quanh cửa
    box(g, 0.12, 2.75, 0.16, -1.55, 0.35, 4.05, M.stone);
    box(g, 0.12, 2.75, 0.16, 1.55, 0.35, 4.05, M.stone);
    box(g, 3.22, 0.14, 0.16, 0, 3.05, 4.05, M.stone);
    // Cửa kính lớn 2 cánh ra vào sảnh:
    windows(g, 2.98, 2.70, 0.10, 0, 0.35, 4.04, 1, 2);
    // Tay nắm kim loại màu cam thương hiệu cho 2 cánh cửa:
    box(g, 0.04, 0.65, 0.06, -0.08, 1.30, 4.12, M.orange);
    box(g, 0.04, 0.65, 0.06, 0.08, 1.30, 4.12, M.orange);

    // Dải cửa sổ kính tầng trên và vách hông
    recessedWindows(g, 7.8, 1.6, 0.1, 0, 5.1, 4.02, 1, 4, { depth: 0.18 });
    recessedWindows(g, 5.8, 1.8, 0.1, -4.82, 3.6, 0, 1, 3, { depth: 0.18, axis: 'z' });

    // 8. BỤI CÂY LOW-POLY CRYSTAL FACETED (CÂY TINH THỂ ĐA DIỆN) THEO YÊU CẦU CỦA SẾP
    const bushesG = new T.Group();
    bushesG.userData.toggleKey = 'bushes';
    // Cụm cây tinh thể phía bên trái thềm sảnh đối xứng gọn gàng:
    const bushL1 = createFacetedBush({ scale: 1.25, rotY: 0.4 });
    bushL1.position.set(-3.5, 0.12, 4.8);
    bushesG.add(bushL1);
    const bushL2 = createFacetedBush({ scale: 0.95, rotY: 1.9 });
    bushL2.position.set(-3.5, 0.12, 5.5);
    bushesG.add(bushL2);

    // Cụm cây tinh thể phía bên phải thềm sảnh đối xứng:
    const bushR1 = createFacetedBush({ scale: 1.25, rotY: 2.5 });
    bushR1.position.set(3.5, 0.12, 4.8);
    bushesG.add(bushR1);
    const bushR2 = createFacetedBush({ scale: 0.95, rotY: 4.1 });
    bushR2.position.set(3.5, 0.12, 5.5);
    bushesG.add(bushR2);
    g.add(bushesG);

    // Outdoor ATM Kiosk đặt gọn vào góc phải, tách rời hoàn toàn không dính tường (Clearance > 20cm)
    const atmG = new T.Group();
    atmG.userData.toggleKey = 'atm';
    const atmX = 5.50;
    const atmZ = 3.60;
    box(atmG, 1.0, 2.2, 0.8, atmX, 0.12, atmZ, M.dark);
    box(atmG, 1.15, 0.14, 0.95, atmX, 2.32, atmZ, M.orange); // Mái che vát cam
    box(atmG, 0.70, 0.50, 0.04, atmX, 1.35, atmZ + 0.42, M.glass); // Màn hình ATM kính xanh
    box(atmG, 0.55, 0.12, 0.20, atmX, 0.95, atmZ + 0.46, M.metal); // Bàn phím & khe thẻ kim loại
    box(atmG, 0.70, 0.06, 0.04, atmX, 1.85, atmZ + 0.42, M.orange); // Dải đèn LED thương hiệu
    g.add(atmG);

    // Patio Table & Yellow Umbrella tách biệt hoàn toàn ra khỏi tường (Cách tường > 1.0m)
    const patioG = new T.Group();
    patioG.userData.toggleKey = 'patio';
    const patioX = -5.80;
    const patioZ = 5.20;
    cylinder(patioG, 0.50, 0.06, patioX, 0.75, patioZ, M.stone, 16);
    cylinder(patioG, 0.05, 0.70, patioX, 0.12, patioZ, M.metal, 8);
    cylinder(patioG, 0.22, 0.38, patioX, 0.12, patioZ - 0.65, M.orange, 12);
    cylinder(patioG, 0.22, 0.38, patioX, 0.12, patioZ + 0.65, M.orange, 12);
    cylinder(patioG, 0.04, 2.4, patioX, 0.12, patioZ, M.white, 8);
    const umbrellaCone = new T.Mesh(new T.ConeGeometry(1.05, 0.45, 16), M.walk);
    umbrellaCone.position.set(patioX, 2.35, patioZ);
    umbrellaCone.castShadow = true;
    patioG.add(umbrellaCone);
    g.add(patioG);


    // 9. Rooftop Kitbash
    const roofG = new T.Group();
    roofG.userData.toggleKey = 'roofEquipment';
    roofKitbash(roofG, 9.6, 8.0, 6.4, {
      solar: true,
      solarCount: 2,
      solarStartX: -2.8,
      hvac: true,
      hvacX: 2.2,
      hvacZ: -1.6,
      planter: true,
      planterX: -2.4,
      planterZ: 1.8
    });
    g.add(roofG);

    // 10. Navigation Socket
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 5.8);
    g.add(socket);

    return g;
  }

  // ==========================================
  // --- PILOT 1B: SUNKEN TUNNEL STAIRWELL ENTRANCE (LỐI XUỐNG HẦM KHO DỰ TRỮ ÂM ĐẤT) ---
  // Nhìn từ trên: mặt cỏ phẳng bình thường, chỉ có đường hầm cầu thang đi xuống + vòm đá + cửa kính khóa an ninh.
  // Khi bấm vào: cutaway-animator.js mở ra Đại Hầm Ngầm khổng lồ bên dưới + lối bí mật đi dưới Ngân Hàng.
  // ==========================================
  function vaultBuilding() {
    const g = new T.Group();
    g.name = 'secure-cash-vault';

    // Procedural stone-paver tile texture (texture gạch đá kiến trúc cho nền sân dày nâng cao)
    const tileCv = document.createElement('canvas');
    tileCv.width = 512; tileCv.height = 512;
    const tCtx = tileCv.getContext('2d');
    tCtx.fillStyle = '#a8a092'; // mortar joint color
    tCtx.fillRect(0, 0, 512, 512);
    const tilePalette = ['#ded8cc', '#d4cebf', '#e5dfd3', '#cbc4b5', '#dad3c6'];
    const rows = 8, cols = 4, cellH = 512 / rows, cellW = 512 / cols;
    for (let r = 0; r < rows; r++) {
      const xOff = (r % 2) * (cellW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const px = c * cellW + xOff;
        const py = r * cellH;
        const colIdx = Math.abs((r * 7 + c * 13)) % tilePalette.length;
        tCtx.fillStyle = tilePalette[colIdx];
        tCtx.fillRect(px + 3, py + 3, cellW - 6, cellH - 6);
        // Subtle bevel highlight on top-left edge of each stone tile
        tCtx.fillStyle = 'rgba(255,255,255,0.18)';
        tCtx.fillRect(px + 3, py + 3, cellW - 6, 3);
        tCtx.fillRect(px + 3, py + 3, 3, cellH - 6);
      }
    }
    const stoneTileTex = new T.CanvasTexture(tileCv);
    stoneTileTex.wrapS = stoneTileTex.wrapT = T.RepeatWrapping;
    stoneTileTex.colorSpace = T.SRGBColorSpace;
    stoneTileTex.anisotropy = 8;

    const podiumH         = 0.18; // Nền đá nguyên khối mỏng gọn 0.18m, không cần bậc thang bước lên!
    const slateWallMat    = new T.MeshStandardMaterial({ color: 0x3b4856, roughness: 0.85, metalness: 0.14 });
    const plazaStoneMat   = new T.MeshStandardMaterial({ map: stoneTileTex, color: 0xf4f0e8, roughness: 0.82 });
    const podiumEdgeMat   = new T.MeshStandardMaterial({ color: 0xc2b9a8, roughness: 0.86 });
    const orangeAccentMat = new T.MeshStandardMaterial({ color: 0xe8833a, roughness: 0.40, metalness: 0.18 });
    const stairMat        = new T.MeshStandardMaterial({ color: 0xc5c0b5, roughness: 0.84 });
    const stairAltMat     = new T.MeshStandardMaterial({ color: 0xafa99e, roughness: 0.86 });
    const darkTunnelMat   = new T.MeshStandardMaterial({ color: 0x0f151e, roughness: 0.95 });
    const brushedSteelMat = new T.MeshStandardMaterial({ color: 0xb0bac4, roughness: 0.28, metalness: 0.78 });
    const escStepMat      = new T.MeshStandardMaterial({ color: 0x64748b, roughness: 0.36, metalness: 0.65 });
    const rubberRailMat   = new T.MeshStandardMaterial({ color: 0xe8833a, roughness: 0.46, metalness: 0.15 });
    const archSteelMat    = new T.MeshStandardMaterial({ color: 0xe8833a, roughness: 0.36, metalness: 0.22 });
    const domeGlassMat    = new T.MeshStandardMaterial({
      color: 0x10a39a,
      roughness: 0.08,
      metalness: 0.22,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: T.DoubleSide
    });
    const balGlassMat     = new T.MeshStandardMaterial({
      color: 0x93d9eb,
      roughness: 0.10,
      metalness: 0.25,
      transparent: true,
      opacity: 0.44,
      depthWrite: false
    });
    const glassDoorMat    = new T.MeshStandardMaterial({
      color: 0x26899b,
      roughness: 0.12,
      metalness: 0.35,
      transparent: true,
      opacity: 0.68
    });
    const warmLedMat  = new T.MeshStandardMaterial({ color: 0xffd78a, emissive: 0xffb84d, emissiveIntensity: 2.4 });
    const whiteLedMat = new T.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 2.2 });
    const greenLedMat = new T.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10b981, emissiveIntensity: 2.2 });

    // =========================================================================
    // 1. SINGLE MONOLITHIC STONE-TILED PODIUM SLAB (1 tấm nguyên khối duy nhất khoét lỗ cầu thang, UV đồng nhất 100%, dày 0.18m, không bậc bước!)
    // =========================================================================
    {
      const x0 = -5.2, x1 = 5.2, z0 = -5.05, z1 = 5.35, rC = 0.45;
      // Shape in XY where shapeX = worldX, shapeY = -worldZ (after rotateX(-PI/2): localY -> -worldZ, extrudeZ -> +worldY)
      const sh = new T.Shape();
      sh.moveTo(x0 + rC, -z1);
      sh.lineTo(x1 - rC, -z1);
      sh.quadraticCurveTo(x1, -z1, x1, -z1 + rC);
      sh.lineTo(x1, -z0 - rC);
      sh.quadraticCurveTo(x1, -z0, x1 - rC, -z0);
      sh.lineTo(x0 + rC, -z0);
      sh.quadraticCurveTo(x0, -z0, x0, -z0 - rC);
      sh.lineTo(x0, -z1 + rC);
      sh.quadraticCurveTo(x0, -z1, x0 + rC, -z1);

      // Clean rectangular stairwell opening hole (x in [-2.95, 2.95], z in [-1.75, 2.05])
      const hole = new T.Path();
      hole.moveTo(-2.95, -2.05);
      hole.lineTo( 2.95, -2.05);
      hole.lineTo( 2.95,  1.75);
      hole.lineTo(-2.95,  1.75);
      hole.closePath();
      sh.holes.push(hole);

      const slabThick = podiumH + 0.08;
      const slabGeo = new T.ExtrudeGeometry(sh, { depth: slabThick, bevelEnabled: false, curveSegments: 8 });
      slabGeo.rotateX(-Math.PI / 2);
      slabGeo.translate(0, -0.08, 0);

      // Compute seamless world-metric UVs so every single stone tile matches across the entire slab (0 seams!)
      const posAttr = slabGeo.attributes.position;
      const normAttr = slabGeo.attributes.normal;
      const uvAttr = slabGeo.attributes.uv;
      const uvScale = 0.42;
      for (let i = 0; i < posAttr.count; i++) {
        const px = posAttr.getX(i), py = posAttr.getY(i), pz = posAttr.getZ(i);
        const ny = Math.abs(normAttr.getY(i));
        if (ny > 0.5) {
          uvAttr.setXY(i, px * uvScale, pz * uvScale);
        } else {
          uvAttr.setXY(i, (px + pz) * uvScale, py * uvScale);
        }
      }
      uvAttr.needsUpdate = true;

      const podiumMesh = new T.Mesh(slabGeo, plazaStoneMat);
      podiumMesh.castShadow = podiumMesh.receiveShadow = true;
      g.add(podiumMesh);
    }

    // Vibrant AN PHIM Orange welcome strip on the forecourt
    box(g, 5.8, 0.025, 1.05, 0, podiumH + 0.005, 3.10, orangeAccentMat);
    // 5 Brushed-steel bollards with AN PHIM Orange rings standing cleanly on the raised forecourt
    for (const bx of [-3.0, -1.5, 0, 1.5, 3.0]) {
      const post = new T.Mesh(new T.CylinderGeometry(0.11, 0.12, 0.82, 12), brushedSteelMat);
      post.position.set(bx, podiumH + 0.41, 4.55);
      post.castShadow = true;
      g.add(post);
      const ring = new T.Mesh(new T.CylinderGeometry(0.118, 0.118, 0.12, 12), orangeAccentMat);
      ring.position.set(bx, podiumH + 0.66, 4.55);
      g.add(ring);
    }

    // =========================================================================
    // 2. SUNKEN PIT LINING & UNDERGROUND CONCOURSE FLOOR (z = -1.5 .. +2.1)
    // =========================================================================
    for (const side of [-1, 1]) {
      box(g, 0.34, 2.55 + podiumH, 4.3, side * 2.95, -2.48, 0.30, slateWallMat);
    }
    // Back concrete retaining wall & solid underground concourse floor (completely shields stairs from terrain underneath!)
    box(g, 6.2, 2.55 + podiumH, 0.36, 0, -2.48, -1.75, slateWallMat);
    box(g, 6.1, 0.22, 4.5, 0, -2.30, 0.35, darkTunnelMat);
    // Dark underground interior recess strictly below ground
    box(g, 5.65, 2.05, 1.4, 0, -2.20, -2.40, darkTunnelMat);
    // Wide underground landing floor at bottom of escalators & stairs
    box(g, 5.75, 0.16, 1.8, 0, -2.12, -1.35, stairMat);

    // =========================================================================
    // 3. THREE-LANE DESCENT (Starts cleanly from raised podium y = +0.42 down to y = -1.96!)
    // =========================================================================
    const zTop = 2.05, zBot = -1.15;
    const zMid = (zTop + zBot) * 0.5;
    const runZ = zTop - zBot;
    const yTop = podiumH;
    const yBot = -1.96;
    const yMid = (yTop + yBot) * 0.5;
    const dropY = yTop - yBot;
    const slopeAngle = Math.atan2(dropY, runZ);
    const slopeLen = Math.hypot(dropY, runZ);

    // --- A. CENTER ARCHITECTURAL STAIRCASE (Thang bộ ở giữa, width = 2.15m) ---
    const stairCount = 10;
    for (let i = 0; i < stairCount; i++) {
      const t = i / (stairCount - 1);
      const sz = zTop - t * runZ;
      const sy = yTop - 0.12 - t * (dropY - 0.12);
      box(g, 2.15, 0.22, 0.44, 0, sy - 0.11, sz, i % 2 === 0 ? stairMat : stairAltMat);
      if (i % 2 === 1) {
        box(g, 1.96, 0.028, 0.036, 0, sy + 0.095, sz + 0.20, warmLedMat);
      }
    }
    const centerRail = new T.Mesh(new T.BoxGeometry(0.06, 0.06, slopeLen), brushedSteelMat);
    centerRail.position.set(0, yMid + 0.68, zMid);
    centerRail.rotation.x = -slopeAngle;
    g.add(centerRail);
    for (const [pz, py] of [[zTop, yTop], [zMid, yMid], [zBot, yBot]]) {
      box(g, 0.05, 0.72, 0.05, 0, py, pz, brushedSteelMat);
    }

    // --- B. TWO SIDE ESCALATORS (Left x = -2.02 DOWN, Right x = +2.02 UP) ---
    function buildEscalator(cx, isUp) {
      const eg = new T.Group();
      const truss = new T.Mesh(new T.BoxGeometry(1.42, 0.28, slopeLen + 0.2), brushedSteelMat);
      truss.position.set(cx, yMid - 0.20, zMid);
      truss.rotation.x = -slopeAngle;
      truss.castShadow = truss.receiveShadow = true;
      eg.add(truss);

      const eSteps = 12;
      for (let i = 0; i < eSteps; i++) {
        const t = i / (eSteps - 1);
        const sz = zTop - t * runZ;
        const sy = yTop - 0.10 - t * (dropY - 0.12);
        box(eg, 1.10, 0.14, 0.34, cx, sy - 0.07, sz, escStepMat);
        box(eg, 1.08, 0.024, 0.04, cx, sy + 0.068, sz + 0.15, warmLedMat);
      }

      for (const bs of [-1, 1]) {
        const bx = cx + bs * 0.65;
        const skirt = new T.Mesh(new T.BoxGeometry(0.11, 0.26, slopeLen + 0.22), brushedSteelMat);
        skirt.position.set(bx, yMid + 0.14, zMid);
        skirt.rotation.x = -slopeAngle;
        eg.add(skirt);
        const bal = new T.Mesh(new T.BoxGeometry(0.05, 0.74, slopeLen), balGlassMat);
        bal.position.set(bx, yMid + 0.60, zMid);
        bal.rotation.x = -slopeAngle;
        eg.add(bal);
        const rail = new T.Mesh(new T.BoxGeometry(0.11, 0.075, slopeLen + 0.15), rubberRailMat);
        rail.position.set(bx, yMid + 0.98, zMid);
        rail.rotation.x = -slopeAngle;
        eg.add(rail);
        box(eg, 0.11, 0.075, 0.42, bx, yTop + 0.88, zTop + 0.18, rubberRailMat);
        const topNewel = new T.Mesh(new T.TorusGeometry(0.28, 0.045, 8, 14, Math.PI), rubberRailMat);
        topNewel.rotation.y = Math.PI / 2;
        topNewel.position.set(bx, yTop + 0.62, zTop + 0.38);
        eg.add(topNewel);
        box(eg, 0.11, 0.62, 0.46, bx, yTop + 0.02, zTop + 0.22, brushedSteelMat);
      }

      const indMat = isUp ? greenLedMat : warmLedMat;
      box(eg, 0.58, 0.035, 0.28, cx, yTop + 0.03, zTop + 0.48, indMat);
      g.add(eg);
    }
    buildEscalator(-2.02, false);
    buildEscalator( 2.02, true);

    // =========================================================================
    // 4. LOCKED SECURITY GLASS VAULT DOORS AT BOTTOM OF CONCOURSE
    // =========================================================================
    const doorG = new T.Group();
    doorG.userData.toggleKey = 'blastDoor';
    box(doorG, 5.58, 1.98, 0.14, 0, -2.02, -1.55, M.dark);
    box(doorG, 1.18, 1.78, 0.06, -2.02, -1.92, -1.50, glassDoorMat);
    box(doorG, 1.24, 1.78, 0.06, -0.68, -1.92, -1.50, glassDoorMat);
    box(doorG, 1.24, 1.78, 0.06,  0.68, -1.92, -1.50, glassDoorMat);
    box(doorG, 1.18, 1.78, 0.06,  2.02, -1.92, -1.50, glassDoorMat);
    for (const mx of [-1.34, 0, 1.34]) {
      box(doorG, 0.09, 1.86, 0.14, mx, -1.94, -1.50, M.metal);
    }
    box(doorG, 0.44, 0.28, 0.16, 0, -1.08, -1.45, M.orange);
    const led = new T.Mesh(new T.SphereGeometry(0.075, 8, 8), greenLedMat);
    led.position.set(0.40, -0.94, -1.40);
    doorG.add(led);
    g.add(doorG);

    // =========================================================================
    // 5. GRAND BARREL-ARCH GREEN-GLASS METRO CANOPY ENCLOSING THE ENTIRE STRUCTURE (8.6m wide × 4.35m tall)
    //    Wraps completely outside the stairwell & pit walls (z = +4.10 back to closed curved tail at z = -4.05)
    // =========================================================================
    const archW = 4.30;     // half-width -> 8.60m wide, wraps completely OUTSIDE the stairwell & stone collar!
    const archH = 4.35;     // 4.35m tall grand front arch!
    const zFront = 4.10;
    const zCurveStart = -0.80;
    const rearTailLen = 3.25; // curves smoothly down to ground at z = -4.05 (completely enclosing rear pit!)

    // Continuous parametric cross-section u in [0..1]:
    //  - [0..0.55]: grand barrel vault (z = +3.65 -> -0.35, height 4.05m -> 3.65m)
    //  - [0.55..1]: closed quarter-ellipsoid apse curving all the way down to y = 0 at z = -3.15!
    function vaultSection(u) {
      if (u <= 0.55) {
        const t = u / 0.55;
        return {
          z: zFront - t * (zFront - zCurveStart),
          w: archW,
          h: archH * (1.0 - 0.10 * t * t)
        };
      }
      const phi = ((u - 0.55) / 0.45) * (Math.PI * 0.5);
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      return {
        z: zCurveStart - sp * rearTailLen,
        w: archW * Math.sqrt(Math.max(0.0, 1.0 - sp * sp * 0.88)),
        h: archH * 0.90 * cp
      };
    }

    // Crystal-clear glass barrel + closed curved rear apse shell
    const ribSlices = 18;
    const radialSegs = 24;
    const positions = [];
    const indices = [];
    for (let s = 0; s <= ribSlices; s++) {
      const u = s / ribSlices;
      const sec = vaultSection(u);
      for (let r = 0; r <= radialSegs; r++) {
        const a = (r / radialSegs) * Math.PI; // 0 (+X) -> PI (-X)
        positions.push(Math.cos(a) * sec.w, Math.sin(a) * sec.h + podiumH, sec.z);
      }
    }
    const row = radialSegs + 1;
    for (let s = 0; s < ribSlices; s++) {
      for (let r = 0; r < radialSegs; r++) {
        const a = s * row + r;
        const b = a + 1;
        const c = (s + 1) * row + r;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const vaultGeo = new T.BufferGeometry();
    vaultGeo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    vaultGeo.setIndex(indices);
    vaultGeo.computeVertexNormals();
    const vaultGlass = new T.Mesh(vaultGeo, domeGlassMat);
    g.add(vaultGlass);

    // Helper for curved structural steel ribs
    function addArchRib(pts, radius = 0.065, mat = archSteelMat) {
      const curve = new T.CatmullRomCurve3(pts);
      const m = new T.Mesh(new T.TubeGeometry(curve, 24, radius, 8, false), mat);
      m.castShadow = true;
      g.add(m);
    }

    // 7 Transverse curved steel arches along barrel + curving rear apse (front arch bold AN PHIM Orange!)
    for (const u of [0, 0.14, 0.28, 0.42, 0.55, 0.72, 0.88]) {
      const sec = vaultSection(u);
      const pts = [];
      for (let i = 0; i <= 18; i++) {
        const a = (i / 18) * Math.PI;
        pts.push(new T.Vector3(Math.cos(a) * sec.w, Math.sin(a) * sec.h + podiumH, sec.z));
      }
      const isFront = u === 0;
      addArchRib(pts, isFront ? 0.15 : 0.06, isFront ? orangeAccentMat : brushedSteelMat);
    }

    // 5 Longitudinal steel ribs sweeping smoothly from front arch ALL THE WAY DOWN into the rear podium curb!
    for (const aFrac of [0.16, 0.33, 0.50, 0.67, 0.84]) {
      const a = aFrac * Math.PI;
      const pts = [];
      for (let s = 0; s <= 18; s++) {
        const u = s / 18;
        const sec = vaultSection(u);
        pts.push(new T.Vector3(Math.cos(a) * sec.w, Math.sin(a) * sec.h + podiumH, sec.z));
      }
      addArchRib(pts, aFrac === 0.50 ? 0.075 : 0.05, brushedSteelMat);
    }

    // Continuous U-shaped AN PHIM Orange base curb wrapping BOTH straight sides AND the closed curved rear tail seamlessly!
    const baseCurbPts = [
      new T.Vector3(archW, podiumH + 0.05, zFront),
      new T.Vector3(archW, podiumH + 0.05, zCurveStart + 0.5)
    ];
    for (let i = 0; i <= 20; i++) {
      const ang = (i / 20) * Math.PI;
      baseCurbPts.push(new T.Vector3(Math.cos(ang) * archW, podiumH + 0.05, zCurveStart - Math.sin(ang) * rearTailLen));
    }
    baseCurbPts.push(
      new T.Vector3(-archW, podiumH + 0.05, zCurveStart + 0.5),
      new T.Vector3(-archW, podiumH + 0.05, zFront)
    );
    addArchRib(baseCurbPts, 0.11, orangeAccentMat);

    // Linear glowing white LED metro light bars suspended along both inside flanks of the barrel section
    for (const side of [-1, 1]) {
      const a = side > 0 ? 0.24 * Math.PI : 0.76 * Math.PI;
      const pts = [];
      for (let s = 0; s <= 6; s++) {
        const u = 0.04 + (s / 6) * 0.54;
        const sec = vaultSection(u);
        pts.push(new T.Vector3(Math.cos(a) * (sec.w - 0.18), Math.sin(a) * (sec.h - 0.18) + podiumH, sec.z));
      }
      addArchRib(pts, 0.045, whiteLedMat);
    }

    // Iconic Round AN PHIM Orange Metro Emblem high inside the front glass arch
    const emblemGroup = new T.Group();
    const outerDisc = new T.Mesh(new T.CylinderGeometry(0.46, 0.46, 0.08, 24), orangeAccentMat);
    outerDisc.rotation.x = Math.PI / 2;
    emblemGroup.add(outerDisc);
    const innerDisc = new T.Mesh(new T.CylinderGeometry(0.32, 0.32, 0.10, 24), brushedSteelMat);
    innerDisc.rotation.x = Math.PI / 2;
    emblemGroup.add(innerDisc);
    const centerDot = new T.Mesh(new T.CylinderGeometry(0.18, 0.18, 0.12, 24), whiteLedMat);
    centerDot.rotation.x = Math.PI / 2;
    emblemGroup.add(centerDot);
    emblemGroup.position.set(0, podiumH + archH - 0.75, zFront + 0.06);
    g.add(emblemGroup);

    // Crisp wide "KHO DỰ TRỮ" metro station sign mounted cleanly on the front portal transom
    const signG = new T.Group();
    signG.userData.toggleKey = 'sign';
    sign(signG, 'KHO DỰ TRỮ', 3.4, 0.46, 0, podiumH + 2.55, zFront + 0.12);
    g.add(signG);

    // 6. Navigation Socket (at front edge of monolithic stone podium on local +Z → maps to East +X toward walkway)
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 5.35);
    g.add(socket);

    return g;
  }

  // ==========================================
  // --- PILOT 2: AN PHIM HEADQUARTERS (HQ) ---
  // ==========================================
  function HQ() {
    const g = new T.Group();
    g.name = 'approved-slanted-HQ';
    const podium = cloneArch(M.cream, {cutawaySlabFloor: 1});
    const f1Glass = cloneArch(M.glass, {hqFloor1Glass: true});
    const towerMaterial = source => cloneArch(source, {cutawayAboveSlab: true});
    const towerGlass = towerMaterial(M.glass), towerMoss = towerMaterial(M.moss);
    const towerCream = towerMaterial(M.cream), towerOrange = towerMaterial(M.orange);

    // 1. Tầng 1: Ground Plinth & Apron Pad (27m x 23m)
    box(g, 27, 0.35, 23, 0, 0, 0, M.stone);
    box(g, 26.2, 0.08, 22.2, 0, 0.35, 0, M.stone);

    // 2. Podium Base Level (Y=0.35 to 5.55) - Tách các khối thân đặc tầng 1 vào `hq-f1-solid` để chế độ Walk có thể mở xuyên kính thấy nội thất thật!
    const f1Solid = new T.Group();
    f1Solid.name = 'hq-f1-solid';
    f1Solid.userData.noBatch = true;
    g.add(f1Solid);
    // Cánh trái (X: [-12.6, 0.4], Z: [-10.1, 7.9]) — kính mặt trước chỉ chạy gọn 3 ô lộ thiên [-12.00..-4.95], không đâm qua vách sảnh!
    box(f1Solid, 13, 5.2, 18, -6.1, 0.35, -1.1, podium);
    windows(g, 7.05, 4.6, 0.12, -8.475, 0.65, 7.98, 1, 3, f1Glass);
    windows(g, 0.12, 4.6, 17.4, -12.65, 0.65, -1.1, 1, 8, f1Glass);

    // Khối lõi trung tâm (Central Core: X: [-0.65, 1.35], Z: [-10.1, 7.9]) - Bịt kín 100% khoảng hở/lủng giữa hai cánh
    box(f1Solid, 2.0, 5.2, 18, 0.7, 0.35, -1.1, podium);

    // Cánh phải phía trước (Right Wing Front: X: [1.1, 12.7], Z: [-3.1, 10.9])
    box(f1Solid, 11.6, 3.4, 14, 6.9, 0.35, 3.9, M.cream);
    windows(g, 10.5, 2.9, 0.12, 6.9, 0.65, 10.98, 1, 5, f1Glass);
    windows(g, 0.12, 2.9, 13.4, 12.76, 0.65, 3.9, 1, 6, f1Glass);

    // Cánh phải phía sau (Right Wing Rear: X: [1.1, 12.7], Z: [-10.1, -3.1]) - Khóa phẳng mặt sau, chống lõm 100%
    box(f1Solid, 11.6, 5.2, 7.0, 6.9, 0.35, -6.6, M.cream);
    windows(g, 0.12, 4.6, 6.8, 12.76, 0.65, -6.6, 1, 3, f1Glass);

    // Sảnh đón thông tầng (Z: [2.2, 9.3])
    box(f1Solid, 8.6, 4.6, 7.1, -0.65, 0.35, 5.75, M.cream);

    // Trục lõi thang máy đặc màu kem (x: [-3.05, +1.00]) chạy thông suốt 1 mạch từ nền tầng 1 lên đỉnh mái!
    const liftL = -3.05, liftR = 1.00;
    box(g, liftR - liftL, 24.9, 0.36, (liftL + liftR) / 2, 0.35, -10.02, M.cream);

    // Mặt sau tầng 1: 2 dải cửa sổ xanh căn thẳng hàng 2 bên trục thang máy (không bị lệch khớp)
    windows(g, 9.0, 4.3, 0.10, -7.75, 0.7, -10.15, 2, 4, f1Glass);
    windows(g, 11.0, 4.3, 0.10, 6.75, 0.7, -10.15, 2, 5, f1Glass);
    // Dầm gờ tầng 1 mặt sau tách gọn 2 bên trụ thang máy để trụ thang máy liền mạch từ dưới lên trên
    box(g, 9.55, 0.40, 0.36, -7.825, 5.55, -10.12, M.stone);
    box(g, 11.7, 0.40, 0.36, 6.85, 5.55, -10.12, M.stone);
    box(g, 9.65, 0.08, 0.38, -7.875, 5.92, -10.14, M.orange);
    box(g, 11.8, 0.08, 0.38, 6.9, 5.92, -10.14, M.orange);

    // Gờ mái và bo viền cánh phải (đưa gờ mái trước y=3.65 vào f1Solid để khi mở kính Walk không có tấm đá lơ lửng đâm ngang trần phòng khách!)
    box(f1Solid, 11.9, 0.4, 14.3, 6.9, 3.65, 3.9, M.stone);
    box(g, 11.9, 0.4, 7.3, 6.9, 5.55, -6.6, M.stone);

    // 3. Right Wing Stepped Terraces: tách nửa dưới y=3.75..5.55 vào f1Solid để bên trong Tầng 1 thông phẳng 1 mặt trần cao 5.27 suốt sảnh & khu sofa!
    box(f1Solid, 10, 1.80, 10.1, 6.8, 3.75, 1.95, M.cream);
    box(g, 10, 1.35, 10.1, 6.8, 5.55, 1.95, M.cream);
    box(g, 10, 1.35, 7.0, 6.8, 5.55, -6.60, M.cream);
    windows(g, 9.2, 2.7, 0.12, 6.8, 4, 7.05, 1, 5);
    windows(g, 0.12, 2.7, 9.5, 11.86, 4, 1.95, 1, 5);
    windows(g, 0.12, 0.80, 6.5, 11.86, 6.04, -6.55, 1, 3);
    windows(g, 5.0, 0.80, 0.10, 9.1, 6.04, -10.14, 1, 3);
    box(g, 10.35, 0.4, 17.3, 6.8, 6.9, -1.45, M.stone);

    // 4. Iconic Slanted Glass Tower Wedge (kéo liền khối sâu ra tận mép sau z = -10.10, depth = 12.3)
    const shape = new T.Shape();
    const towerBase = 5.55;
    shape.moveTo(-9.3, towerBase);
    shape.lineTo(2.7, towerBase);
    shape.lineTo(2.7, 25.5);
    shape.lineTo(-5.6, 25.5);
    shape.closePath();
    const geo = new T.ExtrudeGeometry(shape, { depth: 12.3, bevelEnabled: false });
    geo.translate(0, 0, -10.10);
    // The podium already closes the tower base.
    const normals = geo.getAttribute('normal'), faces = [];
    for (let i = 0; i < normals.count; i += 3) {
      if (normals.getY(i) > -0.99) faces.push(i, i + 1, i + 2);
    }
    geo.setIndex(faces);
    const tower = new T.Mesh(geo, towerGlass);
    tower.castShadow = tower.receiveShadow = true;
    tower.userData.glazedShell = true;
    tower.userData.skipRearShell = true;
    g.add(tower);

    // Structural perimeter trusses & columns (front z = +2.27 & flush rear z = -10.05; rear-right column starts above Floor 2 shoulder y = 12.55)
    for (const z of [-10.05, 2.27]) beam(g, [-9.3, 5.55, z], [-5.6, 25.5, z], 1.1, 0.5, towerCream);
    box(g, 8.9, 0.8, 12.8, -1.6, 25.15, -3.9, M.cream);
    box(g, 0.65, 20.1, 0.45, 2.85, 5.55, 2.3, towerCream);
    box(g, 0.65, 13.1, 0.45, 2.85, 12.55, -10.05, M.cream);

    // Horizontal window mullions (đồng bộ 100% khung màu kem sáng towerCream như tầng dưới, áp phẳng khít mặt kính!)
    for (let i = 1; i < 9; i++) {
      const y = 5.55 + i * 2.2, left = -9.3 + (y - 5.55) * 3.7 / 19.95;
      // Front face (z = +2.20): né hoàn toàn khối vai tầng 2 (y < 12.65 && x > -4.15) và nằm gọn trong khung cột!
      const fLeft = left + 0.38;
      const fRight = y < 12.65 ? -4.15 : 2.58;
      if (fRight - fLeft > 0.25) {
        box(g, fRight - fLeft, 0.08, 0.06, (fLeft + fRight) / 2, y, 2.21, towerCream);
      }
      // Rear face (z = -10.10): đồng phẳng z = -10.11, tách gọn 2 bên lõi thang máy
      if (liftL - fLeft > 0.25) {
        box(g, liftL - fLeft, 0.08, 0.06, (fLeft + liftL) / 2, y, -10.11, towerCream);
      }
      if (y > 12.65 && 2.58 - liftR > 0.25) {
        box(g, 2.58 - liftR, 0.08, 0.06, (liftR + 2.58) / 2, y, -10.11, towerCream);
      }
    }
    // Vertical window mullions front & back (đồng phẳng tuyệt đối với thanh ngang, không thò không lồi!)
    for (let i = 1; i < 7; i++) {
      const x = -9.3 + i * 1.7;
      const topLimit = Math.min(25.12, x < -5.6 ? 5.55 + (x + 9.3) * 19.95 / 3.7 - 0.15 : 25.12);
      // Front face: cột bên phải bắt đầu trên mái vai tầng 2 (12.55) để không đâm vào tường vai
      const frontBase = x > -4.15 ? 12.55 : 5.55;
      if (topLimit - frontBase > 0.4) {
        box(g, 0.08, topLimit - frontBase, 0.06, x, frontBase, 2.21, towerCream);
      }
      // Rear face: đồng phẳng z = -10.11, né trục lõi thang máy
      if (x < liftL - 0.12 && topLimit - 5.55 > 0.4) {
        box(g, 0.08, topLimit - 5.55, 0.06, x, 5.55, -10.11, towerCream);
      } else if (x > liftR + 0.12 && topLimit - 12.55 > 0.4) {
        box(g, 0.08, topLimit - 12.55, 0.06, x, 12.55, -10.11, towerCream);
      }
    }

    // Sloping west glass grid: đồng bộ màu kem sáng towerCream, bám đúng phương trình mặt kính nghiêng từ chân lên tận mái (không bao giờ chui vào trong kính!)
    const westSlopeAngle = -Math.atan2(3.7, 19.95);
    const xWestAt = y => -9.3 + (y - 5.55) * 3.7 / 19.95;
    const zMinIn = -9.80, zMaxIn = 2.02, zSpanIn = zMaxIn - zMinIn, zMidIn = (zMinIn + zMaxIn) * 0.5;
    for (let i = 1; i < 7; i++) {
      const z = zMinIn + i * (zSpanIn / 7);
      beam(g, [xWestAt(5.55) - 0.025, 5.55, z], [xWestAt(25.15) - 0.025, 25.15, z], 0.075, 0.08, towerCream);
    }
    for (let i = 1; i < 8; i++) {
      const y = 5.55 + i * 2.5, x = xWestAt(y);
      const bar = new T.Mesh(new T.BoxGeometry(0.075, 0.08, zSpanIn), towerCream);
      bar.position.set(x - 0.025, y, zMidIn);
      bar.rotation.z = westSlopeAngle;
      bar.castShadow = bar.receiveShadow = true;
      g.add(bar);
    }

    // 5. Middle Stepped Shoulder Volume — Tầng 2 kéo liền khối tại x = 6.4; Tầng 3 khoét lõm thành Ban Công có mái che đua!
    // Phần thân vai tầng 2 mặt trước (trước tháp kính z: [2.1, 4.6], rộng x: [-4.2, 6.4])
    box(g, 10.6, 7, 2.5, 1.1, 5.55, 3.35, towerCream);
    windows(g, 9.7, 6, 0.12, 1.1, 6, 4.66, 2, 5);
    box(g, 10.9, 0.5, 2.7, 1.1, 12.55, 3.45, M.cream);
    // Phần khối vai tầng 2 bên phải tháp kính (x: [2.7, 6.4], z: [-10.06, +4.6], y: 5.55..12.55)
    box(g, 3.7, 7.0, 14.66, 4.55, 5.55, -2.73, towerCream);
    box(g, 3.9, 0.5, 12.55, 4.60, 12.55, -3.82, M.cream);
    // Vách kính hông phải tầng 2 (x = 6.44) CHIA ĐÔI NÉ HOÀN TOÀN CỬA TRƯỢT RA SÂN THƯỢNG (z: [-1.45, +1.55]) — không để thanh nan cắt ngang qua cửa!
    // Khoảng cửa ra sân thượng: z = -1.45 .. +1.55 (rộng 3.0m, cao y = 7.34 .. 10.44); phần trên cửa (10.44..11.9) là kính lấy sáng đồng bộ
    windows(g, 0.12, 5.8, 8.10, 6.44, 6.1, -5.55, 2, 4);   // mảng kính phía bắc cửa (z: -9.60 .. -1.50)
    windows(g, 0.12, 5.8, 2.60, 6.44, 6.1, 2.90, 2, 2);    // mảng kính phía nam cửa (z: +1.60 .. +4.20)
    windows(g, 0.12, 1.35, 3.00, 6.44, 10.55, 0.05, 1, 2); // ô kính trên đầu cửa (transom) đồng bộ cùng hệ nan trắng

    // Tầng 3: Mặt trước là mảng tường vai vát điêu khắc (z: [2.4, 4.7]); phía sau khoét lõm hoàn toàn thành BAN CÔNG SKY LOGGIA có mái che đua!
    const shoulderShape = new T.Shape();
    shoulderShape.moveTo(-1, 13);
    shoulderShape.lineTo(1.4, 17.6);
    shoulderShape.lineTo(6.4, 17.6);
    shoulderShape.lineTo(6.4, 13);
    shoulderShape.closePath();
    const shoulder = new T.Mesh(new T.ExtrudeGeometry(shoulderShape, { depth: 2.3, bevelEnabled: false }), M.cream);
    shoulder.position.z = 2.4;
    shoulder.castShadow = true;
    shoulder.userData.toggleKey = 'shoulder';
    g.add(shoulder);
    // Mái che đua ban công tầng 3 (chỉ bắt đầu từ mép phải tháp kính x = 2.7 ra x = 6.55, chạy sâu z: [-10.05, +4.75])
    box(g, 3.85, 0.30, 14.8, 4.625, 17.50, -2.65, M.cream);
    // 2 trụ mảnh thanh lịch chống đỡ góc sau mái che ban công tầng 3
    box(g, 0.24, 4.50, 0.24, 6.28, 13.05, -9.88, M.cream);
    box(g, 0.24, 4.50, 0.24, 6.28, 13.05, -3.80, M.cream);

    // =========================================================================
    // 5B. BAN CÔNG LÕM TẦNG 3 (y = 13.05) & SÂN THƯỢNG RỘNG TẦNG 2 (y = 7.30)
    // =========================================================================
    const deckWood = new T.MeshStandardMaterial({ color: '#b98856', roughness: 0.84 });
    const deckDark = new T.MeshStandardMaterial({ color: '#8f653d', roughness: 0.88 });
    const railGlass = new T.MeshStandardMaterial({ color: '#7ed4cc', transparent: true, opacity: 0.42, roughness: 0.14, metalness: 0.15, depthWrite: false });
    const foliageA = new T.MeshStandardMaterial({ color: '#4c8b47', roughness: 0.85 });
    const foliageB = new T.MeshStandardMaterial({ color: '#6ba353', roughness: 0.85 });
    const cushionMat = new T.MeshStandardMaterial({ color: '#efe7d6', roughness: 0.90 });
    const warmLamp = new T.MeshStandardMaterial({ color: '#fff0c8', emissive: '#ffcf70', emissiveIntensity: 0.65, roughness: 0.3 });

    const addGlassRailing = (x0, z0, x1, z1, yBase, h = 1.05) => {
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      if (len < 0.2) return;
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const panel = box(g, alongX ? len : 0.06, h - 0.12, alongX ? 0.06 : len, cx, yBase + 0.08, cz, railGlass);
      panel.castShadow = false;
      box(g, alongX ? len : 0.10, 0.08, alongX ? 0.10 : len, cx, yBase, cz, M.metal);
      box(g, alongX ? len + 0.04 : 0.11, 0.06, alongX ? 0.11 : len + 0.04, cx, yBase + h - 0.04, cz, M.metal);
      const posts = Math.max(2, Math.round(len / 2.2) + 1);
      for (let i = 0; i < posts; i++) {
        const t = i / (posts - 1);
        box(g, 0.07, h, 0.07, x0 + dx * t, yBase, z0 + dz * t, M.metal);
      }
    };

    const addPlanterBox = (x, y, z, w, d) => {
      box(g, w, 0.45, d, x, y, z, M.stone);
      box(g, w - 0.16, 0.10, d - 0.16, x, y + 0.38, z, deckDark);
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      const count = Math.max(1, Math.round(Math.max(w, d) / 0.85));
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : (i / (count - 1) - 0.5);
        const px = w >= d ? x + t * (w - 0.65) : x;
        const pz = d > w ? z + t * (d - 0.65) : z;
        const sc = 0.42 + (i % 2) * 0.08;
        const bush = new T.Mesh(bGeo, leafMat);
        bush.position.set(px, y + 0.42, pz);
        bush.rotation.y = i * 1.45;
        bush.scale.set(sc, sc * 1.05, sc);
        bush.castShadow = bush.receiveShadow = true;
        g.add(bush);
      }
    };

    const addPottedTree = (x, y, z, scale = 1.0) => {
      cylinder(g, 0.32 * scale, 0.46 * scale, x, y, z, M.terracotta, 10);
      cylinder(g, 0.06 * scale, 0.68 * scale, x, y + 0.38 * scale, z, deckDark, 8);
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      const crown = new T.Mesh(bGeo, leafMat);
      crown.position.set(x, y + 0.72 * scale, z);
      crown.rotation.y = (x + z) * 0.7;
      crown.scale.set(0.62 * scale, 0.82 * scale, 0.62 * scale);
      crown.castShadow = crown.receiveShadow = true;
      g.add(crown);
    };

    const addLoungeSet = (x, y, z, facingX = 1) => {
      // Ghế sofa ngoài trời khung gỗ + nệm kem
      box(g, 0.95, 0.36, 2.35, x - 0.75 * facingX, y, z, deckDark);
      box(g, 0.86, 0.16, 2.22, x - 0.72 * facingX, y + 0.36, z, cushionMat);
      box(g, 0.18, 0.56, 2.35, x - 1.16 * facingX, y + 0.36, z, deckDark);
      box(g, 0.14, 0.46, 2.18, x - 1.04 * facingX, y + 0.44, z, cushionMat);
      // Bàn trà gỗ + mặt đá sáng rõ
      box(g, 0.85, 0.34, 1.35, x + 0.38 * facingX, y, z, deckDark);
      box(g, 0.78, 0.06, 1.28, x + 0.38 * facingX, y + 0.34, z, M.white);
    };

    const addCafeTable = (x, y, z) => {
      cylinder(g, 0.07, 0.72, x, y, z, M.metal, 8);
      cylinder(g, 0.62, 0.07, x, y + 0.72, z, M.white, 14);
      for (const [dx, dz] of [[-0.90, 0], [0.90, 0], [0, -0.90], [0, 0.90]]) {
        box(g, 0.46, 0.44, 0.46, x + dx, y, z + dz, deckDark);
        box(g, 0.42, 0.09, 0.42, x + dx, y + 0.44, z + dz, cushionMat);
      }
    };

    const addBollardLight = (x, y, z) => {
      cylinder(g, 0.08, 0.58, x, y, z, M.metal, 8);
      cylinder(g, 0.07, 0.16, x, y + 0.58, z, warmLamp, 8);
    };

    const addExteriorBalconyDoor = (x, yBase, zCenter, width = 3.0, height = 3.1, frameMat = M.cream) => {
      // Khung cửa kính trượt ĐỒNG BỘ MÀU với hệ nan kính xung quanh (Tầng 2 = trắng/kem, Tầng 3 = xanh rêu đậm moss)
      box(g, 0.16, 0.12, width + 0.16, x, yBase + height, zCenter, frameMat);
      box(g, 0.18, 0.08, width + 0.16, x, yBase, zCenter, frameMat);
      for (const s of [-1, 1]) box(g, 0.16, height, 0.12, x, yBase, zCenter + s * (width / 2 + 0.04), frameMat);
      // Cánh cố định (phía bắc -Z) & cánh trượt mở lùa về phía bắc chừa lối bước ra rõ ràng
      const leafW = width * 0.50;
      const fixedZ = zCenter - width / 2 + leafW / 2;
      const slidZ = zCenter - width / 2 + leafW * 0.68;
      for (const [ox, lz] of [[0.01, fixedZ], [0.06, slidZ]]) {
        const pane = box(g, 0.04, height - 0.14, leafW - 0.06, x + ox, yBase + 0.07, lz, railGlass);
        pane.castShadow = false;
        box(g, 0.07, 0.07, leafW, x + ox, yBase + 0.05, lz, frameMat);
        box(g, 0.07, 0.07, leafW, x + ox, yBase + height - 0.09, lz, frameMat);
        for (const s of [-1, 1]) box(g, 0.07, height - 0.10, 0.07, x + ox, yBase + 0.05, lz + s * (leafW / 2 - 0.03), frameMat);
      }
      // Tay nắm cửa dọc mảnh
      box(g, 0.05, 0.48, 0.04, x + 0.11, yBase + 1.25, slidZ + leafW / 2 - 0.12, M.metal);
      // Bậc bước gỗ nối liền cửa ra sàn gỗ sân thượng
      box(g, 0.55, 0.08, width + 0.16, x + 0.34, yBase, zCenter, deckDark);
    };

    // --- 5B.1 BAN CÔNG LÕM TẦNG 3 (y = 13.05, x: [2.75, 6.40], z: [-10.0, +2.35]) ---
    const bY = 13.05;
    // Tường bên phải Tầng 3 tiếp giáp ban công là TƯỜNG ĐẶC MÀU KEM (khớp 100% nội thất phòng CEO, chừa đúng ô cửa trượt z: [-1.45, +1.45])!
    box(g, 0.24, 4.50, 8.60, 2.78, bY, -5.75, M.cream);      // mảng tường kem bắc cửa (z: -10.05 .. -1.45)
    box(g, 0.24, 4.50, 1.00, 2.78, bY, 1.95, M.cream);       // mảng tường kem nam cửa (z: +1.45 .. +2.45)
    box(g, 0.24, 1.35, 2.90, 2.78, bY + 3.15, 0.0, M.cream); // mảng tường lanh tô kem trên đầu cửa (y: 16.20 .. 17.55)
    // Sàn gỗ ngoài trời trải kín ban công tầng 3
    box(g, 3.55, 0.08, 12.2, 4.58, bY, -3.85, deckWood);
    // Cửa kính trượt tầng 3 KHUNG TRẮNG/KEM (M.cream) đồng bộ với tường đặc bên phải!
    addExteriorBalconyDoor(2.86, bY + 0.04, 0.0, 2.9, 3.1, M.cream);
    // Lan can kính chạy dọc mép phải và mép sau ban công tầng 3
    addGlassRailing(6.38, -9.96, 6.38, 2.36, bY + 0.04, 1.05);
    addGlassRailing(2.85, -9.96, 6.38, -9.96, bY + 0.04, 1.05);
    // Nội thất & cây xanh trang trí ban công CEO tầng 3 (đặt lùi hẳn về phía sau z = -4.8, lối trước cửa z = [-1.5, +1.5] 100% thông thoáng!)
    addLoungeSet(4.55, bY + 0.08, -4.8, 1);
    addPlanterBox(5.78, bY + 0.08, -7.6, 0.72, 2.4);
    addPlanterBox(4.35, bY + 0.08, -9.38, 2.4, 0.68);
    addPottedTree(5.60, bY + 0.08, 1.55, 0.90);
    addBollardLight(5.92, bY + 0.08, 0.0);
    addBollardLight(5.92, bY + 0.08, -3.0);

    // --- 5B.2 SÂN THƯỢNG RỘNG TẦNG 2 (y = 7.30, x: [1.72..11.95], z: [-10.05..+7.15]) ---
    const tY = 7.30;
    // Cửa kính trượt tầng 2 (khung M.cream ĐỒNG MÀU với nan kính trắng xung quanh, mở ra khoảng sảnh trống trung tâm z: [-1.45, +1.55]!)
    addExteriorBalconyDoor(6.46, tY + 0.04, 0.05, 3.0, 3.1, M.cream);
    // Lan can kính chạy trọn chu vi 3 mặt mở của sân thượng tầng 2 — KÉO DÀI HẾT MÉP TRƯỚC sang tận góc trái x = 1.72 & bẻ góc vào tường (chừa khe thang sắt z: 5.40..6.10)!
    addGlassRailing(1.72, 7.08, 11.88, 7.08, tY, 1.12);      // mặt trước kéo dài trọn mép
    addGlassRailing(1.72, 6.10, 1.72, 7.08, tY, 1.12);       // hông trái đoạn nam thang sắt
    addGlassRailing(1.72, 4.70, 1.72, 5.40, tY, 1.12);       // hông trái đoạn bắc thang sắt
    addGlassRailing(11.88, -10.00, 11.88, 7.08, tY, 1.12);   // mặt hông phải
    addGlassRailing(6.48, -10.00, 11.88, -10.00, tY, 1.12);  // mặt sau
    // Khu sàn gỗ deck rộng ở trung tâm sân thượng
    box(g, 4.6, 0.08, 15.2, 9.15, tY, -1.45, deckWood);
    // Giàn lam gỗ Pergola + Sofa Lounge dời gọn về KHU BẮC (z: [-8.4, -2.4]) -> chừa nguyên sảnh cửa (z: [-1.8, +1.8]) 100% THÔNG THOÁNG!
    const pX0 = 7.1, pX1 = 11.1, pZ0 = -8.2, pZ1 = -2.6, pH = 2.65;
    for (const px of [pX0, pX1]) for (const pz of [pZ0, pZ1]) {
      box(g, 0.16, pH, 0.16, px, tY + 0.08, pz, M.metal);
    }
    for (const px of [pX0, pX1]) box(g, 0.16, 0.16, pZ1 - pZ0 + 0.3, px, tY + 0.08 + pH, (pZ0 + pZ1) / 2, M.metal);
    for (let i = 0; i <= 8; i++) {
      const pz = pZ0 + i * (pZ1 - pZ0) / 8;
      box(g, pX1 - pX0 + 0.4, 0.10, 0.14, (pX0 + pX1) / 2, tY + 0.16 + pH, pz, deckWood);
    }
    // Sofa lounge + bàn trà dưới giàn Pergola (hoàn toàn tách khỏi cửa ra ban công!)
    addLoungeSet(8.95, tY + 0.08, -5.4, 1);
    // Khu Café ngoài trời ở KHU NAM (z: +2.6 .. +5.8, mặt bàn đá trắng sáng nổi bật!)
    addCafeTable(9.15, tY + 0.08, 4.2);
    // Bồn cây xanh dọc lan can kính (né khoảng view sảnh cửa ở giữa!)
    addPlanterBox(11.25, tY + 0.08, 4.5, 0.72, 3.2);
    addPlanterBox(11.25, tY + 0.08, -5.4, 0.72, 4.6);
    addPlanterBox(9.15, tY + 0.08, -9.32, 4.2, 0.72);
    addPottedTree(7.30, tY + 0.08, 6.20, 1.05);
    addPottedTree(11.15, tY + 0.08, 6.20, 1.0);
    addPottedTree(7.30, tY + 0.08, -9.10, 0.95);
    // Đèn trụ sân vườn dọc lối đi & 2 bên sảnh cửa sân thượng
    for (const lz of [-8.8, -2.0, 1.9, 6.3]) addBollardLight(11.45, tY + 0.08, lz);

    // --- 5B.3 BAN CÔNG KÍNH MÁI TẦNG 1 (y = 5.55) ĐÓNG KÍN SANG PHẢI & THANG SẮT DỌC BÁM TƯỜNG NỐI 2 TẦNG ---
    addGlassRailing(-12.55, 7.88, 1.62, 7.88, 5.55, 1.0);    // đóng kín suốt mép trước từ -12.55 sang tận x = +1.62!
    addGlassRailing(1.62, 7.12, 1.62, 7.88, 5.55, 1.0);      // khóa kín góc phải đụng vào tường tầng 2
    addGlassRailing(-12.55, -9.95, -12.55, 7.88, 5.55, 1.0); // mặt hông trái
    addPlanterBox(-11.4, 5.55, 6.9, 1.8, 0.72);
    addPottedTree(-11.6, 5.55, 2.2, 1.05);
    addPottedTree(-11.6, 5.55, -3.5, 1.05);

    // Thang sắt dọc bám tường leo lên xuống giữa Ban Công Tầng 1 (y = 5.55) & Ban Công Tầng 2 (y = 7.30) tại x = 1.62, z = 5.75
    const ladX = 1.56, ladZ0 = 5.48, ladZ1 = 6.02;
    for (const lz of [ladZ0, ladZ1]) {
      // Thanh trụ dọc vươn cao lên làm tay vịn bước qua lan can tầng 2
      box(g, 0.07, 2.75, 0.07, ladX, 5.55, lz, M.metal);
      // Tay vịn gập ngang neo vào mép sàn tầng 2
      box(g, 0.36, 0.07, 0.07, ladX + 0.16, 8.26, lz, M.metal);
      box(g, 0.07, 1.00, 0.07, ladX + 0.32, 7.30, lz, M.metal);
      // Ngàm sắt bắt dính vào tường kem (x = 1.56 .. 1.82)
      for (const by of [5.85, 6.45, 7.05]) box(g, 0.26, 0.06, 0.06, ladX + 0.13, by, lz, M.metal);
    }
    // 6 bậc thang sắt ngang đều nhau
    for (let i = 0; i < 6; i++) {
      const ry = 5.78 + i * 0.29;
      box(g, 0.055, 0.055, ladZ1 - ladZ0, ladX, ry, (ladZ0 + ladZ1) / 2, M.metal);
    }

    // Thanh cam trang trí ở đỉnh & chân tháp: áp phẳng gọn sát mặt kính (z = 2.24)
    box(g, 8.2, 0.24, 0.12, -1.50, 25.15, 2.24, M.orange);
    box(g, 11.9, 0.20, 0.12, -3.35, 5.60, 2.24, towerOrange);

    // Lưới khung kính mặt hông phải PHÍA TRÊN TẦNG 3 (y: 17.80 .. 25.15, z: -9.80 .. +2.02) — đồng bộ 100% khung kem sáng towerCream, áp phẳng x = 2.71!
    for (let i = 1; i <= 5; i++) {
      const rz = -9.80 + i * (11.82 / 6);
      box(g, 0.06, 7.35, 0.08, 2.71, 17.80, rz, towerCream);
    }
    for (const ry of [18.75, 20.95, 23.15]) {
      box(g, 0.06, 0.08, 11.82, 2.71, ry, -3.89, towerCream);
    }
    box(g, 7.05, 0.17, 0.35, -8.475, 2.8, 8.04, M.cream);
    box(g, 10.5, 0.17, 0.35, 6.9, 2.1, 11.04, M.cream);

    // 7. Entrance Canopy & Signature Steps (ground-floor glass doors use f1Glass so Walk mode sees straight into lobby!)
    windows(g, 7.2, 3.6, 0.15, -0.65, 0.7, 9.3, 1, 3, f1Glass);
    box(g, 8.6, 0.45, 3.1, -0.65, 4.4, 9.7, M.orange).userData.toggleKey = 'canopy';
    for (const x of [-4.5, 3.2]) {
      box(g, 0.5, 4.25, 0.55, x, 0.35, 10.7, M.orange).userData.toggleKey = 'canopy';
    }
    box(g, 7.8, 0.055, 0.08, -0.65, 4.55, 11.29, M.white).userData.toggleKey = 'canopy';
    for (const x of [-4.5, 3.2]) {
      box(g, 0.055, 3.6, 0.065, x, 0.65, 11.01, M.white).userData.toggleKey = 'canopy';
    }
    box(g, 7.7, 0.12, 2.45, -0.65, 4.26, 9.7, M.moss).userData.toggleKey = 'canopy';
    for (const x of [-3.8, 2.5]) box(g, 0.16, 3.6, 0.25, x, 0.7, 9.45, M.stone);
    for (const z of [9, 9.5, 10]) {
      box(g, 7.1, 0.04, 0.06, -0.65, 4.23, z, M.stone).userData.toggleKey = 'canopy';
    }

    for (let i = 0; i < 4; i++) {
      box(g, 8.6 - i * 0.25, 0.12, 1.2, -0.65, 0.12 * i, 11.1 - i * 0.65, M.stone);
    }

    // 8. 3 Realistic Solar Panels on Roof (centered on deeper roof)
    for (const [x, w] of [[-3.8, 1.6], [-1.7, 2.4], [1, 1.3]]) {
      box(g, w, 0.85, 2.1, x, 25.95, -3.8, M.metal).userData.toggleKey = 'solar';
    }

    // 9. Vertical Orange Accent Fins (đưa 3 nan nằm lọt trong lõi sảnh vào f1Solid để không lơ lửng giữa sảnh khi Walk!)
    for (const x of [10.1, 10.55, 11, 11.45, 11.9, 12.35]) {
      box(g, 0.19, 5.9, 0.3, x, 0.6, 11.04, M.orange).userData.toggleKey = 'fins';
    }
    for (const x of [-1.7, -1.4, -1.1]) {
      box(f1Solid, 0.12, 4.5, 0.22, x, 0.65, 8.08, M.orange).userData.toggleKey = 'fins';
    }

    // 10. LOGO NỔI 3D CHÍNH THỨC AN PHIM (Chữ A cuộn phim + wordmark AN PHIM dập nổi 3D chuẩn thương hiệu)
    {
      const logoG = createAnPhim3DLogo({ width: 3.45, height: 3.45, depth: 0.16 });
      logoG.userData.toggleKey = 'shoulder';
      logoG.position.set(3.85, 15.18, 4.505);
      g.add(logoG);
    }

    // Flush rear curtain glazing on extended upper volumes, aligned cleanly left & right of solid elevator core [-3.05, +1.00].
    const towerLeftAt = y => -9.3 + (y - 5.55) * 3.7 / 19.95;
    const addSlantedRearPane = (y0, y1, rightX, cols) => {
      const s = new T.Shape();
      s.moveTo(towerLeftAt(y0) + 0.35, y0);
      s.lineTo(rightX, y0);
      s.lineTo(rightX, y1);
      s.lineTo(towerLeftAt(y1) + 0.35, y1);
      s.closePath();
      const paneGeo = new T.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
      paneGeo.translate(0, 0, -10.14);
      const m = new T.Mesh(paneGeo, M.glass);
      m.userData.windowPane = { alongX: true, rows: 2, cols };
      g.add(m);
    };
    // Floor 2 rear glazing (left of lift core & unified right bay x = [1.15, 6.20])
    addSlantedRearPane(6.2, 12.2, liftL - 0.15, 3);
    windows(g, 5.05, 5.8, 0.10, 3.675, 6.2, -10.12, 2, 3);
    // Floor 3 rear glazing (left of lift core & tower right bay x = [1.15, 2.55] — bên phải x = 2.7..6.4 là ban công mở!)
    addSlantedRearPane(13.5, 17.2, liftL - 0.15, 3);
    windows(g, 1.40, 3.8, 0.10, 1.85, 13.4, -10.12, 1, 1);

    // Hollow Floor-1 Perimeter Frame & Ceiling Shell (ONLY shown in Walk mode near HQ so glass reveals real Floor-1 interior!)
    // Appended at the very end of HQ() + marked exteriorOnly so existing hq_part_* indices and sectionOf() stay 100% identical!
    const f1Hollow = new T.Group();
    f1Hollow.name = 'hq-f1-hollow';
    f1Hollow.visible = false;
    f1Hollow.userData.exteriorOnly = true;
    f1Hollow.userData.noBatch = true;
    // 1. ONE UNIFIED FLAT HIGH CEILING (y=5.27) matching HQ's exact stepped footprint (ZERO overhang outside east Floor-2 glass!)
    // Rear strip (z: -10.10..-3.10) spans full width x: -12.60..+12.70; Front strip (z: -3.10..+7.00) steps cleanly to x: +11.76 (inside x=11.86 glass!)
    box(f1Hollow, 25.3, 0.28, 7.0, 0.05, 5.27, -6.60, M.cream);
    box(f1Hollow, 24.36, 0.28, 10.1, -0.42, 5.27, 1.95, M.cream);
    // Seamless Left Wing + Center front ceiling extension (z: 6.97..7.93, x: -12.60..+1.80) sealing sky gap above front-left glass!
    box(f1Hollow, 14.40, 0.28, 0.96, -5.40, 5.27, 7.45, M.cream);
    // Entrance Lobby ceiling ONLY covers the 1.5m exterior projection (z: 7.80..9.30) + thin exterior fascia above lobby roof (y: 4.95..5.55)
    box(f1Hollow, 8.6, 0.28, 1.50, -0.65, 4.67, 8.55, M.cream);
    box(f1Hollow, 6.75, 0.60, 0.20, -1.575, 4.95, 7.82, M.cream);
    // Outer front/east projection roof awning (aligned flush with chunkyBox -0.008 inset -> ZERO seam at z=7.0!)
    box(f1Hollow, 11.9, 0.40, 4.05, 6.9, 3.65, 9.02, M.stone);
    box(f1Hollow, 1.04, 0.40, 10.65, 12.32, 3.65, 2.22, M.stone);
    box(f1Hollow, 11.6, 0.26, 3.90, 6.9, 3.47, 8.95, M.cream);
    box(f1Hollow, 0.98, 0.26, 10.1, 12.21, 3.47, 1.95, M.cream);
    // Seal the 90cm stepped cheek wall at z=-3.10 (x: 11.78..12.70, y: 3.65..5.55) where Rear Right Wing meets East Awning
    box(f1Hollow, 0.94, 1.90, 0.22, 12.23, 3.65, -3.18, M.cream);
    // Flush thin exterior wall backing directly behind Floor-2 stepped terrace windows (x=11.71 & z=6.91, y=3.75..5.55 -> ZERO interior hang & ZERO exterior gap!)
    box(f1Hollow, 9.96, 1.80, 0.16, 6.80, 3.75, 6.91, M.cream);
    box(f1Hollow, 0.16, 1.80, 10.1, 11.71, 3.75, 1.95, M.cream);
    // 2. Entrance Lobby frame (x: -4.95..3.65, z: 9.20, opening x: -4.25..2.95, y: 0.70..4.30)
    box(f1Hollow, 8.6, 0.35, 0.24, -0.65, 0.35, 9.18, M.cream); // sill
    box(f1Hollow, 8.6, 0.65, 0.24, -0.65, 4.30, 9.18, M.cream); // header
    box(f1Hollow, 0.72, 4.6, 0.24, -4.59, 0.35, 9.18, M.cream); // left pier
    box(f1Hollow, 0.72, 4.6, 0.24, 3.29, 0.35, 9.18, M.cream);  // right pier
    box(f1Hollow, 0.22, 4.6, 1.45, -4.84, 0.35, 8.58, M.cream); // west lobby cheek
    box(f1Hollow, 0.22, 4.6, 1.45, 3.54, 0.35, 8.58, M.cream);  // east lobby cheek
    // 3. Left Wing Front (z: 7.82, opening x: -12.0..-4.95, y: 0.65..5.25) & West (x: -12.50, opening z: -9.8..7.6)
    box(f1Hollow, 7.75, 0.30, 0.24, -8.725, 0.35, 7.82, M.cream);
    box(f1Hollow, 7.75, 0.30, 0.24, -8.725, 5.25, 7.82, M.cream);
    box(f1Hollow, 0.62, 5.2, 0.24, -12.29, 0.35, 7.82, M.cream);
    box(f1Hollow, 0.24, 5.2, 0.24, -4.85, 0.35, 7.82, M.cream);
    box(f1Hollow, 0.24, 0.30, 18.0, -12.50, 0.35, -1.1, M.cream);
    box(f1Hollow, 0.24, 0.30, 18.0, -12.50, 5.25, -1.1, M.cream);
    box(f1Hollow, 0.24, 5.2, 0.34, -12.50, 0.35, -9.93, M.cream);
    box(f1Hollow, 0.24, 5.2, 0.34, -12.50, 0.35, 7.73, M.cream);
    // 4. Right Wing Front (z: 10.82, opening x: 1.65..12.15, y: 0.65..3.55) & West Cheek
    box(f1Hollow, 11.6, 0.30, 0.24, 6.9, 0.35, 10.82, M.cream);
    box(f1Hollow, 11.6, 0.20, 0.24, 6.9, 3.55, 10.82, M.cream);
    box(f1Hollow, 0.56, 3.4, 0.24, 1.38, 0.35, 10.82, M.cream);
    box(f1Hollow, 0.56, 3.4, 0.24, 12.42, 0.35, 10.82, M.cream);
    box(f1Hollow, 0.24, 3.4, 3.10, 1.22, 0.35, 9.35, M.cream);
    // 5. Right Wing East (x: 12.60, front opening z: -2.8..10.6, rear opening z: -10.0..-3.2)
    box(f1Hollow, 0.24, 0.30, 21.0, 12.60, 0.35, 0.4, M.cream);
    box(f1Hollow, 0.24, 0.20, 14.0, 12.60, 3.55, 3.9, M.cream);
    box(f1Hollow, 0.24, 0.30, 7.0, 12.60, 5.25, -6.6, M.cream);
    box(f1Hollow, 0.24, 3.4, 0.34, 12.60, 0.35, 10.73, M.cream);
    box(f1Hollow, 0.24, 5.2, 0.44, 12.60, 0.35, -3.00, M.cream);
    box(f1Hollow, 0.24, 5.2, 0.24, 12.60, 0.35, -9.98, M.cream);
    // 6. Rear Wall (z: -10.00, left opening x: -12.25..-3.25, right opening x: 1.25..12.25, y: 0.70..5.00)
    box(f1Hollow, 25.3, 0.35, 0.24, 0.05, 0.35, -10.00, M.cream);
    box(f1Hollow, 25.3, 0.55, 0.24, 0.05, 5.00, -10.00, M.cream);
    box(f1Hollow, 0.44, 5.2, 0.24, -12.38, 0.35, -10.00, M.cream);
    box(f1Hollow, 0.48, 5.2, 0.24, 12.46, 0.35, -10.00, M.cream);
    // Seal the exact 20cm & 25cm piers flanking the rear elevator shaft (-3.25..-3.05 and +1.00..+1.25)
    box(f1Hollow, 0.34, 5.2, 0.26, -3.14, 0.35, -10.00, M.cream);
    box(f1Hollow, 0.38, 5.2, 0.26, 1.12, 0.35, -10.00, M.cream);
    g.add(f1Hollow);

    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-0.65, 0, 12.3);
    g.add(socket);

    return g;
  }

  // ==========================================
  // --- PROCEDURAL DEPARTMENT FACTORY ---
  // ==========================================
  function department(style) {
    if (style === 'bank') return bankBuilding();
    if (style === 'vault') return vaultBuilding();

    const g = new T.Group();
    if (style === 'civic') {
      shell(g, 7, 5.1, 6, 2, 4);
      box(g, 2, 1.2, 5, -2.2, 5.3, 0, M.moss);
      entry(g, 2, 3.2, 2.1);
      box(g, 7.4, 0.2, 6.4, 0, 5.1, 0);
    } else if (style === 'archive') {
      shell(g, 5, 2.8, 4.8, 1, 2);
      box(g, 4.6, 0.2, 4.4, 0, 3, 0, M.moss);
      box(g, 3.4, 1.2, 0.12, 0, 0.5, 2.52, M.metal);
      for (const x of [-1.3, 0, 1.3]) box(g, 0.1, 1.2, 0.15, x, 0.5, 2.6, M.cream);
      entry(g, 1.2, 2.7, 1.8);
    } else if (style === 'ai') {
      shell(g, 9, 7.3, 7.5, 3, 6);
      box(g, 3.3, 2.5, 5, -2.5, 7.5, -0.5, M.moss);
      windows(g, 3, 2.1, 0.1, -2.5, 7.7, 2.1, 1, 2);
      box(g, 4.6, 0.35, 5.8, 2.4, 7.4, 0.5, M.orange);
      entry(g, 2.6, 4, 2.8);
      for (let x = -3.5; x < 4; x += 1.3) box(g, 0.14, 6.7, 0.3, x, 0.5, 3.9, M.cream);
    } else if (style === 'office') {
      shell(g, 6.5, 4.8, 6.1, 2, 4);
      box(g, 4, 1.4, 4.5, -1.1, 5, 0, M.glass);
      box(g, 4.3, 0.2, 4.8, -1.1, 6.4, 0);
      entry(g, 1.8, 3.2, 2.1);
    } else if (style === 'database') {
      box(g, 6.7, 3.8, 6, 0, 0, 0, M.stone);
      for (let i = 0; i < 4; i++) {
        box(g, 1.2, 2.9, 0.2, -2.3 + i * 1.5, 0.5, 3.08, M.moss);
        for (let j = 0; j < 6; j++) box(g, 0.8, 0.05, 0.08, -2.3 + i * 1.5, 0.8 + j * 0.4, 3.23, M.glass);
      }
      box(g, 7, 0.25, 6.3, 0, 3.8, 0);
      cylinder(g, 0.9, 1.3, -1.7, 4.05, -0.8, M.metal);
      cylinder(g, 0.9, 1.3, 1.7, 4.05, -0.8, M.metal);
      entry(g, 1.4, 3.35, 2);
    } else if (style === 'cloud') {
      shell(g, 4.8, 2.9, 4.5, 1, 3);
      box(g, 3.6, 1.1, 2.8, 0, 3.1, -0.4, M.glass);
      box(g, 3.9, 0.2, 3.1, 0, 4.2, -0.4);
      entry(g, 1.2, 2.4, 1.8);
    } else if (style === 'gateway') {
      shell(g, 4.2, 2.8, 4.5, 1, 2);
      box(g, 1.4, 1.4, 1.4, 1.1, 3, -0.8, M.moss);
      const dish = new T.Mesh(new T.SphereGeometry(0.65, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.stone);
      dish.rotation.z = -0.6;
      dish.position.set(1.1, 4.8, -0.8);
      g.add(dish);
      entry(g, 1.2, 2.4, 1.7);
    } else if (style === 'web') {
      shell(g, 4.7, 2.8, 4.5, 1, 3);
      box(g, 5, 0.2, 4.8, 0, 2.8, 0, M.moss);
      entry(g, 1.5, 2.4, 1.9);
      box(g, 2.7, 0.65, 0.1, 0, 2.1, 2.56, M.orange);
    } else if (style === 'studio') {
      box(g, 4.8, 2.6, 4.6, 0, 0, 0, M.moss);
      const roof = new T.Mesh(new T.CylinderGeometry(2.4, 2.4, 4.8, 16, 1, false, 0, Math.PI), M.stone);
      roof.rotation.set(Math.PI / 2, 0, Math.PI / 2);
      roof.scale.y = 0.35;
      roof.position.set(0, 2.6, 0);
      g.add(roof);
      entry(g, 2.2, 2.5, 2);
      box(g, 1.7, 0.7, 0.1, 0, 1.6, 2.65, M.glass);
    } else {
      shell(g, 4.9, 2.8, 4.4, 1, 3);
      box(g, 5.1, 0.2, 4.6, 0, 2.8, 0, M.stone);
      for (const x of [-1.7, 1.7]) box(g, 0.25, 2.6, 0.45, x, 0.1, 2.4);
      entry(g, 1.7, 2.5, 2);
    }
    const b = new T.Box3().setFromObject(g);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, b.max.z + 0.12);
    g.add(socket);
    return g;
  }

  function fit(g, grade, grades) {
    const [w, h, d] = grades[grade];
    g.updateMatrixWorld(true);
    let b = new T.Box3().setFromObject(g), size = b.getSize(new T.Vector3());
    const scale = Math.min(w / size.x, h / size.y, d / size.z);
    g.scale.setScalar(scale);
    g.updateMatrixWorld(true);
    b = new T.Box3().setFromObject(g);
    const center = b.getCenter(new T.Vector3());
    for (const child of g.children) {
      child.position.x -= center.x / scale;
      child.position.y -= b.min.y / scale;
      child.position.z -= center.z / scale;
    }
    g.updateMatrixWorld(true);
    b = new T.Box3().setFromObject(g);
    return { group: g, scale, bbox: b.getSize(new T.Vector3()).toArray(), minY: b.min.y };
  }

  function telegramTower() {
    const g = new T.Group();
    g.name = 'telegram-earth-station';

    // 1. Plinth & Ground Apron (Nền móng đá & Sân trạm viễn thông)
    box(g, 9.6, 0.35, 8.6, 0, 0, 0, M.stone);
    box(g, 9.0, 0.08, 8.0, 0, 0.35, 0, M.walk);

    // 2. Control & Operations Building (Nhà Điều Hành Trạm Viễn Thông Mặt Đất)
    const controlG = new T.Group();
    controlG.userData.toggleKey = 'controlBuilding';
    box(controlG, 4.8, 3.0, 4.4, -1.8, 0.35, 0.4, M.cream);
    box(controlG, 5.1, 0.22, 4.7, -1.8, 3.35, 0.4, M.stone);
    box(controlG, 5.15, 0.08, 4.75, -1.8, 3.57, 0.4, M.orange);

    // Cửa sổ phòng điều hành viễn thông (Teal glass)
    box(controlG, 2.0, 1.3, 0.1, -1.1, 1.4, 2.62, M.glass);
    box(controlG, 2.1, 0.08, 0.12, -1.1, 1.36, 2.62, M.stone);
    box(controlG, 0.08, 1.4, 0.12, -1.1, 1.35, 2.62, M.stone);

    // Biển hiệu Trạm Vệ Tinh Telegram
    sign(controlG, 'TELEGRAM EARTH STATION', 2.8, 0.55, -1.8, 3.05, 2.64, P.colors.brandMoss, P.colors.plaster);
    g.add(controlG);

    // Cửa ra vào kỹ thuật & Mái đón sảnh
    const portalG = new T.Group();
    portalG.userData.toggleKey = 'portal';
    box(portalG, 1.0, 2.1, 0.08, -3.1, 0.35, 2.62, M.dark);
    box(portalG, 0.8, 0.45, 0.08, -3.1, 1.85, 2.63, M.glass);
    box(portalG, 1.5, 0.12, 1.0, -3.1, 2.55, 3.1, M.orange);
    beam(portalG, [-3.7, 2.55, 3.5], [-3.7, 1.7, 2.6], 0.04, 0.04, M.dark);
    beam(portalG, [-2.5, 2.55, 3.5], [-2.5, 1.7, 2.6], 0.04, 0.04, M.dark);
    g.add(portalG);

    // Cụm máy chủ điều hòa / tản nhiệt công nghiệp trên nóc
    const roofEquipmentG = new T.Group();
    roofEquipmentG.userData.toggleKey = 'roofEquipment';
    box(roofEquipmentG, 1.3, 0.75, 1.0, -2.5, 3.65, 0.2, M.metal);
    cylinder(roofEquipmentG, 0.32, 0.15, -2.5, 4.4, 0.2, M.dark, 16);
    box(roofEquipmentG, 0.9, 0.6, 0.7, -1.0, 3.65, -0.6, M.metal);
    g.add(roofEquipmentG);

    // 3. Heavy-duty Satellite Pedestal Tower (Bệ Trụ Đài Xoay Vệ Tinh Tải Nặng)
    cylinder(g, 1.75, 1.8, 2.2, 0.35, -0.4, M.cream, 24);
    cylinder(g, 1.85, 0.2, 2.2, 2.15, -0.4, M.stone, 24);
    cylinder(g, 1.35, 2.4, 2.2, 2.35, -0.4, M.metal, 24);

    // Sàn quan sát & bảo trì kỹ thuật (Catwalk deck)
    cylinder(g, 2.1, 0.22, 2.2, 4.75, -0.4, M.metal, 8);
    box(g, 3.6, 0.7, 0.05, 2.2, 4.97, 1.6, M.metal);
    box(g, 3.6, 0.7, 0.05, 2.2, 4.97, -2.4, M.metal);
    box(g, 0.05, 0.7, 4.0, 4.2, 4.97, -0.4, M.metal);
    box(g, 0.05, 0.7, 4.0, 0.2, 4.97, -0.4, M.metal);

    // Cầu cáp quang dẫn sóng nối từ nóc trạm sang bệ tháp
    box(g, 1.3, 0.12, 0.3, 0.8, 3.9, 0.4, M.dark);
    cylinder(g, 0.07, 1.1, 1.4, 3.9, 0.4, M.orange, 12);

    // Khớp xoay 2 trục Azimuth & Elevation (Fork Mount càng nâng)
    cylinder(g, 1.0, 0.45, 2.2, 4.97, -0.4, M.dark, 16);
    box(g, 0.9, 0.75, 0.75, 2.2, 5.42, -0.4, M.dark);
    box(g, 0.32, 1.3, 0.55, 1.45, 5.75, -0.4, M.stone);
    box(g, 0.32, 1.3, 0.55, 2.95, 5.75, -0.4, M.stone);

    // 4. Hero Parabolic Dish Group (Chảo Parabol Khổng Lồ 4.6m)
    const dishGroup = new T.Group();
    dishGroup.userData.toggleKey = 'dish';
    dishGroup.position.set(2.2, 6.6, -0.4);
    dishGroup.rotation.x = -Math.PI * 0.22;
    dishGroup.rotation.y = Math.PI * 0.12;
    dishGroup.rotation.z = -0.06;

    // Đường cong lòng chảo Paraboloid quang học chuẩn xác y = c * r^2
    const pts = [];
    const R = 2.3;
    const depth = 0.65;
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const r = t * R;
      const y = (t * t) * depth;
      pts.push(new T.Vector2(r, -y));
    }
    const dishMesh = new T.Mesh(new T.LatheGeometry(pts, 36), M.white);
    dishMesh.castShadow = dishMesh.receiveShadow = true;
    dishGroup.add(dishMesh);

    // Vành thép bảo vệ mép chảo
    const rim = new T.Mesh(new T.TorusGeometry(R, 0.06, 12, 36), M.dark);
    rim.rotation.x = Math.PI / 2;
    dishGroup.add(rim);

    // Trục đỡ lưng chảo & Vòng giằng gia cố mặt sau
    cylinder(dishGroup, 0.45, 0.5, 0, -0.5, 0, M.dark, 16);
    const backRing = new T.Mesh(new T.TorusGeometry(1.35, 0.045, 8, 24), M.metal);
    backRing.rotation.x = Math.PI / 2;
    backRing.position.y = -0.3;
    dishGroup.add(backRing);

    // 4 nan giằng tỏa tròn sau lưng chảo
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 2) {
      const sx = Math.cos(a) * 1.8;
      const sz = Math.sin(a) * 1.8;
      beam(dishGroup, [0, -0.4, 0], [sx, -0.5, sz], 0.05, 0.05, M.metal);
    }

    // 4 chân chống vươn ra tiêu điểm (Quadpod Struts)
    const focalY = 1.35;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 2) {
      const sx = Math.cos(a) * (R * 0.88);
      const sz = Math.sin(a) * (R * 0.88);
      beam(dishGroup, [sx, -0.1, sz], [0, focalY, 0], 0.035, 0.035, M.dark);
    }

    // Củ thu sóng tâm chảo & Chóp đối tiêu điểm Cassegrain
    const hornGroup = new T.Group();
    hornGroup.position.set(0, focalY, 0);
    const hornCone = new T.Mesh(new T.ConeGeometry(0.24, 0.38, 16), M.orange);
    hornCone.rotation.x = Math.PI;
    hornGroup.add(hornCone);
    const subRef = new T.Mesh(new T.SphereGeometry(0.15, 12, 8), M.white);
    subRef.position.y = 0.12;
    hornGroup.add(subRef);
    dishGroup.add(hornGroup);

    g.add(dishGroup);

    // 5. Cột Phát Sóng Cao Tần & Cảnh Báo Hàng Không
    const antennaG = new T.Group();
    antennaG.userData.toggleKey = 'antennaMast';
    cylinder(antennaG, 0.09, 5.6, 3.5, 4.97, -1.6, M.metal, 12);
    cylinder(antennaG, 0.42, 0.32, 3.5, 8.2, -1.2, M.white, 16);
    cylinder(antennaG, 0.32, 0.28, 3.1, 7.2, -1.6, M.white, 16);

    for (let r of [0.35, 0.55]) {
      const ring = new T.Mesh(new T.TorusGeometry(r, 0.02, 8, 20), M.white);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(3.5, 9.2 + r * 0.8, -1.6);
      antennaG.add(ring);
    }

    const beaconMat = new T.MeshStandardMaterial({
      color: 0xff0000,
      emissive: 0xff1111,
      emissiveIntensity: 2.8,
      roughness: 0.1
    });
    const beacon = new T.Mesh(new T.SphereGeometry(0.15, 12, 12), beaconMat);
    beacon.position.set(3.5, 10.6, -1.6);
    antennaG.add(beacon);
    g.add(antennaG);

    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-3.1, 0, 3.6);
    g.add(socket);

    return g;
  }

  function hermesLab() {
    const g = new T.Group();
    g.name = 'hermes-robotics-lab';
    const ROUND = 64;
    cylinder(g, 4.8, 0.4, 0, 0, 0, M.stone, ROUND);
    cylinder(g, 4.2, 3.8, 0, 0.4, 0, M.cream, ROUND);
    cylinder(g, 4.25, 1.6, 0, 1.8, 0, M.glass, ROUND).userData.glazedShell = true;
    cylinder(g, 4.45, 0.25, 0, 4.2, 0, M.orange, ROUND);
    const upperBase = 4.44; // Sink the underside into the slab rather than sharing its top face.
    cylinder(g, 3.4, 7.05 - upperBase, 0, upperBase, 0, M.cream, ROUND).userData.slabRim = 1;
    cylinder(g, 3.45, 1.2, 0, 5.2, 0, M.glass, ROUND).userData.glazedShell = true;

    const domeG = new T.Group();
    domeG.userData.toggleKey = 'glassDome';
    const domeMat = new T.MeshStandardMaterial({ color: P.colors.referenceGlass, roughness: 0.15, metalness: 0.3 });
    const dome = new T.Mesh(new T.SphereGeometry(2.4, ROUND, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    dome.position.set(0, 7.05, 0);
    dome.castShadow = true;
    domeG.add(dome);
    cylinder(domeG, 2.5, 0.2, 0, 7.05, 0, M.metal, ROUND);
    g.add(domeG);

    const armG = new T.Group();
    armG.userData.toggleKey = 'roboticArm';
    const ox = -1.8, oy = 4.45, oz = 2.2;
    cylinder(armG, 0.45, 0.4, ox, oy, oz, M.metal, 16);
    cylinder(armG, 0.35, 0.35, ox, oy + 0.4, oz, M.orange, 16);
    beam(armG, [ox, oy + 0.75, oz], [ox + 0.8, oy + 2.3, oz + 0.6], 0.22, 0.22, M.orange);
    const knuckle = new T.Mesh(new T.SphereGeometry(0.24, 12, 12), M.metal);
    knuckle.position.set(ox + 0.8, oy + 2.3, oz + 0.6);
    knuckle.castShadow = true;
    armG.add(knuckle);
    beam(armG, [ox + 0.8, oy + 2.3, oz + 0.6], [ox + 1.7, oy + 1.8, oz + 1.5], 0.18, 0.18, M.metal);
    const wrist = new T.Mesh(new T.SphereGeometry(0.18, 12, 12), M.orange);
    wrist.position.set(ox + 1.7, oy + 1.8, oz + 1.5);
    wrist.castShadow = true;
    armG.add(wrist);
    box(armG, 0.08, 0.35, 0.12, ox + 1.62, oy + 1.75, oz + 1.85, M.white);
    box(armG, 0.08, 0.35, 0.12, ox + 1.78, oy + 1.75, oz + 1.85, M.white);
    box(armG, 0.22, 0.22, 0.22, ox + 1.7, oy + 1.75, oz + 1.95, M.moss);
    armG.traverse(part => {
      if (part.isMesh) part.userData.exteriorOnly = true;
    });
    g.add(armG);

    const dishG = new T.Group();
    dishG.userData.toggleKey = 'sensorDish';
    const dish = new T.Mesh(new T.SphereGeometry(0.9, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2.2), M.cream);
    dish.rotation.x = 0.5;
    dish.rotation.y = -0.4;
    dish.position.set(1.6, 7.3, -1.2);
    dish.castShadow = true;
    dishG.add(dish);
    cylinder(dishG, 0.06, 0.6, 1.6, 7.4, -1.2, M.metal);
    g.add(dishG);

    const portalG = new T.Group();
    portalG.userData.toggleKey = 'portal';
    box(portalG, 2.6, 2.4, 0.5, 0, 0.4, 4.1, M.metal);
    windows(portalG, 2.2, 2.0, 0.1, 0, 0.5, 4.36, 1, 2);
    box(portalG, 3.2, 0.2, 1.2, 0, 2.8, 4.4, M.orange);
    g.add(portalG);

    const signG = new T.Group();
    signG.userData.toggleKey = 'sign';
    sign(signG, 'HERMES ROBOTICS LAB', 3.4, 0.65, 0, 3.4, 4.3);
    g.add(signG);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 4.8);
    g.add(socket);
    return g;
  }

  function officeBuilding() {
    const g = new T.Group();
    g.name = 'ai-office-building';
    box(g, 9.6, 0.35, 8.8, 0, 0, 0, M.stone);
    box(g, 8.8, 6.2, 8.0, 0, 0.35, -0.2, M.cream);
    windows(g, 7.8, 1.4, 0.1, 0, 0.9, 3.82, 1, 5);
    windows(g, 7.8, 1.4, 0.1, 0, 2.8, 3.82, 1, 5);
    windows(g, 7.8, 1.4, 0.1, 0, 4.7, 3.82, 1, 5);
    windows(g, 0.1, 1.4, 6.6, 4.42, 2.8, -0.2, 1, 4);
    windows(g, 0.1, 1.4, 6.6, -4.42, 2.8, -0.2, 1, 4);
    for (let y = 2.3; y <= 6.2; y += 1.9) box(g, 8.4, 0.12, 0.45, 0, y, 4.0, M.orange);
    box(g, 3.4, 0.22, 1.6, 0, 2.4, 4.3, M.orange);
    for (const x of [-1.5, 1.5]) cylinder(g, 0.08, 2.05, x, 0.35, 4.8, M.metal);
    box(g, 5.2, 1.2, 4.8, -1.2, 6.55, -0.6, M.metal);
    box(g, 9.0, 0.45, 0.1, 0, 6.55, 3.75, M.stone);
    for (const [rx, rz] of [[1.8, 1.2], [2.8, 1.2]]) cylinder(g, 0.4, 0.9, rx, 6.55, rz, M.dark);
    sign(g, 'AI INNOVATION HUB', 4.0, 0.65, 0, 2.7, 3.9);
    // Lan can mái bao kín + vườn mái xanh (các tòa trong ảnh tham chiếu đều có mái hoàn thiện); thêm sau cùng để giữ partId cũ
    box(g, 9.0, 0.45, 0.1, 0, 6.55, -4.15, M.stone);
    for (const x of [-4.45, 4.45]) box(g, 0.1, 0.45, 8.0, x, 6.55, -0.2, M.stone);
    box(g, 2.6, 0.2, 3.6, 2.9, 6.55, -2.1, M.moss);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 4.6);
    g.add(socket);
    return g;
  }

  // ==========================================
  // --- CALENDAR GLASS DOME PAVILION (NHÀ VÒM LỊCH LÀM VIỆC) ---
  // ==========================================
  function scheduleKiosk() {
    const g = new T.Group();
    g.name = 'schedule-operations-kiosk';

    const domeGlassMat = new T.MeshStandardMaterial({
      color: 0x3fa8b5,
      roughness: 0.14,
      metalness: 0.25,
      transparent: true,
      opacity: 0.78
    });
    const ribMat = new T.MeshStandardMaterial({ color: 0x2c3a44, roughness: 0.45, metalness: 0.65 });

    // 1. Stepped circular warm-stone plaza & plinth
    cylinder(g, 4.45, 0.18, 0, 0, 0, M.walk, 24);
    cylinder(g, 3.85, 0.28, 0, 0.18, 0, M.stone, 24);

    // 2. Panoramic recessed turquoise glass drum + warm cream base ring
    cylinder(g, 3.25, 0.55, 0, 0.46, 0, M.cream, 20);
    const glassDrum = new T.Mesh(new T.CylinderGeometry(3.10, 3.10, 2.25, 20), domeGlassMat);
    glassDrum.position.set(0, 2.10, 0);
    glassDrum.castShadow = true;
    glassDrum.receiveShadow = true;
    g.add(glassDrum);

    // 8 architectural columns around the pavilion perimeter
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const cx = Math.cos(ang) * 3.35, cz = Math.sin(ang) * 3.35;
      cylinder(g, 0.18, 2.95, cx, 0.46, cz, M.cream, 10);
      cylinder(g, 0.24, 0.22, cx, 0.46, cz, M.stone, 10);
    }

    // 3. Chunky ring cornice (>= 0.30m) + AN PHIM orange accent ring
    cylinder(g, 3.72, 0.34, 0, 3.22, 0, M.cream, 24);
    cylinder(g, 3.84, 0.18, 0, 3.56, 0, M.orange, 24);

    // 4. Translucent faceted Glass Dome + 8 curved meridian ribs
    const domeGeo = new T.SphereGeometry(3.25, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const dome = new T.Mesh(domeGeo, domeGlassMat);
    dome.position.set(0, 3.68, 0);
    dome.castShadow = true;
    g.add(dome);
    for (let i = 0; i < 8; i++) {
      const rib = new T.Mesh(new T.TorusGeometry(3.28, 0.065, 6, 18, Math.PI), ribMat);
      rib.position.set(0, 3.68, 0);
      rib.rotation.y = (i / 8) * Math.PI;
      g.add(rib);
    }

    // 5. Iconic 3D AN PHIM Calendar Sculpture perched on the dome crown
    const calG = new T.Group();
    calG.position.set(0, 7.05, 0);
    calG.rotation.y = 0.28;
    // Pedestal collar on dome apex
    cylinder(calG, 0.85, 0.30, 0, -0.35, 0, M.stone, 16);
    // Calendar main page block (warm white) + bright AN PHIM orange header bar
    box(calG, 2.35, 1.55, 0.34, 0, 0.0, 0, M.white);
    box(calG, 2.42, 0.52, 0.40, 0, 1.52, 0, M.orange);
    // 3 silver binder rings at top
    for (const rx of [-0.72, 0, 0.72]) {
      const ring = new T.Mesh(new T.TorusGeometry(0.18, 0.055, 8, 16), M.metal);
      ring.position.set(rx, 2.08, 0);
      ring.rotation.y = Math.PI / 2;
      calG.add(ring);
    }
    // Crisp calendar grid graphic on both front and back faces
    const calCanvas = document.createElement('canvas');
    calCanvas.width = 256; calCanvas.height = 192;
    const cctx = calCanvas.getContext('2d');
    cctx.fillStyle = '#fffdf7'; cctx.fillRect(0, 0, 256, 192);
    cctx.fillStyle = '#e8833a'; cctx.fillRect(0, 0, 256, 46);
    cctx.fillStyle = '#ffffff'; cctx.font = '900 28px "Be Vietnam Pro", Arial, sans-serif';
    cctx.textAlign = 'center'; cctx.textBaseline = 'middle';
    cctx.fillText('LỊCH', 128, 24);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      cctx.fillStyle = (r === 1 && c === 2) ? '#e8833a' : '#dbe2ea';
      cctx.fillRect(24 + c * 54, 62 + r * 38, 42, 26);
    }
    const calTex = new T.CanvasTexture(calCanvas);
    calTex.colorSpace = T.SRGBColorSpace;
    const calFaceMat = new T.MeshBasicMaterial({ map: calTex });
    for (const s of [-1, 1]) {
      const face = new T.Mesh(new T.PlaneGeometry(2.18, 1.62), calFaceMat);
      face.position.set(0, 0.96, s * 0.21);
      face.rotation.y = s > 0 ? 0 : Math.PI;
      calG.add(face);
    }
    g.add(calG);

    // 6. Welcoming Front Portico facing +Z
    box(g, 2.9, 0.28, 1.35, 0, 2.95, 3.65, M.orange);
    box(g, 2.4, 2.45, 0.28, 0, 0.46, 3.32, M.dark);
    box(g, 1.9, 2.20, 0.14, 0, 0.50, 3.44, domeGlassMat);
    sign(g, 'LỊCH LÀM VIỆC', 2.8, 0.48, 0, 3.38, 3.92);

    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 4.4);
    g.add(socket);
    return g;
  }

  // ==========================================
  // --- REAL ORACLE CORPORATE HEADQUARTERS (OPTION 2: SANDSTONE RIBBON FACADE) ---
  // ==========================================

  // Helper dựng trọn vẹn bộ chữ 3D nổi ORACLE màu đỏ đùn khối nhô ra khỏi tường, đổ bóng thật
  function create3DOracleLetters(targetGroup, posX, posY, posZ) {
    const lettersGroup = new T.Group();
    lettersGroup.name = 'oracle-3d-hero-letters';
    lettersGroup.userData.toggleKey = 'oracleSign';

    const redMat = new T.MeshStandardMaterial({
      color: 0xEA1B25,
      roughness: 0.28,
      metalness: 0.20,
      emissive: 0x3a0000,
      emissiveIntensity: 0.25
    });

    const extrudeSettings = {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.012,
      bevelSegments: 2
    };

    // Chữ O
    function makeO(w = 0.54, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.18;
      s.moveTo(r, 0);
      s.lineTo(w - r, 0);
      s.quadraticCurveTo(w, 0, w, r);
      s.lineTo(w, h - r);
      s.quadraticCurveTo(w, h, w - r, h);
      s.lineTo(r, h);
      s.quadraticCurveTo(0, h, 0, h - r);
      s.lineTo(0, r);
      s.quadraticCurveTo(0, 0, r, 0);

      const hole = new T.Path();
      const hr = Math.max(0.04, r - t * 0.7);
      hole.moveTo(t + hr, t);
      hole.lineTo(w - t - hr, t);
      hole.quadraticCurveTo(w - t, t, w - t, t + hr);
      hole.lineTo(w - t, h - t - hr);
      hole.quadraticCurveTo(w - t, h - t, w - t - hr, h - t);
      hole.lineTo(t + hr, h - t);
      hole.quadraticCurveTo(t, h - t, t, h - t - hr);
      hole.lineTo(t, t + hr);
      hole.quadraticCurveTo(t, t, t + hr, t);
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ R
    function makeR(w = 0.50, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.14;
      s.moveTo(0, 0);
      s.lineTo(t, 0);
      s.lineTo(t, h * 0.42);
      s.lineTo(w - t * 0.8, 0);
      s.lineTo(w, 0);
      s.lineTo(w * 0.58, h * 0.42);
      s.lineTo(w - r, h * 0.42);
      s.quadraticCurveTo(w, h * 0.42, w, h * 0.42 + r);
      s.lineTo(w, h - r);
      s.quadraticCurveTo(w, h, w - r, h);
      s.lineTo(0, h);
      s.closePath();

      const hole = new T.Path();
      const hr = 0.05;
      const holeBottom = h * 0.42 + t;
      const holeTop = h - t;
      hole.moveTo(t, holeBottom);
      hole.lineTo(w - t - hr, holeBottom);
      hole.quadraticCurveTo(w - t, holeBottom, w - t, holeBottom + hr);
      hole.lineTo(w - t, holeTop - hr);
      hole.quadraticCurveTo(w - t, holeTop, w - t - hr, holeTop);
      hole.lineTo(t, holeTop);
      hole.closePath();
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ A
    function makeA(w = 0.52, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const hw = w * 0.5;
      const topW = 0.14;
      const htw = topW * 0.5;
      s.moveTo(0, 0);
      s.lineTo(t * 1.15, 0);
      s.lineTo(w * 0.26, h * 0.30);
      s.lineTo(w * 0.74, h * 0.30);
      s.lineTo(w - t * 1.15, 0);
      s.lineTo(w, 0);
      s.lineTo(hw + htw, h);
      s.lineTo(hw - htw, h);
      s.closePath();

      const hole = new T.Path();
      hole.moveTo(w * 0.31, h * 0.41);
      hole.lineTo(w * 0.69, h * 0.41);
      hole.lineTo(hw, h - t * 1.2);
      hole.closePath();
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ C
    function makeC(w = 0.50, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.18;
      const cut = 0.14;
      s.moveTo(w, h - cut);
      s.lineTo(w - t, h - cut);
      s.quadraticCurveTo(w - t, h - t, w - r, h - t);
      s.lineTo(r, h - t);
      s.quadraticCurveTo(t, h - t, t, h - r);
      s.lineTo(t, r);
      s.quadraticCurveTo(t, t, r, t);
      s.lineTo(w - r, t);
      s.quadraticCurveTo(w - t, t, w - t, cut);
      s.lineTo(w, cut);
      s.quadraticCurveTo(w, 0, w - r, 0);
      s.lineTo(r, 0);
      s.quadraticCurveTo(0, 0, 0, r);
      s.lineTo(0, h - r);
      s.quadraticCurveTo(0, h, r, h);
      s.lineTo(w - r, h);
      s.quadraticCurveTo(w, h, w, h - cut);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ L
    function makeL(w = 0.42, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      s.moveTo(0, 0);
      s.lineTo(w, 0);
      s.lineTo(w, t);
      s.lineTo(t, t);
      s.lineTo(t, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ E
    function makeE(w = 0.46, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const midW = w * 0.88;
      const midY = (h - t) * 0.5;
      s.moveTo(0, 0);
      s.lineTo(w, 0);
      s.lineTo(w, t);
      s.lineTo(t, t);
      s.lineTo(t, midY);
      s.lineTo(midW, midY);
      s.lineTo(midW, midY + t);
      s.lineTo(t, midY + t);
      s.lineTo(t, h - t);
      s.lineTo(w, h - t);
      s.lineTo(w, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    const letterDefs = [
      { geom: makeO(0.54, 0.62, 0.11), width: 0.54 },
      { geom: makeR(0.50, 0.62, 0.11), width: 0.50 },
      { geom: makeA(0.52, 0.62, 0.11), width: 0.52 },
      { geom: makeC(0.50, 0.62, 0.11), width: 0.50 },
      { geom: makeL(0.42, 0.62, 0.11), width: 0.42 },
      { geom: makeE(0.46, 0.62, 0.11), width: 0.46 }
    ];

    const spacing = 0.10;
    let curX = 0;
    for (const item of letterDefs) {
      const mesh = new T.Mesh(item.geom, redMat);
      mesh.position.set(curX, 0, 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lettersGroup.add(mesh);
      curX += item.width + spacing;
    }

    lettersGroup.position.set(posX, posY, posZ);
    targetGroup.add(lettersGroup);
  }


  function oracleCloudBuilding() {
    const g = new T.Group();
    g.name = 'oracle-corporate-sandstone-ribbon-campus';

    // 1. Plinth & Forecourt Plaza (Nền móng đá kiên cố & vỉa hè: 13.0m x 10.4m)
    box(g, 13.0, 0.35, 10.4, 0, 0, -0.2, M.stone);
    box(g, 12.4, 0.08, 9.8, 0, 0.35, -0.2, M.walk);

    // Dải hàng rào cây bụi Shrub Hedges chuẩn dự án AN PHIM (Thay thế hàng cây chậu tròn cũ theo đúng ảnh mẫu của Sếp)
    const treesG = new T.Group();
    treesG.userData.toggleKey = 'trees';

    // Dải hàng rào cây bụi Shrub Hedge chạy dọc theo hàng cột mặt tiền bên phải (X: -0.55 -> 4.85, Dài 5.4m)
    const shrubHedge = createShrubHedgeRow({ length: 5.4, height: 0.88, depth: 0.62 });
    shrubHedge.position.set(2.15, 0.35, 4.22);
    treesG.add(shrubHedge);

    // Cột đèn chiếu sáng công viên màu đen ở hai góc lối đi (Khớp chuẩn vị trí sếp đã tinh chỉnh)
    for (const lx of [-5.82, 5.90]) {
      cylinder(treesG, 0.05, 2.2, lx, 0.35, 4.25, M.dark, 8);
      box(treesG, 0.35, 0.08, 0.15, lx, 2.50, 4.25, M.dark);
    }
    g.add(treesG);

    // 2. KHỐI THÂN NHÀ CHÍNH 3 TẦNG (Lùi độ sâu về sau theo yêu cầu của Sếp: Sâu 8.2m, Z = -0.66)
    box(g, 12.2, 6.6, 8.2, 0, 0.35, -0.66, M.cream);

    // 3. KHỐI MẶT TIỀN TRUNG TÂM BÊ TÔNG SA THẠCH 3 TẦNG (Lùi về Z = 3.44m, cách xa hàng cây 0.23m)
    // TẦNG 1: Hệ cột trụ bê tông đứng (Colonnade Piers) cao 1.95m
    box(g, 9.2, 1.95, 0.10, 0, 0.35, 3.32, M.glass); // Kính nền tầng 1 thụt vào
    for (let x = -4.4; x <= 4.4; x += 1.1) {
      box(g, 0.36, 1.95, 0.32, x, 0.35, 3.44, M.cream); // Cột sa thạch tầng 1
    }

    // TẦNG 2 & 3: CÁC DẢI BĂNG KÍNH NGANG (Ribbon Windows Tầng 2 & Tầng 3)
    const ribbonWindowsG = new T.Group();
    ribbonWindowsG.userData.toggleKey = 'ribbonWindows';
    // TẦNG 2:
    box(ribbonWindowsG, 9.2, 0.65, 0.30, 0, 2.30, 3.44, M.cream); // Tường đai tầng 2
    box(ribbonWindowsG, 9.0, 1.05, 0.12, 0, 2.95, 3.42, M.glass); // Dải kính băng ngang tầng 2
    for (let x = -4.2; x <= 4.2; x += 0.75) {
      box(ribbonWindowsG, 0.05, 1.05, 0.16, x, 2.95, 3.44, M.dark); // Nan kính chia ô nhỏ
    }
    // TẦNG 3:
    box(ribbonWindowsG, 9.2, 0.65, 0.30, 0, 4.00, 3.44, M.cream); // Tường đai tầng 3
    box(ribbonWindowsG, 9.0, 1.05, 0.12, 0, 4.65, 3.42, M.glass); // Dải kính băng ngang tầng 3
    for (let x = -4.2; x <= 4.2; x += 0.75) {
      box(ribbonWindowsG, 0.05, 1.05, 0.16, x, 4.65, 3.44, M.dark);
    }
    g.add(ribbonWindowsG);

    // TRÁN TƯỜNG TRÊN CÙNG BÊ TÔNG SA THẠCH (Parapet Fascia: Y = 5.70 -> 6.95m, cao 1.25m)
    box(g, 9.2, 1.25, 0.32, 0, 5.70, 3.44, M.cream);

    // 4. CHỮ THƯƠNG HIỆU "ORACLE" 3D NỔI MÀU ĐỎ NỔI BẬT Ở GÓC PHẢI (Hero 3D Extruded Red Letters)
    // Bộ chữ nổi 3D đùn khối nhô ra khỏi tường, đổ bóng thật
    create3DOracleLetters(g, 0.85, 6.00, 3.61);

    // 5. HAI CÁNH KÍNH HAI BÊN ĐẦU HỒI (Full Glass Curtain Wall Wings: Trái & Phải - Lùi theo độ sâu 8.2m)
    // Cánh trái (X: -6.1 -> -4.6, Rộng 1.5m)
    box(g, 1.5, 6.6, 8.2, -5.35, 0.35, -0.66, M.glass);
    for (let f = 0; f <= 3; f++) {
      const fy = 0.35 + f * 1.95;
      box(g, 1.55, 0.16, 8.25, -5.35, fy, -0.66, M.white); // Dải spandrel trắng ngang cánh trái
      box(g, 1.56, 0.06, 8.26, -5.35, fy + 0.05, -0.66, M.dark);
    }

    // Cánh phải (X: 4.6 -> 6.1, Rộng 1.5m)
    box(g, 1.5, 6.6, 8.2, 5.35, 0.35, -0.66, M.glass);
    for (let f = 0; f <= 3; f++) {
      const fy = 0.35 + f * 1.95;
      box(g, 1.55, 0.16, 8.25, 5.35, fy, -0.66, M.white); // Dải spandrel trắng ngang cánh phải
      box(g, 1.56, 0.06, 8.26, 5.35, fy + 0.05, -0.66, M.dark);
    }

    // 6. CỔNG SẢNH ĐÓN KHÁCH (Entrance Canopy & Door Trim - Lùi hài hòa với mặt tiền)
    const canopyG = new T.Group();
    canopyG.userData.toggleKey = 'canopy';
    // Mái che sảnh đón màu cam AN PHIM rực rỡ
    box(canopyG, 2.6, 0.18, 1.1, -3.2, 2.15, 3.85, M.orange);
    box(canopyG, 2.65, 0.06, 1.15, -3.2, 2.33, 3.85, M.orange);
    // Khung viền cửa sảnh đón màu cam
    box(canopyG, 2.3, 0.08, 0.12, -3.2, 2.08, 3.48, M.orange);
    box(canopyG, 0.08, 1.75, 0.12, -4.3, 0.35, 3.48, M.orange);
    box(canopyG, 0.08, 1.75, 0.12, -2.1, 0.35, 3.48, M.orange);
    windows(canopyG, 2.1, 1.72, 0.10, -3.2, 0.35, 3.46, 1, 2);
    box(canopyG, 2.8, 0.12, 0.6, -3.2, 0.12, 3.85, M.stone);
    g.add(canopyG);

    // 7. TẦNG MÁI PHẲNG & TRẦN MÁI MÀU CAM (Roof Parapet & Soffit Deck - Sâu 8.3m, Z = -0.66)
    box(g, 12.3, 0.30, 8.3, 0, 6.95, -0.66, M.cream);

    // Diềm trần & mặt phẳng trần sàn mái màu cam AN PHIM rực rỡ
    const orangeRoofG = new T.Group();
    orangeRoofG.userData.toggleKey = 'orangeRoof';
    box(orangeRoofG, 12.4, 0.10, 8.4, 0, 7.25, -0.66, M.orange);
    box(orangeRoofG, 12.2, 0.04, 8.2, 0, 7.33, -0.66, M.orange);
    g.add(orangeRoofG);

    // Khối kỹ thuật giật cấp nhô cao phía sau mái (Penthouse Y = 6.95 -> 7.55m)
    const penthouseG = new T.Group();
    penthouseG.userData.toggleKey = 'penthouse';
    box(penthouseG, 8.4, 0.60, 4.8, 0, 6.95, -1.9, M.cream);
    box(penthouseG, 8.5, 0.08, 4.9, 0, 7.55, -1.9, M.orange);
    // Cụm điều hòa HVAC
    box(penthouseG, 2.4, 0.80, 1.6, -1.8, 7.63, -1.9, M.metal);
    cylinder(penthouseG, 0.40, 0.10, -2.4, 8.45, -1.9, M.dark, 16);
    cylinder(penthouseG, 0.40, 0.10, -1.2, 8.45, -1.9, M.dark, 16);
    g.add(penthouseG);

    // Sân mái trước khối kỹ thuật: lan can kem, dàn pin mặt trời và bồn cây (mái trong ảnh tham chiếu không để trống).
    // Thêm sau cùng: partId của Studio đánh theo thứ tự mesh, chi tiết mới không được chen vào giữa.
    const roofDeckG = new T.Group();
    roofDeckG.userData.toggleKey = 'roofEquipment';
    box(roofDeckG, 12.4, 0.32, 0.16, 0, 7.37, 3.46, M.cream);
    for (const x of [-6.12, 6.12]) box(roofDeckG, 0.16, 0.32, 8.4, x, 7.37, -0.66, M.cream);
    roofKitbash(roofDeckG, 12.2, 8.2, 7.33, {
      solarCount: 3, solarStartX: -4.4, solarZ: 2.0,
      hvac: false,
      planter: true, planterX: 3.9, planterZ: 2.1
    });
    g.add(roofDeckG);

    // Socket vị trí nhân vật bước vào sảnh
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-3.2, 0, 4.3);
    g.add(socket);

    return g;
  }

  // ==========================================
  // --- SILICON VALLEY TECH CAMPUS / META REPOSITORY ---
  // ==========================================
  function databaseBuilding() {
    const g = new T.Group();
    g.name = 'silicon-valley-meta-tech-campus';

    // 1. Forecourt Plinth & Landscaped Plaza (Nền móng đá & Sân đi bộ: 10.4m x 8.6m)
    box(g, 10.4, 0.30, 8.6, 0, 0, -0.2, M.stone);
    box(g, 9.8, 0.08, 8.0, 0, 0.30, -0.2, M.walk);

    // Hàng cột trụ an ninh bảo vệ (Security Bollards) dọc lối vào phía trước
    const bollardsG = new T.Group();
    bollardsG.userData.toggleKey = 'bollards';
    for (let x = -4.2; x <= 4.2; x += 0.95) {
      cylinder(bollardsG, 0.05, 0.55, x, 0.38, 4.0, M.metal, 12);
    }
    // Hai bồn cây xanh tiểu cảnh hai bên lối vào
    box(bollardsG, 1.2, 0.25, 1.2, -4.4, 0.38, 3.3, M.stone);
    cylinder(bollardsG, 0.35, 0.75, -4.4, 0.63, 3.3, M.moss, 12);
    box(bollardsG, 1.2, 0.25, 1.2, 4.4, 0.38, 3.3, M.stone);
    cylinder(bollardsG, 0.35, 0.75, 4.4, 0.63, 3.3, M.moss, 12);
    g.add(bollardsG);

    // 2. Khối Thân Nhà Chính 4 Tầng Hiện Đại (Main Body: Rộng 9.6m x Cao 7.5m x Sâu 7.2m)
    box(g, 9.6, 7.5, 7.2, 0, 0.35, -0.4, M.cream);

    // 3. CÁNH TRÁI & TRUNG TÂM: MẶT DỰNG VÁCH KÍNH TRÀN VIỀN (Full Curtain Wall Facade)
    const curtainG = new T.Group();
    curtainG.userData.toggleKey = 'curtainWall';
    // Tấm kính lớn nguyên khối trong suốt mặt trước (X: -4.8 -> 0.6, Rộng 5.4m, Cao 7.5m)
    box(curtainG, 5.4, 7.5, 0.08, -2.1, 0.35, 3.22, M.glass);
    // Tấm kính bên hông trái
    box(curtainG, 0.08, 7.5, 7.2, -4.8, 0.35, -0.4, M.glass);

    // Lưới nan nhôm đứng (Vertical Mullions) màu kim loại sẫm sắc sảo
    for (let x = -4.8; x <= 0.65; x += 0.9) {
      box(curtainG, 0.06, 7.5, 0.12, x, 0.35, 3.24, M.dark);
    }
    // Nan nhôm bên hông trái
    for (let z = -3.8; z <= 3.0; z += 1.1) {
      box(curtainG, 0.12, 7.5, 0.06, -4.82, 0.35, z, M.dark);
    }

    // Dầm sàn ngang chia 4 tầng (Floor Transoms & Slabs) lộ sau lớp kính
    for (let f = 1; f <= 3; f++) {
      const fy = 0.35 + f * 1.88;
      box(curtainG, 5.4, 0.14, 0.14, -2.1, fy, 3.24, M.dark);
      box(curtainG, 0.14, 0.14, 7.2, -4.82, fy, -0.4, M.dark);
      // Sàn bê tông ẩn hiện sau kính
      box(curtainG, 5.2, 0.10, 7.0, -2.1, fy - 0.05, -0.4, M.stone);
    }
    g.add(curtainG);

    // 4. BIỂU TƯỢNG LOGO 3D SUPABASE NỔI BẬT (Hero 3D Supabase Emerald Bolt Symbol)
    // Gắn nổi bật ngay giữa mặt tiền vách kính ở cao độ tầng 2-3 (y = 4.4m, z = 3.35m)
    const logoGroup = new T.Group();
    logoGroup.name = 'hero-3d-supabase-logo';
    logoGroup.userData.toggleKey = 'supabaseLogo';

    // Mảnh trái (Upper-left emerald shard)
    const s1 = new T.Shape();
    s1.moveTo(0.04, 0.95);
    s1.lineTo(-0.75, -0.05);
    s1.lineTo(-0.75, -0.36);
    s1.lineTo(-0.08, -0.36);
    s1.lineTo(0.04, -0.16);
    s1.closePath();
    const g1 = new T.ExtrudeGeometry(s1, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 3 });
    const meshL = new T.Mesh(g1, M.supabaseGreen);
    meshL.castShadow = true;
    logoGroup.add(meshL);

    // Mảnh phải (Lower-right dark emerald shard - đối xứng qua tâm và trượt nhẹ)
    const s2 = new T.Shape();
    s2.moveTo(-0.04, -0.95);
    s2.lineTo(0.75, 0.05);
    s2.lineTo(0.75, 0.36);
    s2.lineTo(0.08, 0.36);
    s2.lineTo(-0.04, 0.16);
    s2.closePath();
    const g2 = new T.ExtrudeGeometry(s2, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 3 });
    const meshR = new T.Mesh(g2, M.supabaseDark);
    meshR.castShadow = true;
    logoGroup.add(meshR);

    logoGroup.position.set(-2.1, 4.4, 3.34);
    g.add(logoGroup);

    // 5. CÁNH PHẢI: KHỐI VĂN PHÒNG BÊ TÔNG HIỆN ĐẠI (Punched Concrete Wing)
    // 4 tầng cửa sổ kính băng ngang hình chữ nhật chia ô (X: 0.6 -> 4.8)
    for (let f = 0; f < 4; f++) {
      const fy = 0.35 + f * 1.88;
      // Cửa sổ mặt trước
      recessedWindows(g, 3.6, 1.25, 0.12, 2.7, fy + 0.94, 3.22, 1, 3, { depth: 0.18 });
      // Cửa sổ mặt bên phải (X = 4.8)
      recessedWindows(g, 5.6, 1.25, 0.12, 4.82, fy + 0.94, -0.4, 1, 4, { depth: 0.18, axis: 'z' });
    }

    // 6. CỔNG SẢNH ĐÓN NHÔ RA PHÍA TRƯỚC (Cantilevered Entrance Portal)
    const portalG = new T.Group();
    portalG.userData.toggleKey = 'portal';
    // Khung cổng màu trắng thanh lịch nhô ra phía trước (Z = 3.6m)
    box(portalG, 2.8, 2.25, 0.85, -2.1, 0.35, 3.65, M.white);
    // Hốc cửa kính 2 cánh khung nhôm tối màu
    windows(portalG, 2.2, 1.95, 0.10, -2.1, 0.35, 4.02, 1, 2);
    // Bậc tam cấp đá đón khách
    box(portalG, 3.4, 0.12, 0.65, -2.1, 0.12, 4.35, M.stone);
    box(portalG, 3.2, 0.12, 0.65, -2.1, 0, 4.75, M.stone);
    g.add(portalG);

    // 7. TẦNG MÁI PHẲNG HIỆN ĐẠI (Modern Minimalist Parapet Roof)
    box(g, 9.8, 0.45, 7.4, 0, 7.85, -0.4, M.cream);
    box(g, 9.9, 0.08, 7.5, 0, 8.28, -0.4, M.white);
    box(g, 9.4, 0.04, 7.0, 0, 7.90, -0.4, M.roofDark); // Sàn mái phẳng

    // Cụm điều hòa công nghiệp HVAC giấu gọn trên mái
    const roofG = new T.Group();
    roofG.userData.toggleKey = 'roofEquipment';
    box(roofG, 2.2, 0.85, 1.6, 2.0, 7.94, -1.6, M.metal);
    cylinder(roofG, 0.38, 0.10, 1.5, 8.80, -1.6, M.dark, 16);
    cylinder(roofG, 0.38, 0.10, 2.5, 8.80, -1.6, M.dark, 16);
    // Dàn pin mặt trời, giếng trời kính và bồn cây mái
    roofKitbash(roofG, 9.4, 7.0, 8.30, {
      solarCount: 2, solarStartX: -3.2, solarZ: -1.7,
      hvac: false,
      planter: true, planterX: -2.6, planterZ: 1.7
    });
    box(roofG, 2.6, 0.22, 1.8, 2.0, 8.36, 1.5, M.stone);
    box(roofG, 2.3, 0.16, 1.5, 2.0, 8.54, 1.5, M.glass);
    box(roofG, 0.08, 0.2, 1.5, 2.0, 8.54, 1.5, M.cream);
    g.add(roofG);

    // Socket vị trí nhân vật bước vào sảnh
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-2.1, 0, 5.2);
    g.add(socket);

    return g;
  }

  function googleCloudBuilding() {
    const g = new T.Group();
    g.name = 'google-cloud-edge-node';
    box(g, 6.8, 0.35, 5.8, 0, 0, 0, M.stone);
    box(g, 6.0, 3.4, 5.0, 0, 0.35, -0.2, M.cream);
    windows(g, 5.2, 2.6, 0.1, 0, 0.7, 2.32, 2, 4);
    windows(g, 0.1, 2.6, 4.2, 3.02, 0.7, -0.2, 2, 3);
    box(g, 6.6, 0.22, 5.6, 0, 3.75, -0.1, M.cream);
    box(g, 6.75, 0.06, 5.75, 0, 3.93, -0.1, M.orange);
    box(g, 6.4, 0.12, 5.4, 0, 3.97, -0.1, M.moss);
    box(g, 2.6, 0.18, 1.4, 0, 2.4, 2.8, M.orange);
    for (const x of [-1.1, 1.1]) box(g, 0.12, 2.05, 0.12, x, 0.35, 3.3, M.metal);
    sign(g, 'GOOGLE CLOUD', 2.6, 0.5, 0, 2.8, 2.8);
    cylinder(g, 0.5, 0.6, 1.2, 4.09, -1.0, M.metal, 12);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 3.6);
    g.add(socket);
    return g;
  }

  // Tòa nhỏ dựng bằng code theo ảnh tham chiếu (thay các model GLB mặt phẳng): khối kem bo cạnh, băng kính ngọc,
  // mái hiên cam, gờ mái + lan can, mái có thiết bị / pin mặt trời / vườn. Chỉ là hình khối; không chứa dữ liệu vận hành.
  // Mỗi tòa = một khối đế (podium, có cửa chính) + tùy chọn một khối tháp (tower) hẹp hơn đặt lệch trên đế, để dáng nhà khác nhau:
  //   tower.span / depth = tỉ lệ bề rộng / chiều sâu so với đế; tower.side = -1 trái, 1 phải, 0 giữa; phần mái đế còn hở là sân thượng (terrace).
  //   roof = thiết bị trên mái: units | ac | solar | garden | lounge | crown; deck = tấm mái cam nhô ra thay cho lan can.
  // wing = cánh nhà thấp hơn nối vào một bên khối đế, tạo mặt bằng chữ L: side = -1 trái / 1 phải, len = chiều dài nhô ra khỏi tường bên,
  //   d = chiều sâu cánh, at = 'back' (góc lõm chữ L ở phía trước) | 'front'; mái cánh là sân thượng (wing.roof).
  // plot = [rộng, sâu] mặt bằng tối đa trên campus (m). Tòa không có cánh: bằng đúng mặt bằng của model cũ, giữ nguyên khe hở 5 m.
  // Tòa có cánh (lô được nới rộng tại chỗ): plotHeight = chiều cao tối đa (m); front = khoảng cách từ vị trí trong topology tới mép trước
  //   của lô (bằng nửa chiều sâu lô cũ). Khối đế vẫn đứng đúng vị trí topology và cửa chính ở chỗ cũ; lô chỉ nới về phía cánh và ra sau.
  // Kích thước theo đơn vị mô hình, sát tỉ lệ thật (hệ số co khi đặt vào lô ~0.9-1) để tầng, ô kính và gờ mái to, dày khối như ảnh mẫu
  const SMALL_BUILDINGS = {
    documents: {scale: 1.25, w: 5.0, d: 4.6, fh: 2.3, cols: 2, stripe: true, podium: 2, tower: {floors: 1, span: 0.62, side: 1, roof: 'units'},
      wing: {side: -1, len: 5.6, d: 4.0, at: 'back', floors: 2, fh: 1.95, cols: 3, roof: 'lounge'}, plot: [10.5, 6.13], plotHeight: 9.2, front: 3.065},
    drive: {scale: 1.25, w: 5.6, d: 5.4, fh: 2.7, cols: 3, garage: true, podium: 1, terrace: 'solar', tower: {floors: 1, fh: 2.2, span: 0.55, side: -1, roof: 'ac'},
      wing: {side: 1, len: 4.8, d: 4.2, at: 'back', floors: 1, fh: 2.7, cols: 2, roof: 'garden'}, plot: [10.0, 6.4], plotHeight: 6.4, front: 1.66},
    google: {scale: 1.25, w: 3.2, d: 6.2, fh: 2.2, cols: 2, stripe: true, podium: 3, roof: 'solar', deck: true, sign: 'GOOGLE CLOUD',
      wing: {side: 1, len: 4.8, d: 4.2, at: 'front', floors: 2, fh: 2.1, cols: 3, roof: 'solar'}, plot: [8.2, 7.2], plotHeight: 8.2, front: 2.5},
    proj_24: {scale: 1.25, w: 5.6, d: 5.0, fh: 2.3, cols: 2, podium: 2, tower: {floors: 1, span: 0.6, side: 1, roof: 'garden'}, plot: [6.2, 5.77], plotHeight: 8.4},
    proj_25: {scale: 1.25, w: 5.6, d: 4.2, fh: 2.3, cols: 3, podium: 1, terrace: 'none', tower: {floors: 1, span: 0.72, depth: 0.74, side: 0, roof: 'solar', deck: true}, plot: [5.0, 4.4], plotHeight: 5.6},
    proj_05: {scale: 1.15, w: 3.4, d: 2.8, fh: 2.0, cols: 2, podium: 2, roof: 'crown', plot: [3.0, 3.29], plotHeight: 5.6},
    other: {w: 4.8, d: 4.6, cols: 3, podium: 2, roof: 'garden', plot: [4.4, 4.4]}
  };
  const smallBuildingSpec = kind => SMALL_BUILDINGS[kind] || SMALL_BUILDINGS.other;
  // scale phóng cả lô (rộng, cao, sâu, mép trước) so với kích thước dựng hình, để tòa nhỏ to tương xứng với khuôn viên như ảnh mẫu.
  // {size: [rộng, cao | null, sâu], front}; cao = null thì dùng chiều cao của hạng công trình (grade); front = null thì lô nằm cân quanh vị trí topology
  const smallBuildingPlot = kind => {
    const K = smallBuildingSpec(kind);
    const k = K.scale || 1;
    return {size: [K.plot[0] * k, K.plotHeight ? K.plotHeight * k : null, K.plot[1] * k], front: K.front != null ? K.front * k : null};
  };

  // Chồng các tầng của một khối: thân kem, băng kính bốn mặt, bệ cửa sổ chạy quanh. entry = 'door' | 'garage' cho mặt trước tầng trệt.
  function smallFloors(g, {x, w, d, y, floors, fh, cols, stripe, entry}) {
    const zf = d / 2 + 0.03;
    let top = y;
    for (let f = 0; f < floors; f++) {
      box(g, w, fh, d, x, top, 0, M.cream);
      const by = top + 0.5, bh = fh - 0.9;
      if (f === 0 && entry === 'garage') {
        const gw = w / 2 - 1.2, gh = fh - 0.8;
        for (const gx of [-w / 4 - 0.2, w / 4 + 0.2]) {
          box(g, gw, gh, 0.1, x + gx, top, zf, M.metal);
          for (let r = 1; r < 6; r++) box(g, gw, 0.04, 0.14, x + gx, top + r * gh / 6, zf, M.dark);
        }
      } else if (f === 0 && entry === 'door') {
        const sw = (w - 2.6) / 2 - 0.35;
        for (const sgn of [-1, 1]) windows(g, sw, bh, 0.1, x + sgn * (1.3 + sw / 2 + 0.05), by, zf, 1, Math.max(1, Math.round(sw / 0.9)));
      } else windows(g, w - 0.9, bh, 0.1, x, by, zf, 1, cols);
      if (f === 0 && entry) windows(g, 1.3, 1.6, 0.12, x, top + 0.02, zf + 0.01, 1, 2); // cửa chính
      windows(g, w - 0.9, bh, 0.1, x, by, -zf, 1, cols);
      for (const sgn of [-1, 1]) { // băng kính trên mặt bên (pháp tuyến ±x)
        const sx = x + sgn * (w / 2 + 0.03), len = d - 1.0;
        box(g, 0.1, bh, len, sx, by, 0, M.glass);
        for (let i = 0; i <= 3; i++) box(g, 0.14, bh + 0.1, 0.07, sx, by - 0.04, -len / 2 + i * len / 3, M.cream);
      }
      box(g, w + 0.12, 0.07, d + 0.12, x, by - 0.1, 0, M.cream); // bệ cửa sổ chạy quanh
      top += fh;
      if (stripe && f < floors - 1) box(g, w + 0.14, 0.12, d + 0.14, x, top - 0.06, 0, M.orange);
    }
    return top;
  }

  // Thiết bị / cây trên một ô mái chữ nhật (tâm x, rộng w, sâu d, cao độ mặt mái ry)
  function smallRoofProps(g, kind, x, w, d, ry, projectTerrace = false) {
    const acUnit = (ax, az) => { box(g, 1.0, 0.5, 0.75, ax, ry + 0.08, az, M.metal); cylinder(g, 0.26, 0.08, ax, ry + 0.58, az, M.dark, 12); };
    if (kind === 'units' || kind === 'ac') {
      acUnit(x - w / 4, -d / 4);
      acUnit(x - w / 4, d / 5);
      if (kind === 'units') { // buồng thang ra mái
        box(g, 1.3, 1.0, 1.3, x + w / 4, ry + 0.08, -d / 4, M.cream);
        box(g, 1.5, 0.12, 1.5, x + w / 4, ry + 1.08, -d / 4, M.orange);
      }
    } else if (kind === 'solar') {
      const n = w > 6 ? 3 : 2, pw = (w - 1.6) / n, pd = Math.min(1.25, (d - 1.9) / 2 - 0.15);
      const z1 = -d / 2 + 0.45 + pd / 2, z2 = z1 + pd + 0.2;
      for (let i = 0; i < n; i++) for (const z of [z1, z2]) {
        const px = x - w / 2 + 0.8 + pw * (i + 0.5);
        box(g, pw - 0.2, 0.06, pd, px, ry + 0.2, z, M.solarFrame);
        box(g, pw - 0.32, 0.03, pd - 0.12, px, ry + 0.26, z, M.solarCell);
      }
      if (d / 2 - 1.2 > z2 + pd / 2 + 0.1) acUnit(x + w / 2 - 0.9, d / 2 - 0.8);
    } else if (kind === 'garden') {
      box(g, w - 1.6, 0.3, 0.6, x, ry + 0.08, -d / 2 + 0.65, M.stone);
      box(g, w - 1.8, 0.28, 0.42, x, ry + 0.38, -d / 2 + 0.65, M.moss);
      box(g, 1.5, 0.22, 1.0, x - w / 5, ry + 0.08, d / 6, M.glass);
      box(g, 1.62, 0.1, 1.12, x - w / 5, ry + 0.06, d / 6, M.cream);
      cylinder(g, 0.42, 0.75, x + w / 2 - 0.85, ry + 0.08, d / 4, M.white, 12);
    } else if (kind === 'lounge') { // sân thượng: bồn cây dài và dù che
      const z = -d / 2 + 0.65, width = w - 0.7;
      if (projectTerrace) {
        const rim = 0.09, recess = 0.04;
        box(g, width, 0.34 - recess, 0.7, x, ry + 0.08, z, M.stone);
        for (const side of [-1, 1]) {
          box(g, width, recess, rim, x, ry + 0.42 - recess, z + side * (0.7 - rim) / 2, M.stone);
          box(g, rim, recess, 0.7 - 2 * rim, x + side * (width - rim) / 2, ry + 0.42 - recess, z, M.stone);
        }
        box(g, width - 0.2, 0.3 + recess / 2, 0.5, x, ry + 0.42 - recess / 2, z, M.moss);
      } else {
        box(g, width, 0.34, 0.7, x, ry + 0.08, z, M.stone);
        box(g, width - 0.2, 0.3, 0.5, x, ry + 0.42, z, M.moss);
      }
      box(g, 0.9, 0.06, 0.9, x, ry + 0.75, d / 2 - 1.0, M.orange);
      cylinder(g, 0.04, 0.67, x, ry + 0.08, d / 2 - 1.0, M.metal, 8);
    } else if (kind === 'crown') { // tum mái lùi vào, mũ cam và cột ăng-ten
      const cw = w * 0.56, cd = d * 0.56;
      box(g, cw, 0.9, cd, x, ry, 0, M.cream);
      box(g, cw - 0.5, 0.42, 0.08, x, ry + 0.26, cd / 2 + 0.02, M.glass);
      box(g, cw + 0.3, 0.12, cd + 0.3, x, ry + 0.9, 0, M.orange);
      cylinder(g, 0.05, 0.7, x + cw / 4, ry + 1.02, -cd / 4, M.metal, 8);
      acUnit(x - w / 2 + 0.75, d / 2 - 0.7);
    }
  }

  const terraceMaterial = source => cloneArch(source, {cutawayReceiveShadow: false});
  const projectTerracePaving = terraceMaterial(M.walk), projectTerraceParapet = terraceMaterial(M.cream);

  // Gờ mái + lan can + mặt mái (hoặc tấm mái cam nhô ra khi deck); trả về cao độ mặt mái
  function smallRoof(g, x, w, d, top, {deck = false, surface = M.roofDark, projectTerrace = false} = {}) {
    if (deck) {
      box(g, w + 0.7, 0.3, d + 0.7, x, top, 0, M.orange);
      box(g, w + 0.1, 0.06, d + 0.1, x, top + 0.3, 0, M.terracotta);
      return top + 0.3;
    }
    box(g, w + 0.5, 0.32, d + 0.5, x, top, 0, M.cream);
    const ry = top + 0.32;
    const parapet = projectTerrace ? projectTerraceParapet : M.cream;
    for (const sgn of [-1, 1]) {
      box(g, w + 0.36, 0.46, 0.22, x, ry, sgn * (d / 2 + 0.07), parapet);
      box(g, 0.22, 0.46, d + 0.36, x + sgn * (w / 2 + 0.07), ry, 0, parapet);
    }
    const inset = projectTerrace ? 0.01 : 0;
    box(g, w - 0.1, 0.08 + inset, d - 0.1, x, ry - inset, 0, projectTerrace ? projectTerracePaving : surface);
    return ry;
  }

  function smallCampusBuilding(kind) {
    const K = smallBuildingSpec(kind);
    const {w, d, cols, tower} = K, fh = K.fh || 1.9, base = 0.3;
    const g = new T.Group();
    g.name = `small-building-${kind}`;
    box(g, w + 0.7, base, d + 0.7, 0, 0, 0, M.stone);
    const top = smallFloors(g, {x: 0, w, d, y: base, floors: K.podium, fh, cols, stripe: K.stripe, entry: K.garage ? 'garage' : 'door'});
    if (!tower) {
      const ry = smallRoof(g, 0, w, d, top, {deck: K.deck, surface: K.roof === 'garden' ? M.moss : M.roofDark});
      smallRoofProps(g, K.roof, 0, w, d, ry);
    } else {
      // Mái đế là sân thượng; tháp đứng trên gờ mái của đế
      const projectTerrace = kind.startsWith('proj_');
      const ry = smallRoof(g, 0, w, d, top, {surface: M.walk, projectTerrace});
      const tw = w * tower.span, td = d * (tower.depth || 1), tx = tower.side * (w - tw) / 2;
      if (tower.side) smallRoofProps(g, K.terrace || 'lounge', -tower.side * tw / 2, w - tw, d, ry, projectTerrace);
      const ttop = smallFloors(g, {x: tx, w: tw, d: td, y: ry, floors: tower.floors, fh: tower.fh || fh, cols: Math.max(2, Math.round(cols * tower.span))});
      const try_ = smallRoof(g, tx, tw, td, ttop, {deck: tower.deck, surface: tower.roof === 'garden' ? M.moss : M.roofDark});
      smallRoofProps(g, tower.roof, tx, tw, td, try_);
    }
    if (K.wing) {
      // Cánh nhà dựng quanh gốc riêng rồi dời vào vị trí; lấn 0.3 vào khối đế để không hở mạch nối
      const W = K.wing, part = new T.Group(), ww = W.len + 0.3;
      box(part, ww + 0.7, base, W.d + 0.7, 0, 0, 0, M.stone);
      const wtop = smallFloors(part, {x: 0, w: ww, d: W.d, y: base, floors: W.floors, fh: W.fh || fh, cols: W.cols || 2});
      const wry = smallRoof(part, 0, ww, W.d, wtop, {deck: W.deck, surface: W.roof === 'garden' ? M.moss : M.walk});
      smallRoofProps(part, W.roof, 0, ww, W.d, wry);
      const px = W.side * (w / 2 - 0.3 + ww / 2), pz = (W.at === 'front' ? 1 : -1) * (d - W.d) / 2;
      for (const o of [...part.children]) {
        o.position.x += px; o.position.z += pz;
        g.add(o);
      }
    }
    // Lối vào: bậc thềm, mái hiên cam trên hai cột, hai bồn cây (nhô ra tối đa 0.9 so với mặt tường)
    box(g, 2.3, 0.15, 0.6, 0, 0, d / 2 + 0.55, M.stone);
    if (K.garage) box(g, w - 0.5, 0.14, 0.75, 0, base + fh - 0.62, d / 2 + 0.37, M.orange);
    else {
      box(g, 2.6, 0.16, 0.9, 0, base + 1.72, d / 2 + 0.45, M.orange);
      for (const x of [-1.15, 1.15]) cylinder(g, 0.06, 1.72, x, base, d / 2 + 0.8, M.metal, 8);
      const px = Math.min(1.9, w / 2 + 0.075); // bồn cây không vượt mép bệ ở tòa hẹp
      for (const x of [-px, px]) {
        box(g, 0.55, 0.42, 0.55, x, base, d / 2 + 0.45, M.stone);
        box(g, 0.42, 0.34, 0.42, x, base + 0.42, d / 2 + 0.45, M.moss);
      }
    }
    if (K.sign) sign(g, K.sign, 2.4, 0.4, 0, base + 1.94, d / 2 + 0.1);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, d / 2 + 1.0);
    g.add(socket);
    return g;
  }

  return {
    HQ,
    department,
    smallCampusBuilding,
    smallBuildingPlot,
    bankBuilding,
    telegramTower,
    hermesLab,
    vaultBuilding,
    officeBuilding,
    scheduleKiosk,
    oracleCloudBuilding,
    databaseBuilding,
    googleCloudBuilding,
    fit,
    M,
    box,
    sign,
    cylinder,
    beam,
    windows,
    apronPad,
    stylizedShell,
    recessedWindows,
    roofKitbash
  };
}
