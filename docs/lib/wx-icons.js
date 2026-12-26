/**
 * The weather tile's icons (Weather face spec, WF7). Twelve line drawings on
 * one 24×24 grid with one stroke weight, built through svgEl(): no emoji, no
 * image request, no font. Colour is the stylesheet's: every line is
 * currentColor except the sun, which carries `wx-ico-sun` (WF10).
 *
 * The NWS token → icon map lives here. A token it does not know is a plain
 * dot, never a guess; the words beside it carry the meaning (W9).
 */

import { el, svgEl } from './dom.js';

const STROKE = 1.5;

const CLOUD = 'M7.2 19h9.9a3.9 3.9 0 0 0 .5-7.77A5.8 5.8 0 0 0 6.5 10.6 4.25 4.25 0 0 0 7.2 19z';
// The same cloud lifted, to leave room for what falls out of it.
const CLOUD_HIGH = 'M7.2 14.5h9.9a3.9 3.9 0 0 0 .5-7.77A5.8 5.8 0 0 0 6.5 6.1a4.25 4.25 0 0 0 .7 8.4z';
// A smaller cloud, low and right, with the sun or the moon behind it.
const CLOUD_LOW = 'M9.4 20h7.9a3.35 3.35 0 0 0 .4-6.68 4.9 4.9 0 0 0-9.35-.5A3.65 3.65 0 0 0 9.4 20z';

// One snowflake under the lifted cloud, centred on x.
const flake = (x) => `M${x} 17v4.4M${x - 1.9} 18.1l3.8 2.2M${x + 1.9} 18.1l-3.8 2.2`;

// name -> [[path, class?], …]
const ICONS = {
  clear: [
    ['M16.2 12a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0z', 'wx-ico-sun'],
    ['M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.35 5.35l1.55 1.55M17.1 17.1l1.55 1.55M5.35 18.65l1.55-1.55M17.1 6.9l1.55-1.55', 'wx-ico-sun'],
  ],
  'clear-night': [['M20 14.2A8.3 8.3 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z']],
  partly: [
    ['M5.6 11.6A3.9 3.9 0 1 1 12 7.6', 'wx-ico-sun'],
    ['M8.7 1.8v1.7M2 8.5h1.7M3.95 3.75l1.2 1.2M13.45 3.75l-1.2 1.2', 'wx-ico-sun'],
    [CLOUD_LOW],
  ],
  'partly-night': [['M5.3 11.4A5.2 5.2 0 0 1 8 2.1a4.6 4.6 0 0 0 5 5'], [CLOUD_LOW]],
  cloud: [[CLOUD]],
  rain: [[CLOUD_HIGH], ['M8.6 17.5l-1.2 3M12.6 17.5l-1.2 3M16.6 17.5l-1.2 3']],
  storm: [[CLOUD_HIGH], ['M12.8 12.2l-2.6 4.3h3.6l-2.4 4.7']],
  snow: [[CLOUD_HIGH], [`${flake(8)}${flake(16)}`]],
  ice: [[CLOUD_HIGH], [`M7.4 17.7l-1.2 3M17.8 17.7l-1.2 3${flake(12)}`]],
  fog: [[CLOUD_HIGH], ['M5 17.7h14M7.5 20.7h9']],
  wind: [['M3 9h10.2a2.6 2.6 0 1 0-2.5-3.3M3 12.5h15.2a2.6 2.6 0 1 1-2.5 3.3M3 16h7.6a2.3 2.3 0 1 1-2.2 2.9']],
  thermometer: [['M14.5 13.9V5.5a2.5 2.5 0 0 0-5 0v8.4a4.2 4.2 0 1 0 5 0z'], ['M12 9v8']],
};

const NIGHT = { clear: 'clear-night', partly: 'partly-night' };

const TOKENS = new Map(
  Object.entries({
    clear: 'skc',
    partly: 'few sct',
    cloud: 'bkn ovc',
    wind: 'wind_skc wind_few wind_sct wind_bkn wind_ovc',
    rain: 'rain rain_showers rain_showers_hi',
    storm: 'tsra tsra_sct tsra_hi tornado hurricane tropical_storm',
    snow: 'snow blizzard',
    ice: 'sleet fzra rain_snow rain_sleet snow_sleet rain_fzra snow_fzra',
    fog: 'fog haze smoke dust',
    thermometer: 'hot cold',
  }).flatMap(([name, tokens]) => tokens.split(' ').map((t) => [t, name]))
);

/** An NWS token → its icon, `size` px square, or the dot. Decorative either way. */
export function wxIcon(token, { night = false, size = 20 } = {}) {
  const base = TOKENS.get(String(token ?? ''));
  if (!base) return el('span', { cls: 'wx-dot', attrs: { 'aria-hidden': 'true' }, text: '•' });
  const name = (night && NIGHT[base]) || base;
  return svgEl(
    'svg',
    {
      cls: `wx-ico wx-ico-${name}`,
      attrs: {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': STROKE,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true',
      },
    },
    ICONS[name].map(([d, cls]) => svgEl('path', { cls, attrs: { d } }))
  );
}
