import tempfile,unittest
from pathlib import Path
from unittest.mock import patch,MagicMock
from terminator.media_studio.editor import MediaEditor,MediaError
from terminator.media_studio.motion import MotionDesign
class T(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.src=Path(self.tmp.name)/"a.mp4";self.src.write_bytes(b"x");self.e=MediaEditor();self.m=MotionDesign(self.e)
 def test_missing(self):
  with self.assertRaises(MediaError): self.e.probe(Path(self.tmp.name)/"missing.mp4")
 def test_duration(self):
  with self.assertRaises(MediaError): self.e.trim(self.src,"x.mp4",0,0)
 def test_extension(self):
  with self.assertRaises(MediaError): self.e.output("x.exe",self.e.VIDEO_EXTS)
 def test_bad_title(self):
  with self.assertRaises(MediaError): self.m.title(self.src,"x.mp4","",0,3)
 def test_bad_color(self):
  with self.assertRaises(MediaError): self.m.title(self.src,"x.mp4","Titre",color="red")
 def test_bad_fade(self):
  with self.assertRaises(MediaError): self.m.fade(self.src,"x.mp4",2,2,2)
 @patch("terminator.media_studio.editor.shutil.which",return_value="/usr/bin/ffmpeg")
 @patch("terminator.media_studio.editor.subprocess.run")
 def test_motion_call(self,run,which):
  run.return_value=MagicMock(returncode=0,stdout="",stderr="")
  self.m.title(self.src,Path(self.tmp.name)/"out.mp4","TERMINATOR")
  self.assertIn("-vf",run.call_args.args[0])
if __name__=="__main__":unittest.main()
