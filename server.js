
const express = require("express");
const multer = require("multer");
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 10000;

app.use(express.json({ limit: "1mb" }));

const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1
  }
});

// Autenticação do THUNDER IA
function requireToken(req, res, next) {
  const token = process.env.THUNDER_API_TOKEN;

  if (!token) {
    return res.status(503).json({
      error: "Servidor ainda não configurado"
    });
  }

  const authorization = req.headers.authorization;

  if (authorization !== `Bearer ${token}`) {
    return res.status(401).json({
      error: "Acesso não autorizado"
    });
  }

  next();
}

// Página inicial
app.get("/", (req, res) => {
  res.send("THUNDER IA está online!");
});

// Verificação de saúde
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Versão do FFmpeg
app.get("/ffmpeg-version", (req, res) => {
  execFile("ffmpeg", ["-version"], (error, stdout) => {
    if (error) {
      return res.status(500).json({
        error: "FFmpeg não encontrado"
      });
    }

    res.type("text").send(stdout);
  });
});

// Teste de renderização protegido
app.get("/render-test", requireToken, (req, res) => {
  const output = path.join(
    os.tmpdir(),
    crypto.randomUUID() + ".mp4"
  );

  execFile("ffmpeg", [
    "-y",
    "-filter_threads", "1",
    "-threads", "1",
    "-f", "lavfi",
    "-i", "testsrc=size=360x640:rate=15",
    "-frames:v", "30",
    "-c:v", "libx264",
    "-preset", "ultrafast",
    "-crf", "30",
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    output
  ], (error) => {
    if (error) {
      return res.status(500).json({
        error: "Falha na renderização"
      });
    }

    res.download(output, "thunder-test.mp4", () => {
      fs.unlink(output, () => {});
    });
  });
});

// Edição de imagem protegida
app.post(
  "/edit-image",
  requireToken,
  upload.single("image"),
  (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        error: "Envia uma imagem"
      });
    }

    const validTypes = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!validTypes.includes(req.file.mimetype)) {
      fs.unlink(req.file.path, () => {});

      return res.status(400).json({
        error: "Formato de imagem inválido"
      });
    }

    const input = req.file.path;

    const output = path.join(
      os.tmpdir(),
      crypto.randomUUID() + ".mp4"
    );

    execFile("ffmpeg", [
      "-y",
      "-filter_threads", "1",
      "-threads", "1",
      "-loop", "1",
      "-framerate", "15",
      "-i", input,
      "-vf",
      "scale=360:640:force_original_aspect_ratio=increase,crop=360:640,zoompan=z='min(zoom+0.001,1.08)':d=1:s=360x640:fps=15,format=yuv420p",
      "-frames:v", "75",
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "30",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      output
    ], (error) => {
      fs.unlink(input, () => {});

      if (error) {
        return res.status(500).json({
          error: "Falha na renderização"
        });
      }

      res.download(output, "thunder-edit.mp4", () => {
        fs.unlink(output, () => {});
      });
    });
  }
);

// Erros de upload
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      error: "Erro no envio do ficheiro"
    });
  }

  console.error("Erro no servidor:", error.message);

  res.status(500).json({
    error: "Erro interno do servidor"
  });
});

app.listen(PORT, () => {
  console.log(
    `THUNDER IA server running on port ${PORT}`
  );
});
