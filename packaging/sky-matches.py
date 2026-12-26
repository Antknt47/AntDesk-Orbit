"""Match bright HYG v4.1 stars to ESO/S. Brunier eso0932a. Output CC BY-SA 4.0."""
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

src = Path(__file__).resolve().parents[1] / 'src'
plate = np.asarray(Image.open(src/'eso0932a.jpg'))
assert plate.shape == (3000, 6000, 3)
light = plate.mean(2, dtype=np.float32)
peak = light - gaussian_filter(light, 1.9)
rotation = np.array([[-.00183018,.48021005,-.87715162],
                     [-.89094650,-.39910294,-.21663604],
                     [-.45410460,.78109867,.42857191]])
stars = json.loads((src/'stars.json').read_text(encoding='utf8'))['stars']
matches = []
yy, xx = np.mgrid[-10:11,-10:11]
for index, (_, ra, dec, mag, _) in sorted(enumerate(stars), key=lambda s:s[1][3]):
    if mag > 4.5:
        break
    axis = [np.cos(ra)*np.cos(dec), np.sin(ra)*np.cos(dec), np.sin(dec)]
    a,b,c = axis @ rotation
    u = 2999.5 - 3000*np.arctan2(b,a)/np.pi
    v = 1499.5 - 3000*np.arcsin(c)/np.pi
    x,y = round(u),round(v)
    if min(x,y,6000-x,3000-y) < 16:
        continue
    # The brightest sources can peak in the corners of the same search window.
    radius = 5
    patch = peak[y-radius:y+radius+1,x-radius:x+radius+1]
    j,i = np.unravel_index(patch.argmax(), patch.shape)
    x,y = x+int(i)-radius,y+int(j)-radius
    if peak[y,x] < 24 or np.hypot(x-u,y-v) > (7.1 if mag <= 3 else radius):
        continue
    if np.hypot(x-1851,y-2472)<76 or np.hypot(x-2776,y-1776)<44:
        continue
    if any(np.hypot(x+.5-s[1],y+.5-s[2]) < 6 for s in matches):
        continue
    weight = np.maximum(0,peak[y-10:y+11,x-10:x+11]-.32*peak[y,x])*(xx**2+yy**2<8)
    dx,dy = (weight*xx).sum()/weight.sum(),(weight*yy).sum()/weight.sum()
    # Use the measured centroid for both the mask and the sprite.
    tint = np.median(plate[y-10:y+11,x-10:x+11][np.hypot(xx-dx,yy-dy)>8],axis=0)
    matches.append([index,round(x+.5+dx,3),round(y+.5+dy,3),*tint.astype(int).tolist()])
(src/'sky-matches.json').write_text(json.dumps(matches,separators=(',',':'))+'\n',encoding='utf8')
print(len(matches),'matched stars')
