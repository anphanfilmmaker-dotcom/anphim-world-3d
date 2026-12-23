/**
 * node-test-setup.mjs
 * Shared Node.js test/CLI preload hook:
 *  1. Mirrors vite.config.js module aliases (`three` & `three/webgpu` -> vendor/three.webgpu.js,
 *     `three/tsl` -> vendor/three.tsl.js, `@dgreenheck/ez-tree` -> vendor/ez-tree.es.js).
 *  2. Installs a minimal headless DOM/Canvas stub ONLY when `globalThis.document` is absent,
 *     allowing browser-oriented modules (e.g. ez-tree TextureLoader / CanvasTexture) to import cleanly in Node.
 */
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

const threeWebgpu = pathToFileURL('./vendor/three.webgpu.js').href;
const threeTsl = pathToFileURL('./vendor/three.tsl.js').href;
const ezTree = pathToFileURL('./vendor/ez-tree.es.js').href;

register(
  'data:text/javascript,' +
    encodeURIComponent(`
      export function resolve(specifier, context, nextResolve) {
        if (specifier === 'three' || specifier === 'three/webgpu') {
          return { url: ${JSON.stringify(threeWebgpu)}, shortCircuit: true };
        }
        if (specifier === 'three/tsl') {
          return { url: ${JSON.stringify(threeTsl)}, shortCircuit: true };
        }
        if (specifier === '@dgreenheck/ez-tree') {
          return { url: ${JSON.stringify(ezTree)}, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      }
    `)
);

if (typeof globalThis.document === 'undefined') {
  const noop = () => {};
  const makeCtx2D = () => ({
    fillStyle: '',
    strokeStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    ellipse: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    roundRect: noop,
    rect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillText: noop,
    strokeText: noop,
    drawImage: noop,
    setLineDash: noop,
    measureText: (t = '') => ({ width: String(t).length * 8 }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createImageData: (w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x = 0, y = 0, w = 1, h = 1) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop
  });

  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      width: 1,
      height: 1,
      style: {},
      dataset: {},
      className: '',
      classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
      addEventListener: noop,
      removeEventListener: noop,
      appendChild: (c) => c,
      remove: noop,
      setAttribute: noop,
      getAttribute: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      getContext: () => makeCtx2D()
    };
    return el;
  };

  globalThis.document = {
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    head: makeEl('head'),
    body: makeEl('body'),
    documentElement: makeEl('html'),
    hidden: false,
    addEventListener: noop,
    removeEventListener: noop
  };
}

if (typeof globalThis.window === 'undefined') {
  const noop = () => {};
  globalThis.window = globalThis;
  if (typeof globalThis.innerWidth === 'undefined') globalThis.innerWidth = 1280;
  if (typeof globalThis.innerHeight === 'undefined') globalThis.innerHeight = 720;
  if (typeof globalThis.devicePixelRatio === 'undefined') globalThis.devicePixelRatio = 1;
  if (typeof globalThis.addEventListener === 'undefined') globalThis.addEventListener = noop;
  if (typeof globalThis.removeEventListener === 'undefined') globalThis.removeEventListener = noop;
  if (typeof globalThis.requestAnimationFrame === 'undefined') globalThis.requestAnimationFrame = () => 0;
  if (typeof globalThis.cancelAnimationFrame === 'undefined') globalThis.cancelAnimationFrame = noop;
  if (typeof globalThis.location === 'undefined') globalThis.location = { search: '', href: 'http://localhost/', pathname: '/' };
}
