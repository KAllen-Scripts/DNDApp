/** What E (or a click) does in the 3D view: open or close the door you face, take loot, go through a way out. The server checks each, as on the 2D map. */
import { knownDoors } from '/shared/map-3d.js';
import { distanceToWall, doorReach, nearLink, squarePx } from '/shared/map.js';
import { state } from '../state.js';
import { useLink } from '../map.js';
import { takeDialog } from '../loot.js';
import { toggleDoor } from '../walls.js';

const FACING = 0.75; // radians to either side
const DM_REACH = 8; // squares: the DM flies, and can open any door

/**
 * The thing you'd use now: { key, label, run }, or null. `at`: where you are (map pixels), `yaw` the way you
 * face. `token`: yours, where the server has it; null for the DM.
 */
export function usable(map, { at, yaw, token }) {
  const off = (x, y) => {
    const a = Math.atan2(x - at.x, at.y - y) - yaw;
    return Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
  };
  const found = [];
  const reach = token ? doorReach(map) : squarePx(map) * DM_REACH;
  for (const d of knownDoors(map)) {
    if (distanceToWall(at, d) > reach) continue;
    const turn = Math.min(...[0.2, 0.5, 0.8].map((p) => off(d.x1 + (d.x2 - d.x1) * p, d.y1 + (d.y2 - d.y1) * p)));
    if (turn < FACING) found.push({ turn, key: `door ${d.id}`, label: d.locked && !state.canEdit ? 'Try the door (locked)' : d.open ? 'Close the door' : 'Open the door', run: () => toggleDoor(d) });
  }
  if (token) {
    for (const l of map.links ?? []) {
      if (!nearLink(map, l, at.x, at.y)) continue;
      const on = Math.hypot(l.x - at.x, l.y - at.y) < squarePx(map) / 2;
      if (on || off(l.x, l.y) < FACING) found.push({ turn: on ? 0.3 : off(l.x, l.y), key: `link ${l.id}`, label: `Go to ${l.to_name ?? (l.label || 'the next map')}`, run: () => useLink(l) });
    }
    for (const t of map.tokens) {
      if (!t.loot || t.id === token.id) continue;
      if (Math.hypot(t.x - at.x, t.y - at.y) < squarePx(map) * (1 + t.size / 2) && off(t.x, t.y) < FACING) found.push({ turn: off(t.x, t.y), key: `loot ${t.id}`, label: `Take from ${t.name}`, run: () => takeDialog(t) });
    }
  }
  return found.sort((a, b) => a.turn - b.turn)[0] ?? null;
}
