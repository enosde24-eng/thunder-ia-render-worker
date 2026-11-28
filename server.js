
const express = require("express");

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

const PORT = process.env.PORT || 10000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`THUNDER IA server running on port ${PORT}`);
});
