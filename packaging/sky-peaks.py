"""Extract compact unresolved light sources from ESO/S. Brunier eso0932a (CC BY 4.0)."""
from pathlib import Path
import json

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, maximum_filter
from scipy.spatial import cKDTree

src = Path(__file__).resolve().parents[1] / 'src'
photo = Image.open(src / 'eso0932a.jpg')
assert photo.size == (6000, 3000)
lum = np.asarray(photo.convert('L'), dtype=np.float32)
residual = lum - gaussian_filter(lum, 1.55)
y, x = np.where((lum == maximum_filter(lum, 3)) & (residual > 42))
# Exclude the same planets as maskPlanets and the projection singularities.
ok = (y > 24) & (y < 2975)
for px, py, radius in [(1851, 2472, 68), (2776, 1776, 36)]:
    ok &= (x-px)**2 + (y-py)**2 > radius**2
x, y = x[ok], y[ok]
# Subpixel centroids avoid regular rows of stars at longer focal lengths.
dy, dx = np.mgrid[-1:2, -1:2].reshape(2, 9, 1)
w = np.maximum(residual[y+dy, (x+dx)%6000], 0)
lon = np.pi - (x+.5+(dx*w).sum(0)/w.sum(0))*np.pi/3000
lat = np.pi/2 - (y+.5+(dy*w).sum(0)/w.sum(0))*np.pi/3000
plate = np.column_stack([np.cos(lat)*np.cos(lon), np.cos(lat)*np.sin(lon), np.sin(lat)])
# Invert the calibrated J2000-to-plate mapping used in surface.ts.
r = np.array([[-.00183018,.48021005,-.87715162],
              [-.89094650,-.39910294,-.21663604],
              [-.45410460,.78109867,.42857191]])
directions = plate @ r.T
_, ra, dec, *_ = np.array(json.loads((src/'stars.json').read_text(encoding='utf8'))['stars'], dtype=float).T
hyg = np.column_stack([np.cos(dec)*np.cos(ra), np.cos(dec)*np.sin(ra), np.sin(dec)])
keep = cKDTree(hyg).query(directions)[0] > .0024
rgb = np.asarray(photo, dtype=float)[y,x]
gain = np.clip((residual[y,x]-35)/140, 0, 1)
tint = np.clip((rgb[:,0]-rgb[:,2])/100, -1, 1)
# Three signed normalized coordinates and two signed bytes for flux and tint.
records = np.empty((len(x),8), dtype=np.int8)
records[:,:6] = np.rint(directions*32767).astype('<i2').view(np.int8)
records[:,6:] = np.rint(np.column_stack([gain,tint])*127)
records[keep].tofile(src/'sky-peaks.bin')
print(keep.sum(), 'photographic peaks')
