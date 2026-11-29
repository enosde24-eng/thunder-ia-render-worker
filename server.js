
const express = require("express");
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const app = express();
app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    name: "THUNDER IA Render Worker",
    status: "online",
    engine: "FFmpeg"
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/ffmpeg-version", (req, res) => {
  execFile("ffmpeg", ["-version"], (error, stdout) => {
    if (error) {
      return res.status(500).json({
        status: "error",
        message: "FFmpeg não encontrado"
      });
    }

    res.json({
      status: "ok",
      version: stdout.split("\n")[0]
    });
  });
});

// Vídeo de teste: 5 segundos, vertical
app.post("/render-test", (req, res) => {
  const filename = crypto.randomUUID() + ".mp4";
  const output = path.join(os.tmpdir(), filename);

  const args = [
    "-f", "lavfi",
    "-i", "color=c=black:s=720x1280:r=30:d=5",
    "-an",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "-y",
    output
  ];

  execFile("ffmpeg", args, (error) => {
    if (error) {
      return res.status(500).json({
        status: "error",
        message: "Falha ao renderizar vídeo"
      });
    }

    res.download(output, "thunder-test.mp4", () => {
      fs.unlink(output, () => {});
    });
  });
});

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`THUNDER IA server running on port ${PORT}`);
});
