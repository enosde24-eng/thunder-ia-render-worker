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
    engine: "FFmpeg",
    features: ["color-test", "dark-edit-test"]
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

// Teste colorido original
app.get("/render-test", (req, res) => {
  createVideo(
    res,
    [
      "-f", "lavfi",
      "-i", "testsrc2=size=720x1280:rate=30:duration=5",
      "-an",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart"
    ],
    "thunder-test.mp4"
  );
});

// Teste de efeito cinematográfico escuro
app.get("/edit-test", (req, res) => {
  createVideo(
    res,
    [
      "-f", "lavfi",
      "-i", "testsrc2=size=720x1280:rate=30:duration=5",
      "-vf",
      "eq=brightness=-0.10:contrast=1.20:saturation=1.10,vignette=angle=PI/4",
      "-an",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart"
    ],
    "thunder-dark-edit.mp4"
  );
});

// Função de renderização
function createVideo(res, args, downloadName) {
  const filename = crypto.randomUUID() + ".mp4";
  const output = path.join(os.tmpdir(), filename);

  args.push("-y", output);

  execFile(
    "ffmpeg",
    args,
    { timeout: 60000 },
    (error, stdout, stderr) => {
      if (error) {
        console.error("FFmpeg falhou:", error.message);
        console.error("Detalhes:", stderr);

        if (!res.headersSent) {
          return res.status(500).json({
            status: "error",
            message: "Falha na renderização",
            details: stderr.slice(-1500)
          });
        }

        return;
      }

      res.download(output, downloadName, (downloadError) => {
        fs.unlink(output, () => {});

        if (downloadError) {
          console.error("Erro no download:", downloadError.message);
        }
      });
    }
  );
}

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`THUNDER IA server running on port ${PORT}`);
});
