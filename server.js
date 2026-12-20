const express = require("express");
const multer = require("multer");
const { execFile, spawn } = require("child_process");
const fs = require("fs");
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 10000;
const MAX_CONCURRENT = Math.max(1, Number(process.env.MAX_CONCURRENT || 1));
const OUTPUT_DIR = path.join(os.tmpdir(), "thunder-output");
const FILE_TTL_MS = 6 * 60 * 60 * 1000; // vídeos ficam disponíveis 6 horas
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
const ALLOWED_SOURCES = /^https:\/\/(cdn\.pixabay\.com|videos\.pexels\.com|player\.vimeo\.com)\//;

app.set("trust proxy", true);
app.use(express.json({ limit: "1mb" }));

const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1
  }
});

// Autenticação do THUNDER IA (comparação em tempo constante)
function requireToken(req, res, next) {
  const token = process.env.THUNDER_API_TOKEN;

  if (!token) {
    return res.status(503).json({
      error: "Servidor ainda não configurado"
    });
  }

  const got = Buffer.from(req.headers.authorization || "");
  const want = Buffer.from(`Bearer ${token}`);

  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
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

// ---------------------------------------------------------------
// Trabalhos de renderização (contrato da app THUNDER IA)
// ---------------------------------------------------------------
const jobs = new Map(); // id → { state, stage, progress?, url?, thumbnail?, error? }
const queue = [];
let running = 0;

function publicBase(req) {
  const fixed = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (fixed) return fixed.replace(/\/$/, "");
  return `${req.protocol}://${req.get("host")}`;
}

function validateJob(job) {
  if (!job || !Array.isArray(job.clips) || job.clips.length === 0 || job.clips.length > 40) return "clips inválidos";
  const out = job.output || {};
  if (![720, 1080, 2160].includes(out.width) || ![1280, 1920, 3840].includes(out.height)) return "resolução inválida";
  if (!(out.fps > 0 && out.fps <= 60)) return "fps inválido";
  if (!(out.duration > 0 && out.duration <= 180)) return "duração inválida";
  for (const c of job.clips) {
    if (typeof c.src !== "string" || !ALLOWED_SOURCES.test(c.src)) return "fonte não autorizada";
    if (typeof c.filter !== "string" || c.filter.length > 4000) return "filtro inválido";
    if (!(c.length > 0 && c.length <= 60)) return "duração de cena inválida";
    if (c.transition && (typeof c.transition.type !== "string" || !/^[a-z]+$/.test(c.transition.type) || !(c.transition.duration > 0 && c.transition.duration < c.length))) return "transição inválida";
  }
  if (job.soundtrackUrl != null && (typeof job.soundtrackUrl !== "string" || !/^https:\/\//.test(job.soundtrackUrl))) return "música inválida";
  return null;
}

app.post("/jobs", requireToken, (req, res) => {
  const job = req.body;
  const problem = validateJob(job);
  if (problem) return res.status(400).json({ error: problem });

  const id = crypto.randomUUID();
  jobs.set(id, { state: "queued", stage: "Na fila" });
  queue.push({ id, job, base: publicBase(req) });
  pump();
  res.status(202).json({ id });
});

app.get("/jobs/:id", requireToken, (req, res) => {
  const j = jobs.get(req.params.id);
  if (!j) return res.status(404).json({ error: "Trabalho não encontrado" });
  res.json(j);
});

// Ficheiros finais: o ID é um UUID aleatório, impossível de adivinhar.
app.get("/files/:id/:name", (req, res) => {
  const { id, name } = req.params;
  if (!/^[0-9a-f-]{36}$/.test(id) || !["out.mp4", "thumb.jpg"].includes(name)) {
    return res.status(404).json({ error: "Ficheiro não encontrado" });
  }
  const file = path.join(OUTPUT_DIR, id, name);
  if (!fs.existsSync(file)) return res.status(404).json({ error: "Ficheiro não encontrado" });
  res.sendFile(file);
});

function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const { id, job, base } = queue.shift();
    running++;
    render(id, job, base)
      .catch((e) => {
        console.error(`Trabalho ${id} falhou:`, String(e && e.message ? e.message : e).slice(0, 500));
        jobs.set(id, { state: "failed", stage: "Falhou", error: "A renderização falhou no servidor" });
      })
      .finally(() => {
        running--;
        pump();
      });
  }
}

function ffmpeg(args) {
  return new Promise((ok, fail) => {
    const p = spawn("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args]);
    let err = "";
    p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    p.on("error", fail);
    p.on("close", (code) => (code === 0 ? ok() : fail(new Error(err.slice(-500)))));
  });
}

async function download(url, file) {
  const r = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(`download ${r.status}`);
  const size = Number(r.headers.get("content-length") || 0);
  if (size > MAX_DOWNLOAD_BYTES) throw new Error("ficheiro de origem demasiado grande");
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error("ficheiro de origem demasiado grande");
  await fsp.writeFile(file, buf);
}

async function render(id, job, base) {
  const work = path.join(os.tmpdir(), `thunder-job-${id}`);
  const outDir = path.join(OUTPUT_DIR, id);
  await fsp.mkdir(work, { recursive: true });
  await fsp.mkdir(outDir, { recursive: true });

  try {
    const { width, fps, duration } = job.output;
    const preset = width >= 2160 ? "veryfast" : "ultrafast";
    const n = job.clips.length;

    // 1) descarregar e aplicar os filtros de cada cena
    for (let i = 0; i < n; i++) {
      const c = job.clips[i];
      jobs.set(id, { state: "rendering", stage: `A renderizar cena ${i + 1} de ${n}`, progress: Math.round((i / (n + 1)) * 100) });
      await download(c.src, path.join(work, `src${i}.mp4`));
      await ffmpeg([
        "-i", path.join(work, `src${i}.mp4`),
        "-filter_complex", `[0:v]${c.filter}[v]`, "-map", "[v]", "-an",
        "-t", String(c.length + (c.transition ? c.transition.duration : 0)),
        "-r", String(fps), "-threads", "1",
        "-c:v", "libx264", "-preset", preset, "-crf", "20",
        path.join(work, `clip${i}.mp4`)
      ]);
      await fsp.rm(path.join(work, `src${i}.mp4`), { force: true });
    }

    // 2) juntar as cenas com transições (xfade)
    jobs.set(id, { state: "rendering", stage: "A juntar cenas e transições", progress: Math.round((n / (n + 1)) * 100) });
    const inputs = job.clips.flatMap((_, i) => ["-i", path.join(work, `clip${i}.mp4`)]);
    let graph = "";
    let last = "[0:v]";
    let t = job.clips[0].length;
    for (let i = 1; i < n; i++) {
      const tr = job.clips[i - 1].transition;
      const out = i === n - 1 ? "[vout]" : `[x${i}]`;
      graph += tr
        ? `${last}[${i}:v]xfade=transition=${tr.type}:duration=${tr.duration}:offset=${(t - tr.duration).toFixed(3)}${out};`
        : `${last}[${i}:v]xfade=transition=fade:duration=0.001:offset=${t.toFixed(3)}${out};`;
      last = out;
      t += job.clips[i].length;
    }
    const args = n === 1
      ? ["-i", path.join(work, "clip0.mp4"), "-map", "0:v"]
      : [...inputs, "-filter_complex", graph.slice(0, -1), "-map", "[vout]"];

    // 3) música (opcional)
    if (job.soundtrackUrl) {
      await download(job.soundtrackUrl, path.join(work, "music.mp3"));
      args.push("-i", path.join(work, "music.mp3"), "-map", `${n}:a`,
        "-af", `afade=t=out:st=${Math.max(0, duration - 1)}:d=1`, "-c:a", "aac", "-shortest");
    }

    const video = path.join(outDir, "out.mp4");
    await ffmpeg([...args, "-t", String(duration), "-threads", "1",
      "-c:v", "libx264", "-preset", preset, "-crf", "22",
      "-pix_fmt", "yuv420p", "-movflags", "+faststart", video]);
    await ffmpeg(["-ss", "1", "-i", video, "-frames:v", "1", "-vf", "scale=480:-2", path.join(outDir, "thumb.jpg")])
      .catch(() => ffmpeg(["-i", video, "-frames:v", "1", "-vf", "scale=480:-2", path.join(outDir, "thumb.jpg")]));

    jobs.set(id, {
      state: "done",
      stage: "Concluído",
      progress: 100,
      url: `${base}/files/${id}/out.mp4`,
      thumbnail: `${base}/files/${id}/thumb.jpg`
    });
    setTimeout(() => {
      fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
      jobs.delete(id);
    }, FILE_TTL_MS).unref();
  } catch (e) {
    await fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

// Erros de upload e JSON inválido
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({
      error: "Erro no envio do ficheiro"
    });
  }

  if (error && error.type === "entity.parse.failed") {
    return res.status(400).json({ error: "JSON inválido" });
  }

  console.error("Erro no servidor:", error.message);

  res.status(500).json({
    error: "Erro interno do servidor"
  });
});

// Rotas inexistentes respondem em JSON
app.use((req, res) => {
  res.status(404).json({ error: "Rota não encontrada" });
});

app.listen(PORT, () => {
  console.log(
    `THUNDER IA server running on port ${PORT}`
  );
});
