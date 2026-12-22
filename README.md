# Paper Plane

![Paper Plane](docs/poster.jpg)

A calm little browser game. A young man folds a love letter into a paper plane and
throws it from his window at golden hour. You carry it on the wind across the city,
over streets, rooftops, a park and a river, as the light fades to blue hour, and try
to land it in her bag on a bench two kilometres away.

**Play it: [paperplane.varunest.com](https://paperplane.varunest.com)**

## Controls

- **Mouse:** move the pointer away from the centre of the screen to steer.
- **Keyboard:** WASD or the arrow keys.
- **Touch:** drag from where your finger lands.

Ride the wind: street streams, thermals over rooftops and crosswinds at corners. The
paper map shows where the wind is.

## How it's made

Everything you see is generated in code with [three.js](https://threejs.org): the
city, the people, the trees, the light and the music. There are no downloaded models
or textures. The same city is built every time from a fixed seed.

## Cities

Choose the city from the stamps on the letter on the start screen; `?city=kyoto` in the address does the same.
The start screen comes up before the city is built, over a still of its opening view (`public/start/<id>.webp`). A new city, or a changed opening view, needs a new still: `node dev/shots.mjs out '{"name":"x","t":0.1}' --city=<id> --size=2000x900`, saved as webp; also list a new city in `index.html`.

- **Brownstone**: brick, brownstone and cast iron, with towers downtown.
- **New York**: a window at 115 m, stepped towers with lit crowns, glass slabs, a great stone bridge and a square of bright signs. One flies among the roofs.
- **Kyoto**: low timber houses under tiled roofs, temples, pagodas, torii and cherry trees, with mountains behind.

To add another, copy `src/cities/newyork.js`, list it in `src/cities/index.js`, and give it its own buildings through the hooks described in `src/cities/hooks.js`.

## Run it locally

```bash
npm install
npm run dev
```

```bash
npm test
```

`npm run build` writes the static site to `dist/`.

## Hosting

The site runs on Cloudflare Pages, with two small Pages Functions for anonymous,
cookie-free play stats and a private stats page. See [docs/hosting.md](docs/hosting.md).

## Trailer

`trailer/` renders the trailer frame by frame from the real game.
See [trailer/README.md](trailer/README.md).

## License

[MIT](LICENSE)
