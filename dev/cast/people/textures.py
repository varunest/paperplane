"""The people's textures: MakeHuman's (CC0) cropped, recoloured and cleaned, and a knit drawn here."""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter, binary_dilation, distance_transform_edt
from mh import DATA

TEX = os.path.join(DATA, 'textures')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/cast')
srgb = lambda h: np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255], np.float32)


def load(n, size=None, mode='RGB'):
    im = Image.open(os.path.join(TEX, n)).convert(mode)
    return np.asarray(im.resize((size, size), Image.LANCZOS) if size else im).astype(np.float32)


def save(a, name, q=80):
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=q, method=6, alpha_quality=90)
    print('  ', name, os.path.getsize(os.path.join(OUT, name)) // 1024, 'KB')


def fill(a, mask):
    """Everything outside the mask takes the nearest colour inside it (no seams in the mip levels, small files)."""
    i = distance_transform_edt(~mask, return_distances=False, return_indices=True)
    f = a[i[0], i[1]]
    far = gaussian_filter(f, (12, 12, 0)); d = ~binary_dilation(mask, iterations=6)
    f[d] = far[d]
    return f


def uvmask(part, size, grow=2):
    im = Image.new('L', (size, size)); d = ImageDraw.Draw(im)
    for _, u in part.faces:
        d.polygon([(part.uv[k][0] * size, (1 - part.uv[k][1]) * size) for k in u], fill=255, outline=255)
    return binary_dilation(np.asarray(im) > 0, iterations=grow)


def normal_of(H, strength):
    """Height (px) to a tangent-space normal map, green up."""
    gy, gx = np.gradient(H)
    n = np.dstack([-gx * strength, gy * strength, np.ones_like(H)])
    return (n / np.linalg.norm(n, axis=2, keepdims=True) * .5 + .5) * 255


def skin(part, name, src, out, grade=(1, 1, 1), grow=None, beard=0., size=2048):
    a = load(src, size)
    m = uvmask(part, size, 3)
    a = a * np.array(grade, np.float32)
    if beard:
        a = stubble(a, part, grow, beard)
    save(fill(a, m), out, 84)


def spread(part, val, size):
    """A value per vertex, drawn into the part's atlas."""
    out = np.zeros((size, size), np.float32)
    for v, u in part.faces:
        if not val[v].any(): continue
        for i in range(1, len(v) - 1):
            t = [0, i, i + 1]; p = part.uv[u[t]] * [size, -size] + [0, size]; c = val[v[t]]
            x0, y0 = np.floor(p.min(0)).astype(int) - 1; x1, y1 = np.ceil(p.max(0)).astype(int) + 2
            yy, xx = np.mgrid[max(y0, 0):min(y1, size), max(x0, 0):min(x1, size)]
            (ax, ay), (bx, by), (cx, cy) = p; d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(d) < 1e-9: continue
            a = ((by - cy) * (xx + .5 - cx) + (cx - bx) * (yy + .5 - cy)) / d; b = ((cy - ay) * (xx + .5 - cx) + (ax - cx) * (yy + .5 - cy)) / d
            m = (a > -.05) & (b > -.05) & (a + b < 1.05)
            out[yy[m], xx[m]] = np.maximum(out[yy[m], xx[m]], (a * c[0] + b * c[1] + (1 - a - b) * c[2])[m])
    return np.clip(out, 0, 1)


def stubble(a, part, grow, k):
    """A few days' beard: a grey-brown cast under the skin and short hairs over it, thicker on the lip and the chin."""
    size = a.shape[0]; w = gaussian_filter(spread(part, grow[0], size), size / 700); lip = gaussian_filter(spread(part, grow[1], size), size / 700)
    rnd = np.random.default_rng(11); n = gaussian_filter(rnd.standard_normal((size, size)), (.55, .95)); n /= n.std()
    patchy = gaussian_filter(rnd.standard_normal((size, size)), 14); patchy = .85 + .15 * patchy / patchy.std()
    w = np.clip(w * patchy, 0, 1); hairs = np.clip((n - .35) * 1.3, 0, 1)
    cast = (w * .3 + lip * .12) * k; h = w * hairs * k * .55
    c = a * (1 - cast[..., None] * np.array([.75, .62, .5])) 
    return c * (1 - h[..., None]) + srgb(0x4b403a) * h[..., None]


def beanie_tile(out, size=512):
    """Two-by-two ribs of stockinette, repeating."""
    n = 16; yy, xx = np.mgrid[0:size, 0:size] / size
    tile = knit_tile(size // n * 2, 2)[..., 2] / 255; st = np.tile(tile, (n // 2, n // 2))
    rib = .5 + .5 * np.cos(xx * 2 * np.pi * 8); H = (st * .55 + rib ** .6 * 1.5) * 3
    H = gaussian_filter(H, .7, mode='wrap'); low = gaussian_filter(H, 9, mode='wrap')
    gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / 2; gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / 2
    N = np.dstack([-gx * .8, gy * .8, np.ones_like(H)]); N /= np.linalg.norm(N, axis=2, keepdims=True)
    sh = np.clip(1 + (H - low) * .16, .5, 1.12)[..., None]
    save(srgb(0x833a30) * sh ** np.array([.9, 1.1, 1.1]), out + '.webp', 80); save((N * .5 + .5) * 255, out + '-n.webp', 82)


def hair(src, out, tones, size=768):
    """Recoloured by brightness between a dark and a light tone; the colour bleeds under the transparent parts."""
    a = load(src, size, 'RGBA'); al = a[..., 3]
    l = a[..., :3] @ np.array([.3, .59, .11], np.float32); m = al > 100
    lo, hi = np.percentile(l[m], [2, 98]); k = np.clip((l - lo) / (hi - lo), 0, 1.15)[..., None]
    c = srgb(tones[0]) * (1 - k) + srgb(tones[1]) * k
    c = fill(c, m)
    save(np.dstack([c, al]), out, 84)


def face_hair(brow, lash, out, colour):
    """Brows on the left, lashes on the right."""
    b, l = load(brow, 512, 'RGBA'), load(lash, 512, 'RGBA')
    a = np.concatenate([b[::1, ::2, 3], l[:, ::2, 3]], 1)
    c = np.zeros((512, 512, 3), np.float32); c[:, :256] = srgb(colour); c[:, 256:] = srgb(0x1b1310)
    save(np.dstack([c, np.clip(a * 1.05, 0, 255)]), out, 84)


def jeans(part, out, size=1024):
    """The jeans' half of the old atlas, stretched to fill its own; and a white shirt's cloth in the corner for the collar."""
    for src, n, q in (('outfit_male_casualsuit02.jpg', out, 80), ('outfit_male_casualsuit02_normal.jpg', out + '-n', 80)):
        a = load(src); h = a.shape[0]
        a = a[int(.4 * h):, :int(.8 * h)]
        a = np.asarray(Image.fromarray(a.astype(np.uint8)).resize((size, size), Image.LANCZOS)).astype(np.float32)
        a = fill(a, uvmask(part, size))
        if n == out: a = a * [.62, .66, .74]
        # the shirt collar's oxford cloth: a pale blue warp, white weft, a stitched edge
        x0 = int(.93 * size); yy, xx = np.mgrid[0:int(.98 * size), 0:size - x0]
        if n == out: a[:len(yy), x0:] = srgb(0xa9bfd6) + (((xx // 2 + yy // 2) % 2) * 14)[..., None] - 5
        else: a[:len(yy), x0:] = (128, 128, 255)
        save(a, n + '.webp', q)


def clothes(part, out, size=1024):
    a = fill(load('outfit_male_worksuit01.jpg', size), uvmask(part, size))
    # the tee a warm white, the bib and brace a worn petrol denim
    blue = np.clip((a[..., 2:] - a[..., :1] - 18) / 40, 0, 1); l = a @ np.array([.3, .59, .11], np.float32)
    denim = srgb(0x35606f) * (l[..., None] / 128) ** 1.15 * .86
    a = a * [.95, .93, .88] * (1 - blue) + denim * blue
    save(a, out + '.webp', 80)
    save(fill(load('outfit_male_worksuit01_normal.jpg', size), uvmask(part, size)), out + '-n.webp', 82)


# ---------------------------------------------------------------- wool
def knit_tile(size=256, n=16):
    """n x n stitches: relief in rg (a normal), height in b."""
    yy, xx = np.mgrid[0:size * 2, 0:size * 2] / (size * 2) * n
    cx, cy = xx % 1, yy % 1
    H = np.zeros_like(xx)
    for s in (-1, 1):
        for oy in (-1, 0, 1):
            # a leg of the V: from the outer top to the centre bottom, fat in the middle
            u = (cy - oy) ; c = .5 + s * (.36 - .27 * u - .05 * np.sin(np.pi * np.clip(u, 0, 1)))
            w = .19 * np.sqrt(np.clip(1 - ((u - .5) / .78) ** 2, 0, 1))
            d = np.clip(1 - ((cx - c) / np.maximum(w, 1e-3)) ** 2, 0, 1) ** .5 * (w / .19)
            ply = 1 + .07 * np.sin((u * 3 + s * (cx - c) * 4) * 2 * np.pi)
            H = np.maximum(H, d * ply)
    H = gaussian_filter(H, 1.3, mode='wrap')
    H = H.reshape(size, 2, size, 2).mean((1, 3))
    gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / 2; gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / 2
    k = 2.2
    n_ = np.dstack([-gx * k * 2, gy * k * 2, np.ones_like(H)]); n_ /= np.linalg.norm(n_, axis=2, keepdims=True)
    return np.dstack([(n_[..., 0] * .5 + .5) * 255, (n_[..., 1] * .5 + .5) * 255, H * 255])


# the sweater's own atlas: x, y (down) in the old one -> new. Front and back on top, the two sleeves under them
SW = 1.27
def sweater_uv(uv):
    x, y = uv[:, 0].copy(), 1 - uv[:, 1]
    s1, s2 = (x > .705) & (y < .5), (x > .705) & (y >= .5)
    x[s1] -= .705; y[s1] += .375
    x[s2] += -.735 + .29; y[s2] += -.61 + .45
    return np.stack([x * SW + .005, 1 - y * SW], 1)

def jeans_uv(uv):
    return np.stack([uv[:, 0] / .8, 1 - ((1 - uv[:, 1]) - .4) / .6], 1)


def sweater(part, size=1024):
    """Cables, ribs and a little shade, in the sweater's atlas. Returns colour and normal."""
    S = size
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    ox, oy = (xx - .005) / SW, yy / SW      # the old atlas' coordinates on the front and the back
    H = np.zeros((S, S), np.float32)
    body = oy < .42
    px = 1 / S / SW
    def cable(cx, w=.0125, period=.034, amp=2.6, on=body):
        nonlocal H
        dx = ox - cx; ph = oy / period * 2 * np.pi
        for k in (0, 2 * np.pi / 3, 4 * np.pi / 3):      # a plait of three ropes
            c = np.sin(ph + k) * w * .62; over = .5 + .5 * np.cos(2 * (ph + k))
            r = np.clip(1 - ((dx - c) / (w * .42)) ** 2, 0, 1) ** .5
            H = np.where(on, np.maximum(H, r * (1.0 + .9 * over) * amp / 1.9), H)
        for e in (-1, 1):                                # a purl gutter and a single rib each side
            g = np.exp(-(((dx - e * w * 1.42) / (w * .2)) ** 2)); H = np.where(on, H - g * .9, H)
            g = np.exp(-(((dx - e * w * 1.85) / (w * .16)) ** 2)); H = np.where(on, H + g * 1.1, H)
    for c in (.170, .118, .222): cable(c)               # the back
    for c in (.560, .508, .612): cable(c)               # the front
    # the ribbed hem, cuffs and collar
    rib = np.zeros((S, S), np.float32); ribH = lambda t, n: (np.abs(np.sin(t * n * np.pi)) ** .7) * 2.2 - .8
    hem = body & (oy > .375 + .0 * ox)
    H = np.where(hem, ribH(ox, 95), H); rib = np.where(hem, 1, rib)
    for x0, y0 in ((.105, .765), (.29 + .145, .765)):    # cuffs (old .385 + .375; .95 - .16 = .78)
        cu = (oy > .735) & (np.abs(ox - x0) < .16)
        H = np.where(cu, ribH(ox, 110), H); rib = np.where(cu, 1, rib)
    def collar(cx, cy, r0, r1):
        nonlocal H, rib
        r = np.hypot((ox - cx), (oy - cy)); a = np.arctan2(ox - cx, oy - cy)
        c = (r < r1) & (oy > cy - .09) & (r > r0 - .03)
        H = np.where(c, ribH(a / np.pi, 60), H); rib = np.where(c, 1, rib)
    collar(.171, .003, .03, .058); collar(.560, .02, .045, .0725)
    H = gaussian_filter(H, .8)
    rnd = np.random.default_rng(3)
    soft = gaussian_filter(rnd.standard_normal((S, S)), 26); soft /= np.abs(soft).max()
    base = srgb(0xe6d8bf)[None, None] * (1 + .035 * soft[..., None])
    shade = np.clip(1 + (H - gaussian_filter(H, 5)) * .085, .74, 1.07)
    col = base * shade[..., None] ** np.array([.9, 1, 1.15], np.float32)
    return col, normal_of(H, .75), None
