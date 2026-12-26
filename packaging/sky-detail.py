"""Build a signed luminance band from ESO/S. Brunier eso0932a (CC BY 4.0)."""
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

src = Path(__file__).resolve().parents[1] / 'src'
sky = np.asarray(Image.open(src / 'eso0932a.jpg').convert('L'), dtype=np.float32)
assert sky.shape == (3000, 6000)
edges = ('reflect', 'wrap')


def blur(data, sigma):
    return gaussian_filter(data, sigma, mode=edges)


# Replace catalog cores and their wings before separating unresolved light.
for _, x, y, r, g, b in json.loads((src / 'sky-matches.json').read_text(encoding='utf8')):
    i, j = int(x), int(y)
    yy, xx = np.mgrid[j-8:j+9, i-8:i+9]
    weight = np.clip((7 - np.hypot(xx+.5-x, yy+.5-y))/3, 0, 1)
    region = sky[j-8:j+9, i-8:i+9]
    region += weight * (.299*r + .587*g + .114*b - region)

# Suppress isolated positive peaks without smearing narrow absorption lanes.
base = blur(sky, 1.35)
# A continuous influence function avoids the square footprint of rank filters.
weight = 1/(1 + (np.maximum(sky-base, 0)/18)**2)
local = blur(sky*weight, 1.05)/blur(weight, 1.05)
diffuse = local + 17*np.tanh((sky-local)/17)
fine = blur(diffuse, .55)
middle = blur(diffuse, 1.55)
band = 1.20*(fine-middle) + .8*(middle-blur(diffuse, 4.2))
for x, y, radius in [(1851, 2472, 68), (2776, 1776, 36)]:
    yy, xx = np.mgrid[-radius:radius, -radius:radius]
    band[y-radius:y+radius, x-radius:x+radius] *= np.clip((np.hypot(xx, yy)/radius-.8)*5, 0, 1)
encoded = np.rint(128 + 126*np.tanh(band/48)).astype(np.uint8)
Image.fromarray(encoded).save(src / 'sky-detail.jpg', quality=94, optimize=True)
