"""Build web assets for the cottage.

1. Converts the 12 generated scene paintings (1536x1024 PNG) into 1152x768 WebP.
2. Extracts the soft-clay Kanshan poses from the desktop-pet atlases into
   trimmed transparent WebP files so the web cottage uses the same character.

Run from the repository root:  python tools/build-assets.py [painting_dir]
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'resources' / 'app'
ATLAS = APP / 'ui' / 'assets'
OUT = APP / 'cottage' / 'frontend' / 'assets'
PAINTINGS = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / 'kanshan-assets'

SCENES = ['xian', 'hangzhou', 'chongqing', 'guangzhou', 'nanjing', 'suzhou', 'xiamen', 'qingdao', 'dali']
LANDMARKS = ['paris', 'rome', 'fuji']

# atlas -> quadrant names (row-major, 2x2)
POSES = {
    'front-atlas': ['idle', 'wave', 'cheer', 'read'],
    'front-emotions': ['surprise', 'seated', 'sleep', 'curious'],
    'mail-atlas': ['back', 'back-step', 'carry', 'envelope'],
    'activity-atlas': ['walk-a', 'walk-b', 'nuzzle', 'stretch'],
}


def paintings():
    pairs = [(f'view-{n}.png', f'view-{n}.webp') for n in SCENES] + \
            [(f'landmark-{n}.png', f'landmark-{n}.webp') for n in LANDMARKS]
    for src, dst in pairs:
        path = PAINTINGS / src
        if not path.exists():
            print('missing painting', path)
            continue
        image = Image.open(path).convert('RGB').resize((1152, 768), Image.LANCZOS)
        image.save(OUT / dst, 'WEBP', quality=80, method=6)
        print('painting', dst, (OUT / dst).stat().st_size)


def clean(rgba):
    """Keep only the largest opaque component (drops stray atlas specks)."""
    data = np.array(rgba)
    alpha = data[:, :, 3]
    labels, count = ndimage.label(alpha > 40)
    if count == 0:
        return rgba
    sizes = ndimage.sum(np.ones_like(alpha), labels, range(1, count + 1))
    keep = labels == (int(np.argmax(sizes)) + 1)
    keep = ndimage.binary_dilation(keep, iterations=2)
    data[:, :, 3] = np.where(keep, alpha, 0)
    out = Image.fromarray(data, 'RGBA')
    return out.crop(out.getbbox())


def poses():
    for atlas, names in POSES.items():
        sheet = Image.open(ATLAS / f'{atlas}.png').convert('RGBA')
        w, h = sheet.size
        for index, name in enumerate(names):
            col, row = index % 2, index // 2
            quad = sheet.crop((col * w // 2, row * h // 2, (col + 1) * w // 2, (row + 1) * h // 2))
            pose = clean(quad)
            scale = 480 / pose.height
            pose = pose.resize((round(pose.width * scale), 480), Image.LANCZOS)
            target = OUT / f'pose-{name}.webp'
            pose.save(target, 'WEBP', quality=88, method=6)
            print('pose', target.name, pose.size, target.stat().st_size)


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    paintings()
    poses()
