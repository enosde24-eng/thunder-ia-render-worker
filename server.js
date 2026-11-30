const express = require("express");
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");

const app = express();
app.use(express.json({ limit: "1mb" }));

// Upload temporário de imagens
const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Formato não suportado. Usa JPG, PNG ou WEBP."));
    }
  }
});

// Página principal
app.get("/", (req, res) => {
  res.json({
    name: "THUNDER IA Render Worker",
    status: "online",
    engine: "FFmpeg",
    features: [
      "color-test",
      "dark-edit-test",
      "image-to-video"
    ]
  });
});

// Verificação do servidor
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Verificação do FFmpeg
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

// Teste colorido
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

// Teste Dark Edit
app.get("/edit-test", (req, res) => {
  createVideo(
    res,
    [
      "-f", "lavfi",
      "-i", "testsrc2=size=720x1280:rate=30:duration=5",
      "-vf",
      "eq=brightness=0.05:contrast=1.08:saturation=1.20,vignette=angle=PI/6",
      "-an",
      "-c:v", "libx264",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart"
    ],
    "thunder-dark-edit.mp4"
  );
});

// Receber uma imagem e transformá-la em vídeo
app.post("/edit-image", upload.single("image"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({
      status: "error",
      message: "Envia uma imagem no campo 'image'."
    });
  }

  const input = req.file.path;
  const output = path.join(os.tmpdir(), crypto.randomUUID() + ".mp4");

  const args = [
    "-loop", "1",
    "-i", input,
    "-vf",
    "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,zoompan=z='min(zoom+0.0015,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=150:s=720x1280:fps=30,eq=brightness=0.05:contrast=1.08:saturation=1.20,vignette=angle=PI/6",
    "-t", "5",
    "-an",
    "-c:v", "libx264",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "-y",
    output
  ];

  execFile("ffmpeg", args, { timeout: 120000 }, (error, stdout, stderr) => {
    // Apagar imagem temporária
    fs.unlink(input, () => {});

    if (error) {
      console.error("Erro FFmpeg:", stderr || error.message);
      fs.unlink(output, () => {});

      if (!res.headersSent) {
        return res.status(500).json({
          status: "error",
          message: "Não foi possível criar o vídeo."
        });
      }

      return;
    }

    res.download(output, "thunder-edit.mp4", (downloadError) => {
      fs.unlink(output, () => {});

      if (downloadError) {
        console.error("Erro no download:", downloadError.message);
      }
    });
  });
});

// Função de renderização dos testes
function createVideo(res, args, downloadName) {
  const output = path.join(os.tmpdir(), crypto.randomUUID() + ".mp4");

  args.push("-y", output);

  execFile("ffmpeg", args, { timeout: 60000 }, (error, stdout, stderr) => {
    if (error) {
      console.error("FFmpeg falhou:", stderr || error.message);
      fs.unlink(output, () => {});

      if (!res.headersSent) {
        return res.status(500).json({
          status: "error",
          message: "Falha na renderização."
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
  });
}

// Erros de upload
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      status: "error",
      message: "Imagem demasiado grande ou upload inválido."
    });
  }

  if (err) {
    return res.status(400).json({
      status: "error",
      message: err.message || "Erro no upload."
    });
  }

  next();
});

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`THUNDER IA server running on port ${PORT}`);
});
