
const express = require("express");
const { execFile } = require("child_process");

const app = express();
app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    name: "THUNDER IA Render Worker",
    status: "online",
    engine: "FFmpeg",
    message: "Render server is running"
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

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`THUNDER IA server running on port ${PORT}`);
});
