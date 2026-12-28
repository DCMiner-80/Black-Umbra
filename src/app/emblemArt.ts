/**
 * Custom vector crests for the 12 operator emblems.
 *
 * The emblem keys come from shared/weapons.ts (EMBLEMS). They stay unchanged so
 * saved profiles and the server protocol keep working, while the UI renders
 * these layered vector crests instead of plain Unicode glyphs.
 *
 * No React import: the vanilla in-game HUD imports this helper too.
 * All colours inherit `currentColor` from CSS, with dark steel and light foil
 * neutrals layered in for depth. No gradient/filter ids are used, so many
 * emblems can render on the same page without id collisions.
 */

export const EMBLEM_NAMES: Record<string, string> = {
  '▲': 'VANGUARD',
  '◆': 'CORE',
  '✦': 'NOVA',
  '⬢': 'BASTION',
  '⚡': 'THUNDER',
  '☄': 'COMET',
  '♛': 'SOVEREIGN',
  '✹': 'SOLAR',
  '❖': 'ORBIT',
  '◈': 'CROSSHAIR',
  '⌁': 'ARC',
  '⟁': 'DELTA',
};

export const EMBLEM_ART: Record<string, string> = {
  // VANGUARD — swept-wing spearhead shield with a central blade.
  '▲': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M32 4 58 21l-8.5 5L32 12.5 14.5 26 6 21 32 4Z" fill="currentColor" fill-opacity=".28" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
    <path d="M9 45l8-4 4 8-8 5-4-9ZM55 45l-8-4-4 8 8 5 4-9Z" fill="currentColor" fill-opacity=".38" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M32 12 49 28v12.5L32 61 15 40.5V28L32 12Z" fill="#0a131c" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M32 12 49 28v12.5L32 61 15 40.5V28L32 12Z" fill="currentColor" fill-opacity=".16"/>
    <path d="M32 19 41.5 30v9.5L32 52l-9.5-12.5V30L32 19Z" fill="currentColor" fill-opacity=".88"/>
    <path d="M32 19v33" stroke="#06121b" stroke-width="1.8" stroke-opacity=".6"/>
    <path d="M32 25.5l6 7.5V38l-6 7-6-7v-5l6-7.5Z" fill="#f2fdff" fill-opacity=".62"/>
    <circle cx="32" cy="34" r="3.4" fill="#07131c" stroke="#f6feff" stroke-width="1.4"/>
    <path d="M15 34.5h5M44 34.5h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>`,

  // CORE — faceted crystal inside a double diamond frame.
  '◆': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M32 3 59 16v26L32 61 5 42V16L32 3Z" fill="#0a131c" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M32 8l21 11.5V39L32 54 11 39V19.5L32 8Z" fill="currentColor" fill-opacity=".14" stroke="currentColor" stroke-opacity=".5" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M32 13 48.5 32 32 51 15.5 32 32 13Z" fill="currentColor" fill-opacity=".9" stroke="#06121b" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M32 13v38M15.5 32h33" stroke="#06121b" stroke-width="1.8" stroke-opacity=".5"/>
    <path d="M32 20.5 41.5 32 32 43.5 22.5 32 32 20.5Z" fill="#08131c" stroke="#f4fdff" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M32 25l5.5 7-5.5 7-5.5-7 5.5-7Z" fill="currentColor"/>
    <path d="M32 25v14" stroke="#06121b" stroke-width="1.2" stroke-opacity=".55"/>
    <circle cx="11" cy="16" r="2.2" fill="currentColor"/><circle cx="53" cy="16" r="2.2" fill="currentColor"/>
    <circle cx="11" cy="42" r="2.2" fill="currentColor"/><circle cx="53" cy="42" r="2.2" fill="currentColor"/>
  </svg>`,

  // NOVA — eight-point starburst with a burning core.
  '✦': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <circle cx="32" cy="32" r="23" stroke="currentColor" stroke-opacity=".3" stroke-width="1.5" stroke-dasharray="3 4.5"/>
    <path d="M32 4 36.2 21.8 51.8 12.2 42.2 27.8 60 32 42.2 36.2 51.8 51.8 36.2 42.2 32 60 27.8 42.2 12.2 51.8 21.8 36.2 4 32 21.8 27.8 12.2 12.2 27.8 21.8 32 4Z" fill="currentColor" fill-opacity=".26" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
    <path d="M39.3 14.5 37.7 26.3 49.6 24.7 40 32 49.6 39.3 37.7 37.7 39.3 49.5 32 40 24.7 49.5 26.3 37.7 14.4 39.3 24 32 14.4 24.7 26.3 26.3 24.7 14.5 32 24 39.3 14.5Z" fill="currentColor" fill-opacity=".82"/>
    <circle cx="32" cy="32.5" r="10.5" fill="#08131c" stroke="#f5fdff" stroke-width="1.7"/>
    <path d="M32 25l2.7 5.2 5.8.9-4.2 4.1.9 5.8-5.2-2.7-5.2 2.7.9-5.8-4.2-4.1 5.8-.9L32 25Z" fill="#f5fdff"/>
    <circle cx="32" cy="32.5" r="2.4" fill="currentColor"/>
    <circle cx="32" cy="4.5" r="1.8" fill="currentColor"/><circle cx="32" cy="59.5" r="1.8" fill="currentColor"/>
    <circle cx="4.5" cy="32" r="1.8" fill="currentColor"/><circle cx="59.5" cy="32" r="1.8" fill="currentColor"/>
  </svg>`,

  // BASTION — hex fortress wall around a tower shield.
  '⬢': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M32 3 56 16.5v23L32 61 8 39.5v-23L32 3Z" fill="#0a131c" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M32 9l18.5 10.5V36L32 53 13.5 36V19.5L32 9Z" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-opacity=".6" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M19 25h5v-4h5v4h6v-4h5v4h5v8H19v-8Z" fill="currentColor" fill-opacity=".9"/>
    <path d="M32 23.5c6 2.2 11 2.5 14.5 2.5v12.5c0 7-5.8 12.4-14.5 15.5-8.7-3.1-14.5-8.5-14.5-15.5V26c3.5 0 8.5-.3 14.5-2.5Z" fill="#07121b" stroke="#f5fdff" stroke-width="1.7" stroke-linejoin="round"/>
    <path d="M32 24v7M24.5 31h15" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M32 32.5l6 6.5-6 10.5-6-10.5 6-6.5Z" fill="currentColor" stroke="#f5fdff" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="M32 37l2.4 4-2.4 4.5-2.4-4.5L32 37Z" fill="#07131c"/>
    <path d="M13.5 42l4.5 3M50.5 42 46 45" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <circle cx="32" cy="8" r="2" fill="#f5fdff"/>
  </svg>`,

  // THUNDER — jagged lightning bolt inside a segmented storm ring.
  '⚡': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <circle cx="32" cy="32" r="25" stroke="currentColor" stroke-opacity=".32" stroke-width="2" stroke-dasharray="14 7"/>
    <path d="M36 4 16 34h11L20 60l27-34H34L44 4h-8Z" fill="currentColor" fill-opacity=".92" stroke="#f4fdff" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M36 4 27 21h9l-4 13h9L28 48l3-13h-8l9-17 4-14Z" fill="#07131c" fill-opacity=".42"/>
    <path d="M36 4 16 34h6l13-23-1-7Z" fill="#f4fdff" fill-opacity=".35"/>
    <path d="M10 14l5.5 5.5M54 14l-5.5 5.5M7 40l6.5-2M57 40l-6.5-2" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>
    <circle cx="13" cy="25" r="1.9" fill="currentColor"/><circle cx="51" cy="25" r="1.9" fill="currentColor"/>
    <circle cx="15" cy="52" r="1.7" fill="currentColor"/><circle cx="50" cy="52" r="1.7" fill="currentColor"/>
  </svg>`,

  // COMET — blazing head with a forked tail and speed streaks.
  '☄': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M4 60c2-15 8-27 19-36 6-5 12-8 17-10-3 7-6 12-11 17-8 7-17 15-25 29Z" fill="currentColor" fill-opacity=".42"/>
    <path d="M7 58c5-12 12-21 22-28" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-opacity=".85"/>
    <path d="M17 60c4-10 10-18 19-25" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-opacity=".55"/>
    <path d="M27 61c3-7 7-12 12-17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-opacity=".38"/>
    <circle cx="42" cy="22" r="16.5" fill="#09141d" stroke="currentColor" stroke-width="2.6"/>
    <circle cx="42" cy="22" r="12" fill="currentColor" fill-opacity=".24" stroke="currentColor" stroke-width="1.4"/>
    <circle cx="45.5" cy="18.5" r="8.2" fill="currentColor"/>
    <circle cx="47.5" cy="16" r="3.8" fill="#f4fdff" fill-opacity=".88"/>
    <path d="M30.5 30c4.5 3 10 3.5 15 .5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M29 41l4 4M50 39l4-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <circle cx="57" cy="8" r="2" fill="currentColor"/><circle cx="22" cy="38" r="1.6" fill="currentColor"/>
    <circle cx="12" cy="12" r="1.4" fill="currentColor"/>
  </svg>`,

  // SOVEREIGN — five-point crown with jewels and a banded base.
  '♛': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M7 48 4 17l15 11L32 6l13 22 15-11-3 31H7Z" fill="#0a131c" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M10 43 8 24l11.5 8.5L32 13l12.5 19.5L56 24l-2 19H10Z" fill="currentColor" fill-opacity=".86"/>
    <path d="M32 13v30M8 24l8 8M56 24l-8 8" stroke="#07131c" stroke-width="1.6" stroke-opacity=".45"/>
    <path d="M8 45h48v10H8z" fill="#07131c" stroke="currentColor" stroke-width="2"/>
    <path d="M14 45v10M24 45v10M32 45v10M40 45v10M50 45v10" stroke="currentColor" stroke-width="1.4" stroke-opacity=".7"/>
    <circle cx="32" cy="16" r="3.2" fill="#f5fdff" stroke="#07131c" stroke-width="1.2"/>
    <circle cx="13.5" cy="27.5" r="2.5" fill="#f5fdff" stroke="#07131c" stroke-width="1"/>
    <circle cx="50.5" cy="27.5" r="2.5" fill="#f5fdff" stroke="#07131c" stroke-width="1"/>
    <path d="M32 32l5.5 6-5.5 9-5.5-9 5.5-6Z" fill="#07131c" stroke="#f5fdff" stroke-width="1.4" stroke-linejoin="round"/>
    <circle cx="32" cy="41" r="2.1" fill="currentColor"/>
    <path d="M10 55h44" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`,

  // SOLAR — twelve-ray sunburst around a burning disc.
  '✹': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <g stroke="currentColor" stroke-width="2.7" stroke-linecap="round">
      <path d="M32 3v9M32 52v9M3 32h9M52 32h9M11.5 11.5l6.4 6.4M46.1 46.1l6.4 6.4M52.5 11.5l-6.4 6.4M17.9 46.1l-6.4 6.4"/>
    </g>
    <g stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-opacity=".68">
      <path d="M20 5.5l4 8.5M44 58.5l-4-8.5M5.5 20l8.5 4M58.5 44l-8.5-4M58.5 20l-8.5 4M5.5 44l8.5-4"/>
    </g>
    <circle cx="32" cy="32" r="18" fill="#09141d" stroke="currentColor" stroke-width="2.4"/>
    <circle cx="32" cy="32" r="13" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.4"/>
    <path d="M32 18l4.2 9.8L46 32l-9.8 4.2L32 46l-4.2-9.8L18 32l9.8-4.2L32 18Z" fill="currentColor" fill-opacity=".92"/>
    <circle cx="32" cy="32" r="6" fill="#08131c" stroke="#f5fdff" stroke-width="1.7"/>
    <circle cx="32" cy="32" r="2.4" fill="currentColor"/>
    <circle cx="32" cy="32" r="11.2" stroke="currentColor" stroke-opacity=".45" stroke-width="1" stroke-dasharray="2 3"/>
  </svg>`,

  // ORBIT — crossed orbital rings around a core with four cardinal petals.
  '❖': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <ellipse cx="32" cy="32" rx="27" ry="12" transform="rotate(38 32 32)" stroke="currentColor" stroke-opacity=".5" stroke-width="2.2"/>
    <ellipse cx="32" cy="32" rx="27" ry="12" transform="rotate(-38 32 32)" stroke="currentColor" stroke-opacity=".82" stroke-width="2.2"/>
    <path d="M32 6c7 6 8 14 0 20-8-6-7-14 0-20ZM58 32c-6 7-14 8-20 0 6-8 14-7 20 0ZM32 58c-7-6-8-14 0-20 8 6 7 14 0 20ZM6 32c6-7 14-8 20 0-6 8-14 7-20 0Z" fill="currentColor" fill-opacity=".4" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="13.5" fill="#09141d" stroke="currentColor" stroke-width="2.4"/>
    <circle cx="32" cy="32" r="8.5" fill="currentColor" fill-opacity=".86"/>
    <circle cx="32" cy="32" r="4" fill="#f4fdff" fill-opacity=".82"/>
    <circle cx="52" cy="15" r="2.7" fill="#f4fdff" stroke="currentColor" stroke-width="1.4"/>
    <circle cx="11" cy="49" r="2.3" fill="currentColor"/>
  </svg>`,

  // CROSSHAIR — angular target reticle in a diamond housing.
  '◈': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M32 3 56 18v20L32 61 8 38V18L32 3Z" fill="#09141d" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M32 7.5 52 20v16.5L32 56 12 36.5V20L32 7.5Z" stroke="currentColor" stroke-opacity=".4" stroke-width="1.2" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="17.5" stroke="currentColor" stroke-width="2.2"/>
    <circle cx="32" cy="32" r="11.5" stroke="currentColor" stroke-opacity=".6" stroke-width="1.4" stroke-dasharray="5 4"/>
    <path d="M32 6v11M32 47v11M6 32h11M47 32h11" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    <path d="M32 18l10 14-10 14-10-14 10-14Z" fill="currentColor" fill-opacity=".32" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="5.2" fill="currentColor"/>
    <circle cx="32" cy="32" r="2" fill="#f4fdff"/>
    <path d="M12 14l-3-3M52 14l3-3M12 50l-3 3M52 50l3 3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
  </svg>`,

  // ARC — three-layer energy crescent with a lightning fork and core node.
  '⌁': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M7 48A31 31 0 0 1 48 7" stroke="currentColor" stroke-width="4.6" stroke-linecap="round"/>
    <path d="M15 51A24 24 0 0 1 51 15" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-opacity=".78"/>
    <path d="M23 53A16.5 16.5 0 0 1 53 23" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-opacity=".55"/>
    <path d="M44 11l8-9-2 11 9-2-10 10-3-8-9 2 7-4Z" fill="currentColor" stroke="#07131c" stroke-width=".8" stroke-linejoin="round"/>
    <path d="M40 54a22 22 0 0 0 15-15" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-opacity=".72"/>
    <path d="M48 57a14 14 0 0 0 10-10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-opacity=".44"/>
    <circle cx="29" cy="35" r="10.5" fill="#09141d" stroke="currentColor" stroke-width="2.4"/>
    <circle cx="29" cy="35" r="5.4" fill="currentColor"/>
    <circle cx="30.6" cy="33.2" r="2.1" fill="#f4fdff"/>
  </svg>`,

  // DELTA — stealth delta wing with nested chevrons and a centre spine.
  '⟁': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" class="emblem-art" aria-hidden="true" focusable="false">
    <path d="M32 4 60 54l-13 6-15-9-15 9-13-6L32 4Z" fill="#09141d" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M32 12 51 47l-8 4-11-7-11 7-8-4 19-35Z" fill="currentColor" fill-opacity=".22" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M32 18 43 39l-11-4-11 4 11-21Z" fill="currentColor" fill-opacity=".9"/>
    <path d="M32 22v33" stroke="#07131c" stroke-width="1.8" stroke-opacity=".55"/>
    <path d="M27 48l5-4 5 4-5 8-5-8Z" fill="#f4fdff" fill-opacity=".8"/>
    <path d="M8 24l6 8M56 24l-6 8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M22 41l10-5 10 5" stroke="#f4fdff" stroke-opacity=".55" stroke-width="1.2" stroke-linecap="round"/>
    <circle cx="32" cy="12" r="2.3" fill="#f4fdff" stroke="#07131c" stroke-width="1"/>
  </svg>`,
};

const FALLBACK_EMBLEM = '▲';

/** Returns inline SVG markup for an emblem key, with the requested class on the root svg. */
export function emblemSvg(emblem: string, className = 'emblem-art'): string {
  const svg = EMBLEM_ART[emblem] ?? EMBLEM_ART[FALLBACK_EMBLEM];
  const safeClass = className.replace(/["'<>]/g, '').trim() || 'emblem-art';
  return svg.replace('class="emblem-art"', `class="${safeClass}"`);
}
