import argparse
from .editor import MediaEditor,MediaError
from .motion import MotionDesign
def main():
 p=argparse.ArgumentParser(prog="terminator-media"); s=p.add_subparsers(dest="cmd",required=True)
 q=s.add_parser("probe");q.add_argument("src")
 q=s.add_parser("trim");q.add_argument("src");q.add_argument("out");q.add_argument("--start",type=float,required=True);q.add_argument("--duration",type=float,required=True)
 q=s.add_parser("extract-audio");q.add_argument("src");q.add_argument("out")
 q=s.add_parser("mix-audio");q.add_argument("src");q.add_argument("audio");q.add_argument("out");q.add_argument("--volume",type=float,default=.25)
 q=s.add_parser("motion-title");q.add_argument("src");q.add_argument("out");q.add_argument("--text",required=True);q.add_argument("--start",type=float,default=.5);q.add_argument("--duration",type=float,default=4);q.add_argument("--color",default="#FFFFFF");q.add_argument("--size",type=int,default=54);q.add_argument("--fontfile")
 q=s.add_parser("fade");q.add_argument("src");q.add_argument("out");q.add_argument("--total",type=float,required=True);q.add_argument("--in-duration",type=float,default=1);q.add_argument("--out-duration",type=float,default=1)
 a=p.parse_args();e=MediaEditor();m=MotionDesign(e)
 try:
  if a.cmd=="probe": print(e.probe(a.src))
  elif a.cmd=="trim": print(e.trim(a.src,a.out,a.start,a.duration))
  elif a.cmd=="extract-audio": print(e.extract_audio(a.src,a.out))
  elif a.cmd=="mix-audio": print(e.mix_audio(a.src,a.audio,a.out,a.volume))
  elif a.cmd=="motion-title": print(m.title(a.src,a.out,a.text,a.start,a.duration,a.color,a.size,a.fontfile))
  elif a.cmd=="fade": print(m.fade(a.src,a.out,a.total,a.in_duration,a.out_duration))
  return 0
 except MediaError as x: p.exit(2,f"Erreur: {x}\n")
if __name__=="__main__": raise SystemExit(main())
