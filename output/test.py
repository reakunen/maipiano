#!/usr/bin/env python3
import yt_dlp

URL = "https://www.youtube.com/watch?v=mzB1VGEGcSU"

ydl_opts = {
    "format": "bestaudio/best",
    "outtmpl": "%(title)s.%(ext)s",
    "postprocessors": [{
        "key": "FFmpegExtractAudio",
        "preferredcodec": "mp3",
        "preferredquality": "0",  # best quality
    }],
    "embedthumbnail": True,
    "addmetadata": True,
}

with yt_dlp.YoutubeDL(ydl_opts) as ydl:
    ydl.download([URL])