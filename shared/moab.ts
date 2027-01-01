/**
 * M.O.A.B. (Mother Of All Bombs): unlimited Skybike secondary weapon.
 * Right mouse button releases a heavy bomb that detonates on impact and
 * devastates a huge radius (roughly half the arena) with a mushroom cloud.
 */
export const MOAB_FIRE_INTERVAL = 2500; // ms cooldown between releases
export const MOAB_FALL_SPEED = 36; // initial downward m/s
export const MOAB_BLAST_RADIUS_RATIO = 0.8; // times map.halfSize (circle covers about half the map area)
export const MOAB_BLAST_RADIUS_MIN = 55;
export const MOAB_DAMAGE = 1000;
export const MOAB_FUSE_MS = 12000;
