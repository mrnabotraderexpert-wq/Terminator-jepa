import re
from pathlib import Path
from .editor import MediaEditor, MediaError
class MotionDesign:
 def __init__(self,editor=None): self.editor=editor or MediaEditor()
 def title(self,src,out,text,start=.5,duration=4,color="#FFFFFF",size=54,fontfile=None):
  if not text or len(text)>180 or "\n" in text or "\r" in text: raise MediaError("Texte invalide (1 à 180 caractères, une ligne).")
  if start<0 or duration<=0 or not 8<=size<=180: raise MediaError("Paramètres d'animation invalides.")
  if not re.fullmatch(r"#[0-9A-Fa-f]{6}",color): raise MediaError("Couleur attendue au format #RRGGBB.")
  s=self.editor.source(src); d=self.editor.output(out,self.editor.VIDEO_EXTS)
  t=text.replace("\\",r"\\").replace(":",r"\\:").replace("'",r"\\'").replace("%",r"\\%").replace(",",r"\\,")
  alpha=f"if(lt(t\\,{start+0.7}\\)\\,max(0\\,(t-{start})/0.7)\\,if(lt(t\\,{start+duration-0.7}\\)\\,1\\,max(0\\,({start+duration}-t)/0.7)))"
  y=f"h/2-text_h/2+35*(1-min(max((t-{start})/0.7\\,0)\\,1))"
  draw=f"drawtext=text='{t}':fontcolor=0x{color[1:]}:fontsize={size}:x=(w-text_w)/2:y={y}:alpha='{alpha}':enable='between(t,{start},{start+duration})'"
  if fontfile: draw=f"drawtext=fontfile='{self.editor.source(fontfile)}':"+draw.split(":",1)[1]
  self.editor.run([self.editor.binary(self.editor.ffmpeg),"-y","-i",str(s),"-vf",draw,"-c:a","copy",str(d)]); return d
 def fade(self,src,out,total,fade_in=1,fade_out=1):
  if total<=0 or min(fade_in,fade_out)<0 or fade_in+fade_out>total: raise MediaError("Durées de fondu invalides.")
  s=self.editor.source(src); d=self.editor.output(out,self.editor.VIDEO_EXTS)
  vf=f"fade=t=in:st=0:d={fade_in},fade=t=out:st={total-fade_out}:d={fade_out}"
  self.editor.run([self.editor.binary(self.editor.ffmpeg),"-y","-i",str(s),"-vf",vf,"-c:a","copy",str(d)]); return d
