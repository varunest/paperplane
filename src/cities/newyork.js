// New York: a high window over Manhattan. Stepped limestone towers with lit crowns,
// glass slabs and pencil towers between them, a stone bridge over the river, and a
// square of bright signs before her plaza. One flies at the height of the roofs.
// Data only; its blocks, crowns and landmarks are in newyork/ (see hooks.js).

const STONE = [0xcdbfa6, 0xb9a78a, 0xd8cdb8, 0xa89a86, 0xc2b2a0, 0x9d9488];
const GLASS = [0x9fb2bd, 0x8f9ea8, 0xb4bfc4, 0x7f9196, 0xa79a88];
const QUIET = { balconies: 0, setback: 0, laundry: 0, stringLights: 0, awnings: 0, tables: 0, skybridge: 0 };

export const newyork = {
  id: 'newyork',
  name: 'New York',
  line: 'over and between the skyscrapers',
  stamp: '<rect width="40" height="48" fill="#8fb6cf"/><path d="M0 0h40v20H0Z" fill="#f2c9a0"/><circle cx="8" cy="11" r="4" fill="#fff3d6"/>'
    + '<path d="M0 26h6v-8h5v10h4v20H0ZM29 48V20h5v-4h4v32Z" fill="#6b8296"/>'
    + '<path d="M22.500 2h1v7h1.500v4h2v5h2v9h2v21H15V27h2v-9h2v-5h2V9h1.500Z" fill="#33475c"/>'
    + '<path d="M0 37h12v-4h4v15H0ZM30 36h10v12H30Z" fill="#26364a"/>'
    + '<path d="M20 21v24M23 16v29M26 21v24M3 40v5M6 40v5M9 40v5M34 39v6M37 39v6" stroke="#ffd98a" stroke-width="1" stroke-dasharray="1.600 1.600" fill="none"/>',

  launchHeight: 115,
  tower: { openFloor: 36, floors: 44 },
  districts: {
    residential: { ...QUIET, colors: STONE, avenueTrees: 0.25, kiosk: 0.3 },
    oldtown: { ...QUIET, colors: STONE, avenueTrees: 0.15, kiosk: 0.2 },
    park: { ...QUIET, colors: STONE },
    downtown: { ...QUIET, colors: GLASS, avenueTrees: 0.25, crossGaps: false },
    cafe: { ...QUIET, colors: STONE, avenueTrees: 0, kiosk: 0 },
    plaza: { ...QUIET, colors: STONE },
  },
  setts: false,
  airRise: 0,
  // the wind lives up among the roofs, and comes down with the city toward her plaza
  airLift: 46,
  airPower: 1.15,
  airCeiling: 150,
  stringY: 5.5,
  trees: null,
  streetProps: null,
  life: { cars: 44, parked: 80, people: 96, cyclists: 8, tram: false, petals: 60 },
  fountains: true,
  hills: 0,
  timberShader: false,

  /** Clear air off the ocean: a cooler, sharper evening than the first city's gold. */
  palette(out) {
    out.fogDensity *= 0.62;
    const tint = (c, r, g, b) => c.setRGB(c.r * r, c.g * g, c.b * b);
    tint(out.fogColor, 0.92, 0.97, 1.12);
    tint(out.fogAway, 0.9, 0.99, 1.14);
    tint(out.skyHorizon, 0.97, 0.97, 1.08);
    tint(out.skyTop, 0.88, 0.98, 1.12);
  },
};
