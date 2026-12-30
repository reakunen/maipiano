"""Extract audio from an authorized local video export for local, private or catalog use."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from yt_dlp import YoutubeDL
from yt_dlp.extractor.youtube import YoutubeIE
from yt_dlp.postprocessor import FFmpegExtractAudioPP
from yt_dlp.utils import ExtractorError, PostProcessingError


def duration(path):
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-protocol_whitelist", "file", "-show_entries",
         "format=duration", "-of", "json", str(path)],
        capture_output=True, check=True, timeout=30, text=True,
    )
    return float(json.loads(probe.stdout)["format"]["duration"])


def extract(source, folder):
    # yt-dlp can rename its input during post-processing. Work on a private copy.
    ext = source.suffix.lower().lstrip(".")
    if not source.is_file() or ext not in {"mp4", "webm", "mov", "mkv", "m4v"}:
        raise ValueError("Choose a local MP4, WebM, MOV, MKV or M4V video.")
    if not 0 < source.stat().st_size <= 100 * 1024 * 1024:
        raise ValueError("Choose a video up to 100 MB.")
    video = folder / ("source." + ext)
    shutil.copyfile(source, video)
    if not 0 < duration(video) <= 600.1:
        raise ValueError("Choose a video up to ten minutes long.")
    with YoutubeDL({"quiet": True, "cachedir": False, "postprocessor_args": {
        "extractaudio+ffmpeg_i": ["-protocol_whitelist", "file"],
        "extractaudio+ffmpeg_o": ["-map_metadata", "-1", "-ac", "2"],
    }}) as ydl:
        processor = FFmpegExtractAudioPP(ydl, preferredcodec="mp3", preferredquality="192")
        _, info = processor.run({"filepath": str(video), "ext": ext, "vcodec": "video", "acodec": "audio"})
    audio = Path(info["filepath"])
    if audio.suffix != ".mp3" or not 0 < audio.stat().st_size <= 30 * 1024 * 1024 or not 0 < duration(audio) <= 600.1:
        raise ValueError("The exported audio exceeds the import limits.")
    return audio


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Original video or YouTube Studio export")
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--output", type=Path, help="Write a local MP3 without contacting AWS")
    target.add_argument("--owner", help="Stable MaiPiano owner ID for private import")
    target.add_argument("--publish-for-download", action="store_true",
                        help="Make this recording available for anyone to download and transcribe")
    parser.add_argument("--video", help="YouTube link or 11-character video ID for matching")
    parser.add_argument("--bucket", help="Private MaiPiano S3 bucket")
    args = parser.parse_args()
    if args.owner is not None or args.publish_for_download:
        if args.owner is not None and not re.fullmatch("[a-f0-9]{64}", args.owner):
            parser.error("Supply a valid private owner ID.")
        if not args.bucket:
            parser.error("Supply the private bucket.")
        try:
            # extract_id parses the reference locally, without requesting the page.
            video_id = YoutubeIE.extract_id(args.video or "")
        except ExtractorError:
            parser.error("Supply a valid YouTube video link or ID.")
    elif args.bucket or args.video or args.output.suffix.lower() != ".mp3":
        parser.error("Local extraction requires only a new .mp3 output path.")
    with tempfile.TemporaryDirectory() as folder:
        audio = extract(args.source, Path(folder))
        if args.output:
            with args.output.open("xb") as dest, audio.open("rb") as src:
                shutil.copyfileobj(src, dest)
            return
        digest = hashlib.sha256(video_id.encode("ascii")).hexdigest()
        destination = "catalog" if args.publish_for_download else args.owner
        key = f"app/users/{destination}/audio/youtube/{digest}.mp3"
        subprocess.run([
            "aws", "--profile", "maipiano", "--region", "us-west-2", "s3api", "put-object",
            "--bucket", args.bucket, "--key", key, "--body", str(audio), "--if-none-match", "*",
            "--content-type", "audio/mpeg", "--cache-control", "private, no-store",
        ], check=True, stdout=subprocess.DEVNULL, timeout=120)
        print("Published for download." if args.publish_for_download else "Private recording linked.")


if __name__ == "__main__":
    try:
        main()
    except FileExistsError:
        raise SystemExit("The output file already exists. Choose a new path.")
    except (ValueError, PostProcessingError, subprocess.SubprocessError, OSError) as error:
        raise SystemExit(f"Import failed. {error}")
