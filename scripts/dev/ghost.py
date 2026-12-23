"""Key the pirate off the green screen and turn him into a glowing, see-through ghost.

Run in a folder holding the clip as pirate.mp4 (needs numpy and scipy). `ghost.py K N` renders part K
of N, so N copies can run at once, and writes partK.mkv with transparency. Join the parts with
ffmpeg's concat demuxer and encode with libvpx-vp9, yuva420p, -auto-alt-ref 0.
"""
import subprocess, sys
import numpy as np
from scipy.ndimage import gaussian_filter, grey_erosion
W, H, FPS, N = 1280, 720, 24, 360
GLOW = np.array([70, 255, 215], np.float32)    # the BEWARE lettering's teal
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
smooth = lambda e0, e1, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - e0) / (e1 - e0), 0, 1))
BOTTOM = 1 - 0.85 * smooth(H * 0.80, H * 0.995, yy)          # dissolves into mist at the waist
SIDES = smooth(0, W * 0.05, xx) * smooth(0, W * 0.05, W - 1 - xx)
SCAN = 1 + 0.05 * np.sin(yy * 2 * np.pi / 5)

def blur(a, s, q=4):  # wide blurs at quarter size
    small = a[:H // q * q, :W // q * q].reshape(H // q, q, W // q, q).mean((1, 3))
    small = gaussian_filter(small, s / q)
    return np.kron(small, np.ones((q, q), np.float32)) if s > 20 else gaussian_filter(np.kron(small, np.ones((q, q), np.float32)), 2)

def frame(rgb, i):
    f = rgb.astype(np.float32)
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    green = g - np.maximum(r, b)
    a = 1 - smooth(14, 52, green)
    a = gaussian_filter(np.minimum(a, grey_erosion(a, 3) * 0.5 + a * 0.5), 0.8)
    a = smooth(0.12, 0.92, a)
    g2 = np.minimum(g, np.maximum(r, b))                     # no green spill
    lum = (0.35 * r + 0.45 * g2 + 0.2 * b) / 255
    lum = smooth(0.03, 0.88, lum)
    detail = lum - gaussian_filter(lum, 3)
    lum = np.clip(lum + 0.9 * detail, 0, 1)
    ghost = lum[..., None] ** 0.9 * (0.62 * np.array([150, 255, 235], np.float32) + 0.38 * 255) + (1 - lum[..., None]) * np.array([2, 26, 30], np.float32)
    col = 0.80 * ghost + 0.20 * np.stack([r, g2, b], -1)
    t = i / FPS
    flick = 0.93 + 0.05 * np.sin(t * 5.1) + 0.03 * np.sin(t * 13.7 + 1)
    near, wide = blur(a, 9), blur(a, 34)
    halo = np.clip(0.75 * near + 0.75 * wide, 0, 1) * (1 - a)    # light around him
    rim = np.clip(a - gaussian_filter(a, 5), 0, 1) * 1.6         # and along his outline
    col = col + rim[..., None] * GLOW * 0.9
    body = a * (0.68 + 0.18 * lum) * SCAN                        # darks are the most see-through
    light = halo * 0.62
    alpha = body + light
    out = (col * body[..., None] + GLOW * light[..., None]) / np.maximum(alpha, 1e-4)[..., None]
    fade = smooth(0, 1.2, t) * (1 - smooth(N / FPS - 1.3, N / FPS - 0.05, t))
    alpha = np.clip(alpha, 0, 1) * BOTTOM * SIDES * flick * fade
    alpha[alpha < 0.012] = 0
    out[alpha == 0] = 0                                          # black where empty
    return np.dstack([np.clip(out, 0, 255), alpha * 255]).astype(np.uint8)

if __name__ == "__main__":
    k, n = int(sys.argv[1]), int(sys.argv[2]); s, e = N * k // n, N * (k + 1) // n
    # setpts and passthrough: without them ffmpeg fills the time before the part with copies of its first frame.
    src = subprocess.Popen(["ffmpeg", "-v", "error", "-i", "pirate.mp4", "-vf", f"trim=start_frame={s}:end_frame={e},setpts=PTS-STARTPTS,scale={W}:{H}:flags=lanczos", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    dst = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "ffv1", f"part{k}.mkv"], stdin=subprocess.PIPE)
    for i in range(s, e):
        dst.stdin.write(frame(np.frombuffer(src.stdout.read(W * H * 3), np.uint8).reshape(H, W, 3), i).tobytes())
    assert not src.stdout.read(1), "ffmpeg sent more frames than this part has"
    dst.stdin.close(); dst.wait()
