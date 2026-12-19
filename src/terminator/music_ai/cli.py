"""Interface CLI du studio MUSIC AI."""
import argparse
from .engine import MusicEngine, MusicGenerationError
from .prompts import build_music_prompt, MUSIC_STYLES

def main(argv=None):
    parser = argparse.ArgumentParser(prog="terminator-music")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prompt")
    p.add_argument("text")
    p.add_argument("--style", choices=sorted(MUSIC_STYLES), default="afro_malien")
    g = sub.add_parser("generate")
    g.add_argument("--prompt", required=True)
    g.add_argument("--output", required=True)
    g.add_argument("--duration", type=int, default=12)
    g.add_argument("--model", default="facebook/musicgen-small")
    g.add_argument("--device", choices=["cpu", "cuda", "mps"], default="cpu")
    args = parser.parse_args(argv)
    try:
        if args.command == "prompt":
            print(build_music_prompt(args.text, args.style).prompt)
        else:
            result = MusicEngine(args.model, args.device).generate(args.prompt, args.output, args.duration)
            print(f"Musique enregistrée : {result}")
        return 0
    except (ValueError, OSError, MusicGenerationError) as exc:
        print(f"Erreur : {exc}")
        return 2

if __name__ == "__main__":
    raise SystemExit(main())
