// Kyoto: a low city of dark timber houses under silver tiled roofs, temple courts
// and pagodas, cherry and pine, paper lanterns, and wooded mountains all round.
// Data only; its layouts and buildings are in kyoto/ (see hooks.js).

const HOUSE = { floors: [2, 2], floorH: [3.1, 3.3], balconies: 0, setback: 0, awnings: 0, laundry: 0, kiosk: 0, skybridge: 0 };
// lime plaster, ochre juraku earth, bengara red-brown, pale cedar
const EARTH = [0xd8cdb8, 0xc9b48e, 0xbf9f78, 0xe2dccd, 0xb58d6c, 0xcdbda0];

export const kyoto = {
  id: 'kyoto',
  name: 'Kyoto',
  line: 'tiled roofs, lanterns and cherry trees',
  stamp: '<rect width="40" height="48" fill="#efc3b4"/><circle cx="29" cy="12" r="5.500" fill="#c8402f"/>'
    + '<path d="M0 30 9 22l7 5 9-8 15 11v18H0Z" fill="#8f8fae"/><path d="M0 38 12 32l12 5 16-6v17H0Z" fill="#4c5470"/>'
    + '<path d="M13.500 7v3M7 15.500c3-.5 5-2.500 6.500-5.500 1.500 3 3.500 5 6.500 5.500ZM6 23.500c4-.5 6-2.500 7.500-5.500 1.500 3 3.500 5 7.500 5.500ZM5 32c4-.5 7-3 8.500-6 1.500 3 4.500 5.500 8.500 6ZM4 41c5-.5 8-3 9.500-6.500 1.500 3.500 4.500 6 9.500 6.500Z" fill="#2b2a35" stroke="#2b2a35"/>'
    + '<path d="M10.500 15.500h6v3h-6ZM10 23.500h7v3h-7ZM9.500 32h8v3h-8ZM9 41h9v7H9Z" fill="#b5452f"/>'
    + '<g fill="#fbe4e4"><circle cx="35" cy="30" r="3.500"/><circle cx="31" cy="34" r="3"/><circle cx="37" cy="36" r="3.500"/></g>',

  launchHeight: 28,
  tower: { openFloor: 8, floors: 10 },
  districts: {
    residential: { ...HOUSE, colors: EARTH, avenueTrees: 0.42 },
    oldtown: { ...HOUSE, colors: EARTH, avenueTrees: 0.3, stringLights: [2, 4], tables: 0 },
    park: { ...HOUSE, colors: EARTH },
    downtown: { ...HOUSE, floors: [2, 4], colors: EARTH, avenueTrees: 0.5, crossGaps: false },
    cafe: { ...HOUSE, colors: EARTH, avenueTrees: 0.8, stringLights: [3, 4], tables: 0.12 },
    plaza: { ...HOUSE, colors: EARTH, stringLights: 0 },
  },
  airRise: 10, // its roofs are low: without this a climb would buy half the glide
  airLift: 0,
  airPower: 1,
  airCeiling: 110,
  setts: true,
  stringY: 4.3,
  trees: {
    avenue: ['blossom', 'blossom', 'pine', 'round'],
    park: ['blossom', 'blossom', 'blossom', 'pine', 'pine', 'wide', 'round'],
    court: ['pine', 'pine', 'blossom', 'round', 'round'],
  },
  streetProps: ['bike', 'marketStall', 'boat', 'signpost'],
  life: { cars: 0, parked: 0, people: 96, cyclists: 12, tram: false, petals: 420 },
  fountains: false,
  hills: 0.13,
  timberShader: true,

  /** A spring evening in a valley: the haze is rose and lilac rather than gold. */
  palette(out, p) {
    const k = 1 - 0.55 * p;
    const tint = (c, r, g, b) => c.setRGB(c.r * (1 + (r - 1) * k), c.g * (1 + (g - 1) * k), c.b * (1 + (b - 1) * k));
    tint(out.fogColor, 1.0, 0.92, 1.14);
    tint(out.fogAway, 1.05, 0.98, 1.05);
    tint(out.skyHorizon, 1.0, 0.92, 1.12);
    tint(out.skyAnti, 1.06, 0.97, 1.03);
    tint(out.sunColor, 1.0, 0.97, 1.08);
    tint(out.cloudSun, 1.0, 0.93, 1.1);
    out.beltIntensity *= 1.5;
  },
};
