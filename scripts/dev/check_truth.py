"""Run align_lyrics.recognize on a test track and compare word starts with the known truth.
Usage: check_truth.py <align_lyrics.py> <dir>"""
import importlib.util, sys, difflib
from pathlib import Path
spec = importlib.util.spec_from_file_location("al", sys.argv[1]); al = importlib.util.module_from_spec(spec); spec.loader.exec_module(al)
d = Path(sys.argv[2])
truth = [(float(a), float(b), w) for a, b, w in (l.split() for l in (d / "truth.txt").read_text().splitlines())]
heard = al.recognize(d / "track.m4a", " ".join(w for *_, w in truth))
m = difflib.SequenceMatcher(None, [w for *_, w in truth], [w for *_, w in heard], autojunk=False)
errs, end_errs = [], []
for blk in m.get_matching_blocks():
    for n in range(blk.size):
        errs.append(heard[blk.b + n][0] - truth[blk.a + n][0])
        end_errs.append(heard[blk.b + n][1] - truth[blk.a + n][1])
print("outliers over 0.5s:", sum(abs(e) > 0.5 for e in errs), "of", len(errs)); errs.sort(); end_errs.sort()
q = lambda xs, p: xs[int(p * (len(xs) - 1))]
print(f"matched {len(errs)}/{len(truth)} | start error: median {q(errs,.5):+.2f}s, 10-90% [{q(errs,.1):+.2f}, {q(errs,.9):+.2f}], "
      f"mean abs {sum(map(abs, errs))/len(errs):.2f}s | end error median {q(end_errs,.5):+.2f}s")
