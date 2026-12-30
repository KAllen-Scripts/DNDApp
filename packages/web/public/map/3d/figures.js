/**
 * What a creature looks like on the 3D map. Every kind of look is a "figure" with the same few parts,
 * so 3D character models can be added without touching the rest (docs/spec/map-3d.md "Figures"):
 *
 *   figure = {
 *     object,                                     // a three.js object: feet at 0,0,0, in feet, up is y
 *     update(token, { wide, tall, light, through }),  // its size (feet), how lit (0 to 1), whether it shows faintly behind things
 *     face?(camera),                              // before each picture
 *     dispose(),
 *   }
 *
 * The picture card is the one every creature has. MODELS lists the makers of anything better, best first:
 *
 *   maker = { key(token): what it would load, or null when it has nothing for this creature, load(token, key): Promise<figure> }
 *
 * tokens.js shows the card until a maker's figure has loaded, and keeps it if that fails. It also places
 * figures and hides them in the fog: a figure never decides whether it's seen.
 */
import * as THREE from '/vendor/three/three.module.js';

/** Makers of 3D models, best first. None yet. */
export const MODELS = [];

const WIDE = 256;

/** The card's picture: the token's own (or its initials) in a frame of its colour, with its name under it. */
function drawCard(canvas, token, picture, high) {
  canvas.width = WIDE;
  canvas.height = high;
  const g = canvas.getContext('2d');
  if (!g) return;
  const edge = 10;
  const foot = 44;
  g.fillStyle = token.color;
  g.beginPath();
  g.roundRect?.(0, 0, WIDE, high, 28);
  g.fill();
  g.save();
  g.beginPath();
  g.roundRect?.(edge, edge, WIDE - 2 * edge, high - foot - edge, 20);
  g.clip();
  g.fillStyle = '#1c1a17';
  g.fillRect(0, 0, WIDE, high);
  const [w, h] = [WIDE - 2 * edge, high - foot - edge];
  if (picture?.naturalWidth) {
    const k = Math.max(w / picture.naturalWidth, h / picture.naturalHeight);
    const [pw, ph] = [picture.naturalWidth * k, picture.naturalHeight * k];
    g.drawImage(picture, edge + (w - pw) / 2, edge + (h - ph) / 2, pw, ph);
  } else {
    g.fillStyle = '#ffffff';
    g.font = '700 96px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(token.name.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('') || '?', WIDE / 2, edge + h / 2);
  }
  g.restore();
  g.fillStyle = '#ffffff';
  g.font = '600 28px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(token.name, WIDE / 2, high - foot / 2, WIDE - 2 * edge);
}

const flat = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);

/** The standing picture card, which turns to face you. `pictureOf(token)`: the address of its picture, or null while it's loading or when it has none. */
export function createCard({ pictureOf, onChange }) {
  const canvas = document.createElement('canvas');
  const mesh = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), side: THREE.DoubleSide, alphaTest: 0.5 }));
  // Only the parts something is in front of.
  const faint = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ map: mesh.material.map, side: THREE.DoubleSide, transparent: true, opacity: 0.4, depthFunc: THREE.GreaterDepth, depthWrite: false }));
  mesh.add(faint);
  let look = '';
  let url = null;
  let picture = null;
  let gone = false;
  return {
    object: mesh,
    update(token, { wide, tall, light, through }) {
      const now = pictureOf(token);
      if (now && now !== url) {
        const img = new Image();
        img.onload = () => {
          if (gone || url !== now) return;
          picture = img;
          onChange();
        };
        url = now;
        img.src = now;
      }
      const high = Math.round(Math.min(3, Math.max(0.8, tall / wide)) * WIDE);
      const next = [token.name, token.color, high, picture?.src ?? ''].join('|');
      const m = mesh.material;
      if (next !== look) {
        look = next;
        drawCard(canvas, token, picture, high);
        // A new texture: a card can change its shape, and a texture can't.
        m.map.dispose();
        m.map = new THREE.CanvasTexture(canvas);
        faint.material.map = m.map;
      }
      mesh.scale.set(wide, tall, 1);
      m.transparent = !!token.hidden; // the DM's hidden tokens are see-through
      m.alphaTest = token.hidden ? 0.2 : 0.5;
      m.opacity = token.hidden ? 0.5 : 1;
      m.color.setScalar(light);
      faint.visible = through;
    },
    face(camera) {
      mesh.rotation.y = Math.atan2(camera.position.x - mesh.position.x, camera.position.z - mesh.position.z);
    },
    dispose() {
      gone = true;
      mesh.material.map.dispose();
      mesh.material.dispose();
      faint.material.dispose();
    },
  };
}
