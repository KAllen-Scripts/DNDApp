/**
 * Module hooks that let Node import the web page's files the way the browser
 * does (see page.js):
 *
 * - "./vendor/..." and "./shared/..." go to the packages the server serves at
 *   those addresses (same table as serveWebPage in server/src/app.js).
 * - The 3D dice library is swapped for a fake (fake-dice-box.js): no WebGL here.
 * - Every page load gets its own copy of the page's modules (?page=N is passed
 *   down to every file the page imports), so module state starts fresh.
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const PUBLIC = new URL('../public/', import.meta.url).href;
const SERVER = new URL('../../server/src/app.js', import.meta.url).href;
const FAKE_DICE_BOX = new URL('./fake-dice-box.js', import.meta.url).href;
// The Deluxe dice's Three.js and physics: the files the server serves at those addresses.
const fromServer = createRequire(SERVER).resolve;
const VENDOR_FILES = {
  'vendor/three/three.module.js': () => path.join(path.dirname(fromServer('three')), 'three.module.js'),
  'vendor/cannon-es.js': () => path.join(path.dirname(fromServer('cannon-es')), 'cannon-es.js'),
};

const MODULES = {
  'shared/sheet.js': '@dndapp/shared/sheet.js',
  'shared/conditions.js': '@dndapp/shared/conditions.js',
  'shared/downtime.js': '@dndapp/shared/downtime.js',
  'shared/starting-gear.js': '@dndapp/shared/starting-gear.js',
  'shared/dice.js': '@dndapp/shared/dice.js',
  'shared/rolls.js': '@dndapp/shared/rolls.js',
  'shared/attack-extras.js': '@dndapp/shared/attack-extras.js',
  'shared/spell-slots.js': '@dndapp/shared/spell-slots.js',
  'shared/spell-counts.js': '@dndapp/shared/spell-counts.js',
  'shared/encounter.js': '@dndapp/shared/encounter.js',
  'shared/tools.js': '@dndapp/shared/tools.js',
  'shared/durations.js': '@dndapp/shared/durations.js',
  'shared/class-traits.js': '@dndapp/shared/class-traits.js',
  'shared/subclass-traits.js': '@dndapp/shared/subclass-traits.js',
  'shared/feats.js': '@dndapp/shared/feats.js',
  'shared/gear.js': '@dndapp/shared/gear.js',
  'shared/item-actions.js': '@dndapp/shared/item-actions.js',
  'shared/companions.js': '@dndapp/shared/companions.js',
  'shared/item-names.js': '@dndapp/shared/item-names.js',
  'shared/settings.js': '@dndapp/shared/settings.js',
  'shared/wiki.js': '@dndapp/shared/wiki.js',
  'shared/map.js': '@dndapp/shared/map.js',
  'shared/map-design.js': '@dndapp/shared/map-design.js',
  'shared/map-3d.js': '@dndapp/shared/map-3d.js',
  'shared/map-walk.js': '@dndapp/shared/map-walk.js',
  'shared/map-sky.js': '@dndapp/shared/map-sky.js',
  'shared/map-paint.js': '@dndapp/shared/map-paint.js',
  'shared/map-art.js': '@dndapp/shared/map-art.js',
  'shared/map-art-assets.js': '@dndapp/shared/map-art-assets.js',
  'shared/map-art-outdoors.js': '@dndapp/shared/map-art-outdoors.js',
  'shared/map-art-dungeon.js': '@dndapp/shared/map-art-dungeon.js',
  'shared/map-art-furniture.js': '@dndapp/shared/map-art-furniture.js',
  'shared/map-art-ships.js': '@dndapp/shared/map-art-ships.js',
  'shared/map-art-pieces.js': '@dndapp/shared/map-art-pieces.js',
  'shared/map-art-temple.js': '@dndapp/shared/map-art-temple.js',
  'shared/map-art-farm.js': '@dndapp/shared/map-art-farm.js',
  'shared/map-art-library.js': '@dndapp/shared/map-art-library.js',
  'shared/map-art-files.js': '@dndapp/shared/map-art-files.js',
  'shared/coins.js': '@dndapp/shared/coins.js',
  'shared/prices.js': '@dndapp/shared/prices.js',
  'shared/point-buy.js': '@dndapp/shared/point-buy.js',
  'shared/backgrounds.js': '@dndapp/shared/backgrounds.js',
  'shared/creation-help.js': '@dndapp/shared/creation-help.js',
  'shared/class-features.js': '@dndapp/shared/class-features.js',
  'shared/subclass-features.js': '@dndapp/shared/subclass-features.js',
  'shared/subclass-features-books.js': '@dndapp/shared/subclass-features-books.js',
  'shared/race-features.js': '@dndapp/shared/race-features.js',
  'shared/wild-shape.js': '@dndapp/shared/wild-shape.js',
  'shared/level-up.js': '@dndapp/shared/level-up.js',
  'shared/citations.js': '@dndapp/shared/citations.js',
  'shared/calendar.js': '@dndapp/shared/calendar.js',
  'shared/wiki-time.js': '@dndapp/shared/wiki-time.js',
  'shared/wiki-templates.js': '@dndapp/shared/wiki-templates.js',
  'shared/bestiary.js': '@dndapp/shared/bestiary.js',
  'shared/modules.js': '@dndapp/shared/modules.js',
  'shared/roll-calls.js': '@dndapp/shared/roll-calls.js',
  'shared/attacks.js': '@dndapp/shared/attacks.js',
  'shared/monster-actions.js': '@dndapp/shared/monster-actions.js',
  'shared/dying.js': '@dndapp/shared/dying.js',
  'shared/turn-effects.js': '@dndapp/shared/turn-effects.js',
  'vendor/marked.js': 'marked',
  'vendor/purify.js': 'dompurify',
};

export async function resolve(specifier, context, next) {
  const parent = context.parentURL;
  if (!parent?.startsWith(PUBLIC)) return next(specifier, context);
  const tag = new URL(parent).search; // "?page=N"
  // "/vendor/..." is from the web page's root (the public folder), not the disk's.
  const file = specifier.startsWith('/') ? new URL(specifier.slice(1), PUBLIC) : new URL(specifier, parent);
  const rel = file.href.startsWith(PUBLIC) ? file.href.slice(PUBLIC.length).split('?')[0] : null;
  if (rel === 'vendor/dice/dice-box.js') return { url: FAKE_DICE_BOX, shortCircuit: true };
  if (rel in VENDOR_FILES) return { url: pathToFileURL(VENDOR_FILES[rel]()).href, shortCircuit: true };
  if (rel in MODULES) {
    // Fresh per page too: DOMPurify binds to the window that's there when it loads.
    const resolved = await next(MODULES[rel], { ...context, parentURL: SERVER });
    return { ...resolved, url: resolved.url.split('?')[0] + tag };
  }
  const resolved = await next(specifier.startsWith('/') ? PUBLIC + specifier.slice(1) : specifier, context);
  if (resolved.url.startsWith(PUBLIC) && tag) resolved.url = resolved.url.split('?')[0] + tag;
  return resolved;
}
