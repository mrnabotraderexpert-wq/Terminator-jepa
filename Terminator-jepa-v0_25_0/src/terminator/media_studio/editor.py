import json, shutil, subprocess
from pathlib import Path
class MediaError(RuntimeError): pass
class MediaEditor:
 VIDEO_EXTS={".mp4",".mkv",".mov",".webm"}; AUDIO_EXTS={".wav",".mp3",".m4a",".aac",".flac",".ogg"}
 def __init__(self,ffmpeg="ffmpeg",ffprobe="ffprobe"): self.ffmpeg,self.ffprobe=ffmpeg,ffprobe
 def binary(self,n):
  p=shutil.which(n)
  if not p: raise MediaError(f"Binaire introuvable: {n}; installe FFmpeg localement.")
  return p
 def source(self,p):
  p=Path(p).expanduser().resolve()
  if not p.is_file(): raise MediaError(f"Source introuvable: {p}")
  return p
 def output(self,p,exts):
  p=Path(p).expanduser().resolve()
  if p.suffix.lower() not in exts: raise MediaError("Extension de sortie non prise en charge.")
  p.parent.mkdir(parents=True,exist_ok=True); return p
 def run(self,args):
  x=subprocess.run(args,capture_output=True,text=True,check=False)
  if x.returncode: raise MediaError((x.stderr or x.stdout or "Erreur FFmpeg")[-2000:])
  return x
 def probe(self,src):
  x=self.run([self.binary(self.ffprobe),"-v","error","-show_format","-show_streams","-of","json",str(self.source(src))])
  try: return json.loads(x.stdout)
  except json.JSONDecodeError as e: raise MediaError("JSON ffprobe invalide") from e
 def trim(self,src,out,start,duration):
  if start<0 or duration<=0: raise MediaError("start >= 0 et duration > 0 requis")
  a,b=self.source(src),self.output(out,self.VIDEO_EXTS)
  self.run([self.binary(self.ffmpeg),"-y","-ss",str(start),"-i",str(a),"-t",str(duration),"-c","copy",str(b)]); return b
 def extract_audio(self,src,out):
  a,b=self.source(src),self.output(out,self.AUDIO_EXTS)
  self.run([self.binary(self.ffmpeg),"-y","-i",str(a),"-vn",str(b)]); return b
 def mix_audio(self,video,audio,out,volume=.25):
  if not 0<=volume<=2: raise MediaError("volume doit être entre 0 et 2")
  v,a,b=self.source(video),self.source(audio),self.output(out,self.VIDEO_EXTS)
  self.run([self.binary(self.ffmpeg),"-y","-i",str(v),"-i",str(a),"-filter_complex",f"[1:a]volume={volume}[music]","-map","0:v:0","-map","0:a?","-map","[music]","-c:v","copy","-c:a","aac","-shortest",str(b)]); return b
