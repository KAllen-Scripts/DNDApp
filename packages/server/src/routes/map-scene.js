/** What the 3D view asks for besides the map itself (docs/spec/map-3d.md): the scene list and the floor-only picture. */
import crypto from 'node:crypto';
import { z } from 'zod';
import { BadRequestError, NotFoundError } from '../store.js';
import { shownTo } from '@dndapp/shared/map.js';
import { renderDesign } from '../maps/design.js';
import { floorDesign, floorKey, mapScene } from '../maps/scene.js';

/** The floor picture's long side: phones get the small one. */
export const FLOOR_SIZES = [2048, 4096];
const KEEP = 12; // answers of each kind kept in memory

/** `make()` once per key, the last KEEP kept. A failed one is tried again next time. */
function remember(cache, key, make) {
  let found = cache.get(key);
  if (found === undefined) {
    found = make();
    found?.catch?.(() => cache.delete(key));
  }
  cache.delete(key);
  cache.set(key, found);
  if (cache.size > KEEP) cache.delete(cache.keys().next().value);
  return found;
}

export function registerMapScene(app, r) {
  const { auth, mapAssets, viewableMap } = r;
  const scenes = new Map();
  const floors = new Map();

  /** The scene list for this viewer. ?as=<player id> (DM): as that player gets it, for View as. */
  app.get('/campaigns/:cid/maps/:mid/scene', async (request, reply) => {
    const { cid, map, role } = viewableMap(request);
    const { as } = z.object({ as: z.coerce.number().int().optional() }).parse(request.query ?? {});
    if (as != null && role === 'dm') {
      if (auth.membership(cid, as)?.role !== 'player') throw new BadRequestError("That isn't a player in this campaign.");
      if (!shownTo(map, as)) throw new NotFoundError('No such map');
    }
    const dm = role === 'dm' && as == null;
    const { body, etag } = remember(scenes, `${map.id}:${map.version}:${dm}`, () => {
      const text = JSON.stringify(mapScene(map, { dm }));
      return { body: text, etag: `"${crypto.createHash('sha1').update(text).digest('base64url')}"` };
    });
    reply.header('Cache-Control', 'private, no-cache').header('Vary', 'Authorization').header('ETag', etag);
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type('application/json; charset=utf-8').send(body);
  });

  /** The ground of a map made in the creator, without its walls and the things standing on it: ?size=2048 | 4096 (its long side, at most). */
  app.get('/campaigns/:cid/maps/:mid/floor', async (request, reply) => {
    const { cid, map } = viewableMap(request);
    if (!map.design || map.variant) throw new NotFoundError('This map has no floor picture of its own.');
    const { size } = z.object({ size: z.coerce.number().refine((n) => FLOOR_SIZES.includes(n)).default(FLOOR_SIZES[0]) }).parse(request.query ?? {});
    const { cols, rows } = map.design;
    const cell = Math.min(Math.round(map.image.width / cols), Math.floor(size / Math.max(cols, rows)));
    const { buf, type } = await remember(floors, `${cid}:${floorKey(map.design)}:${cell}`, () => renderDesign(floorDesign(map.design), { assetFile: (id) => mapAssets.file(cid, id), cell, look: false }));
    // The page asks with the floor's key in the address, so an address always means the same picture.
    return reply.type(type).header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=31536000, immutable').send(buf);
  });
}
