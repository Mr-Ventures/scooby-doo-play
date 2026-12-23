"""Compare the ghost video's motion, frame by frame, with the clip it was made from.

Run beside pirate.mp4: check_ghost.py pirate-ghost.webm. "motion corr" should be above 0.95; near 0
means frames are held or out of step.
"""
import subprocess,sys,numpy as np
def fr(a):
    r=subprocess.run(["ffmpeg","-v","error",*a,"-an","-fps_mode","passthrough","-vf","scale=320:180,format=gray","-f","rawvideo","-"],capture_output=True).stdout
    return np.frombuffer(r,np.uint8).reshape(-1,180,320).astype(float)
src=fr(["-i","pirate.mp4"])
for f in sys.argv[1:]:
    x=fr(["-c:v","libvpx-vp9","-i",f]); d=np.abs(np.diff(x,axis=0)).mean((1,2)); s=np.abs(np.diff(src,axis=0)).mean((1,2)); n=min(len(d),len(s))
    # same moment? match each processed frame's motion to the source's
    a=slice(30,n-35); print(f,"frames",len(x),"src",len(src),"held",int((d[:340]<0.05).sum()),"src held",int((s[:340]<0.05).sum()),"motion corr",round(np.corrcoef(d[a],s[a])[0,1],3))
