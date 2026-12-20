import os
import random
import uuid
from collections import namedtuple

from .errors import Unsupported

Result = namedtuple("Result", "path ext model")


class CogVideoGenerator:
    kind = "video"

    def __init__(self):
        self.model_id = os.environ.get("TJ_VIDEO_MODEL", "THUDM/CogVideoX-2b")
        self.steps = int(os.environ.get("TJ_VIDEO_STEPS", "30"))
        self._pipe = None

    def _load(self):
        import torch
        from diffusers import CogVideoXPipeline
        pipe = CogVideoXPipeline.from_pretrained(self.model_id, torch_dtype=torch.float16)
        pipe.enable_model_cpu_offload()
        pipe.vae.enable_tiling()
        pipe.vae.enable_slicing()
        self._pipe = pipe

    def generate(self, job, ctx, workdir):
        import torch
        from diffusers.utils import export_to_video
        if self._pipe is None:
            ctx.progress(2)
            self._load()
        ctx.check()
        steps = self.steps

        def on_step(pipe, i, t, kw):
            ctx.check()
            ctx.progress(5 + 88 * (i + 1) / steps)
            return kw

        seed = random.randrange(2 ** 31)
        frames = self._pipe(prompt=job["prompt"], num_videos_per_prompt=1, num_inference_steps=steps, num_frames=49,
                            guidance_scale=6, generator=torch.Generator(device="cpu").manual_seed(seed),
                            callback_on_step_end=on_step).frames[0]
        ctx.check()
        path = os.path.join(workdir, f"{uuid.uuid4().hex}.mp4")
        export_to_video(frames, path, fps=8)
        return Result(path, "mp4", self.model_id)


class MusicGenGenerator:
    kind = "music"

    def __init__(self):
        self.model_id = os.environ.get("TJ_MUSIC_MODEL", "facebook/musicgen-small")
        self._model = self._proc = None

    def _load(self):
        import torch
        from transformers import AutoProcessor, MusicgenForConditionalGeneration
        self._proc = AutoProcessor.from_pretrained(self.model_id)
        self._model = MusicgenForConditionalGeneration.from_pretrained(self.model_id).to("cuda" if torch.cuda.is_available() else "cpu")

    def generate(self, job, ctx, workdir):
        import numpy as np
        from scipy.io import wavfile
        if self._model is None:
            ctx.progress(5)
            self._load()
        ctx.check()
        try:
            seconds = int((job.get("params") or {}).get("seconds", 15))
        except (TypeError, ValueError):
            seconds = 15
        seconds = max(5, min(seconds, 30))
        ctx.progress(20)
        dev = next(self._model.parameters()).device
        inputs = self._proc(text=[job["prompt"]], padding=True, return_tensors="pt").to(dev)
        audio = self._model.generate(**inputs, do_sample=True, guidance_scale=3, max_new_tokens=int(seconds * 50))
        ctx.check()
        data = audio[0, 0].detach().cpu().numpy()
        pcm = (np.clip(data, -1.0, 1.0) * 32767).astype("int16")
        path = os.path.join(workdir, f"{uuid.uuid4().hex}.wav")
        wavfile.write(path, self._model.config.audio_encoder.sampling_rate, pcm)
        return Result(path, "wav", self.model_id)


def build_generators(kinds):
    table = {"video": CogVideoGenerator, "music": MusicGenGenerator}
    out = {}
    for k in kinds:
        if k not in table:
            raise Unsupported(k)
        out[k] = table[k]()
    return out
