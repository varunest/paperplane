// The first city: brick and brownstone, water tanks, a downtown of glass. Its
// districts, buildings and streets are the world modules' own defaults, so this
// record only states what every city must say.
export const brownstone = {
  id: 'brownstone',
  name: 'Brownstone',
  line: 'brick, rooftops and glass towers',
  // the postage stamp on the title screen: a 40 x 48 picture (drawn inside the stamp's margin)
  stamp: '<rect width="40" height="48" fill="#e9b26f"/><circle cx="28" cy="13" r="5" fill="#fff0cf"/>'
    + '<path d="M0 24h7v-6h6v6h4V10h7v14h3v-9h8v9h5v24H0Z" fill="#a85f45"/>'
    + '<path d="M0 32h10v-5h9v7h8v-5h13v19H0Z" fill="#6e3b32"/>'
    + '<path d="M3 23v-3.4l2.5-1.8L8 19.6V23M12 30.500h2M12 34h2M16 38h2M30 33h2M34 33h2M30 38h2M34 38h2M4 36h2M4 41h2" stroke="#ffd79a" stroke-width="1.6" fill="none"/>',

  launchHeight: 28,       // m: the apartment's window
  tower: { openFloor: 8, floors: 10 }, // its floor, and the storeys of the building
  districts: null,        // per-district overrides of world/districts.js DISTRICTS
  setts: false,           // stone setts on every street (else only in the old town), no road paint
  airRise: 0,             // m the lift reaches above the usual height over the local roofs
  airLift: 0,             // m the street winds blow above their usual height (less near her plaza)
  airPower: 1,            // strength of the warm columns
  airCeiling: 110,        // m: no lift reaches higher
  stringY: 5.5,           // m: the lowest a line may cross a street
  trees: null,            // {avenue, park, court}: tree kinds to pick from instead of the defaults
  streetProps: null,      // the only street furniture kinds it has (null: all)
  life: { cars: 26, parked: 70, people: 72, cyclists: 10, tram: true, petals: 280 },
  fountains: true,        // fountains in the park and her plaza
  hills: 0,               // rad: how high the mountains stand on the horizon (0: a far skyline)
  timberShader: false,    // compile the timber walls and tiled roofs into the facade shader
  palette: null,          // (out, progress) => void: tints the evening (core/palette.js)
};
