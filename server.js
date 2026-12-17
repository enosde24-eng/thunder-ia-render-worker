const express = require("express");
const multer = require("multer");
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 10000;

const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 8 * 1024 * 1024 }
});

app.get("/", (req, res) => {
  res.send("THUNDER IA está online!");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/ffmpeg-version", (req, res) => {
  execFile("ffmpeg", ["-version"], (error, stdout) => {
    if (error) return res.status(500).json({ error: "FFmpeg não encontrado" });
    res.type("text").send(stdout);
  });
});

app.get("/render-test", (req, res) => {
  const output = path.join(os.tmpdir(), crypto.randomUUID() + ".mp4");

  execFile("ffmpeg", [
    "-y",
    "-f", "lavfi",
    "-i", "testsrc=size=720x1280:rate=30",
    "-t", "5",
    "-pix_fmt", "yuv420p",
    output
  ], (error) => {
    if (error) return res.status(500).send("Falha na renderização");

    res.download(output, "thunder-test.mp4", () => {
      fs.unlink(output, () => {});
    });
  });
});

app.post("/edit-image", upload.single("image"), (req, res) => {
  const token = process.env.THUNDER_API_TOKEN;

  if (!token) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(503).json({ error: "Servidor ainda não configurado" });
  }

  if (req.headers.authorization !== `Bearer ${token}`) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(401).json({ error: "Acesso não autorizado" });
  }

  if (!req.file) {
    return res.status(400).json({ error: "Envia uma imagem" });
  }

  const input = req.file.path;
  const output = path.join(os.tmpdir(), crypto.randomUUID() + ".mp4");

  const valid = ["image/jpeg", "image/png", "image/webp"];

  if (!valid.includes(req.file.mimetype)) {
    fs.unlink(input, () => {});
    return res.status(400).json({ error: "Formato de imagem inválido" });
  }

  execFile("ffmpeg", [
    "-y",
    "-loop", "1",
    "-i", input,
    "-vf",
    "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,zoompan=z='min(zoom+0.0015,1.15)':d=150:s=720x1280:fps=30,eq=contrast=1.15:saturation=1.2",
    "-t", "5",
    "-pix_fmt", "yuv420p",
    "-c:v", "libx264",
    "-preset", "ultrafast",
    output
  ], (error) => {
    fs.unlink(input, () => {});

    if (error) {
      return res.status(500).json({ error: "Falha na renderização" });
    }

    res.download(output, "thunder-edit.mp4", () => {
      fs.unlink(output, () => {});
    });
  });
});

app.listen(PORT, () => {
  console.log(`THUNDER IA server running on port ${PORT}`);
});
