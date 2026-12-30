import { NextRequest, NextResponse } from "next/server";
import { create as createYoutubeDl } from "youtube-dl-exec";
import { randomUUID } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const FALLBACK_BIN_DIRS = ["/opt/homebrew/bin", "/usr/local/bin"];

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveBinary(name: string, envValue?: string, extraPaths: string[] = []): string {
  const pathCandidates = (process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, name));

  const candidates = [
    envValue,
    ...extraPaths,
    ...pathCandidates,
    ...FALLBACK_BIN_DIRS.map((dir) => path.join(dir, name)),
  ];

  for (const candidate of candidates) {
    if (candidate && isExecutable(candidate)) return candidate;
  }

  throw new Error(`${name} was not found. Install it with \`brew install yt-dlp ffmpeg\`.`);
}

function isYoutubeUrl(value: string): boolean {
  try {
    const { hostname } = new URL(value);
    return hostname === "youtu.be" || hostname === "youtube.com" || hostname.endsWith(".youtube.com");
  } catch {
    return false;
  }
}

function errorMessage(err: unknown): string {
  if (!err || typeof err !== "object") return "Failed to download";

  const details = err as { stderr?: unknown; message?: unknown; code?: unknown; path?: unknown };
  const stderr = typeof details.stderr === "string" ? details.stderr.trim() : "";
  if (stderr) return stderr;

  const message = typeof details.message === "string" ? details.message.trim() : "";
  if (message) return message;

  if (details.code === "ENOENT") {
    return `Could not start ${typeof details.path === "string" ? details.path : "yt-dlp"}.`;
  }

  return "Failed to download";
}

export async function POST(req: NextRequest) {
  const tempDir = path.join(os.tmpdir(), `yt-${randomUUID()}`);

  try {
    const body = await req.json();
    const url = typeof body?.url === "string" ? body.url.trim() : "";

    if (!url) {
      return NextResponse.json({ error: "URL is required" }, { status: 400 });
    }

    if (!isYoutubeUrl(url)) {
      return NextResponse.json({ error: "Invalid YouTube URL" }, { status: 400 });
    }

    const ytDlpPath = resolveBinary("yt-dlp", process.env.YT_DLP_PATH, [
      path.join(process.cwd(), "node_modules", "youtube-dl-exec", "bin", "yt-dlp"),
    ]);
    const ffmpegPath = resolveBinary("ffmpeg", process.env.FFMPEG_PATH);

    fs.mkdirSync(tempDir, { recursive: true });

    const youtubedl = createYoutubeDl(ytDlpPath);
    await youtubedl(url, {
      extractAudio: true,
      audioFormat: "mp3",
      audioQuality: 0,
      output: path.join(tempDir, "%(title)s.%(ext)s"),
      noPlaylist: true,
      restrictFilenames: true,
      ffmpegLocation: ffmpegPath,
      noWarnings: true,
    });

    const mp3File = fs.readdirSync(tempDir).find((file) => file.endsWith(".mp3"));
    if (!mp3File) {
      throw new Error("MP3 file was not created");
    }

    const fileBuffer = fs.readFileSync(path.join(tempDir, mp3File));

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Disposition": `attachment; filename="${mp3File}"`,
        "Content-Length": String(fileBuffer.length),
      },
    });
  } catch (err) {
    console.error("Download error:", err);
    return NextResponse.json({ error: errorMessage(err) }, { status: 500 });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
