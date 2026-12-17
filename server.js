
const express = require("express");
const multer = require("multer");
const { execFile } = require("child_process");
const { promisify } = require("util");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const app = express();
const run = promisify(execFile);

const PORT = process.env.PORT || 10000;
const API_TOKEN = process.env.THUNDER_API_TOKEN;

app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));

// Verifica o token de acesso
function requireToken(req, res, next) {
  if (!API_TOKEN) {
    return res.status(503).json({
      error: "Servidor sem token configurado."
    });
  }

  const supplied = req.headers["x-thunder-token"];

  if (
    typeof supplied !== "string" ||
    supplied.length !== API_TOKEN.length ||
    !crypto.timingSafeEqual(
      Buffer.from(supplied),
      Buffer.from(API_TOKEN)
    )
  ) {
    return res.status(401).json({
      error: "Acesso não autorizado."
    });
  }

  next();
}

// Limite básico de pedidos por IP
const requests = new Map();

function rateLimit(req, res, next) {
  const ip = req.ip;
  const now = Date.now();
  const windowMs = 60 * 1000;
  const maxRequests = 10;

  let entry = requests.get(ip);

  if (!entry || now - entry.start > windowMs) {
    entry = { start: now, count: 0 };
  }

  entry.count++;
  requests.set(ip, entry);

  if (entry.count > maxRequests) {
    return res.status(429).json({
      error: "Muitos pedidos. Tenta novamente mais tarde."
    });
  }

  next();
}

// Upload em memória, limitado a 8 MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1,
    fields: 0
  },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/jpeg",
      "image/png",
      "image/webp"
    ];

    if (!allowed.includes(file.mimetype)) {
      return cb(new Error("Formato de imagem não permitido."));
    }

    cb(null, true);
  }
});

// Verifica o conteúdo real da imagem
function validImage(buffer) {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) return "jpg";

  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    )
  ) return "png";

  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) return "webp";

  return null;
}

// Página inicial
app.get("/", (req, res) => {
  res.json({
    name: "THUNDER IA",
    status: "online",
    message: "Servidor de renderização ativo."
  });
});

// Verificação de saúde
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Versão do FFmpeg
app.get("/ffmpeg-version", requireToken, async (req, res) => {
  try {
    const result = await run("ffmpeg", ["-version"], {
      timeout: 10000
    });

    res.type("text/plain").send(result.stdout);
  } catch (error) {
    res.status(500).json({
      error: "Não foi possível verificar o FFmpeg."
    });
  }
});

// Transformar imagem em vídeo
app.post(
  "/edit-image",
  requireToken,
  rateLimit,
  upload.single("image"),
  async (req, res) => {
    let tempDir;

    try {
      if (!req.file) {
        return res.status(400).json({
          error: "Envia uma imagem no campo image."
        });
      }

      const extension = validImage(req.file.buffer);

      if (!extension) {
        return res.status(400).json({
          error: "O conteúdo enviado não é uma imagem válida."
        });
      }

      tempDir = await fs.promises.mkdtemp(
        path.join(os.tmpdir(), "thunder-")
      );

      const inputPath = path.join(
        tempDir,
        `input.${extension}`
      );

      const outputPath = path.join(
        tempDir,
        "thunder-edit.mp4"
      );

      await fs.promises.writeFile(
        inputPath,
        req.file.buffer
      );

      const filter = [
        "scale=720:1280:force_original_aspect_ratio=increase",
        "crop=720:1280",
        "zoompan=z='min(zoom+0.0015,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=150:s=720x1280:fps=30",
        "eq=brightness=0.05:contrast=1.08:saturation=1.20",
        "vignette=angle=PI/6",
        "format=yuv420p"
      ].join(",");

      await run("ffmpeg", [
        "-y",
        "-loop", "1",
        "-i", inputPath,
        "-vf", filter,
        "-t", "5",
        "-r", "30",
        "-an",
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "23",
        "-movflags", "+faststart",
        outputPath
      ], {
        timeout: 120000,
        maxBuffer: 5 * 1024 * 1024
      });

      res.download(
        outputPath,
        "thunder-edit.mp4",
        async (error) => {
          if (tempDir) {
            await fs.promises.rm(tempDir, {
              recursive: true,
              force: true
            }).catch(() => {});
          }

          if (error && !res.headersSent) {
            res.status(500).json({
              error: "Falha ao enviar o vídeo."
            });
          }
        }
      );

    } catch (error) {
      console.error("Erro de renderização:", error.message);

      if (tempDir) {
        await fs.promises.rm(tempDir, {
          recursive: true,
          force: true
        }).catch(() => {});
      }

      if (!res.headersSent) {
        res.status(500).json({
          error: "Falha na renderização do vídeo."
        });
      }
    }
  }
);

// Erros de upload
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      error: "Erro no upload.",
      details: error.code
    });
  }

  if (error) {
    return res.status(400).json({
      error: error.message
    });
  }

  next();
});

app.listen(PORT, () => {
  console.log(`THUNDER IA running on port ${PORT}`);
});
