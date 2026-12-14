const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { generateAssistantReply } = require("./ai");

const publicDir = path.join(__dirname, "..", "public");
const defaultDataDir = path.join(__dirname, "..", "data");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function createApp({ dataDir = defaultDataDir, geminiApiKey, fetchImpl } = {}) {
  const stateFile = path.join(dataDir, "state.json");
  const accountsFile = path.join(dataDir, "accounts.json");
  const app = express();

  app.use(express.json({ limit: "5mb" }));

  app.get("/api/health", (req, res) => res.json({ status: "ok" }));
  app.get("/api/state", (req, res) => res.json(readJson(stateFile)));

  app.put("/api/state", (req, res) => {
    if (!req.body || !Array.isArray(req.body.users) || !Array.isArray(req.body.demands)) {
      return res.status(400).json({ error: "Invalid EcoMarket state." });
    }
    writeJson(stateFile, req.body);
    const userIds = new Set(req.body.users.map((user) => user.id));
    writeJson(accountsFile, readJson(accountsFile).filter((account) => userIds.has(account.userId)));
    return res.json({ saved: true });
  });

  app.post("/api/auth/login", (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const account = readJson(accountsFile).find((item) => item.email === email);
    if (!account || !password) return res.status(401).json({ error: "Incorrect email or password." });

    const hash = crypto.scryptSync(password, account.salt, 48).toString("hex");
    const hashBuffer = Buffer.from(hash, "hex");
    const expectedBuffer = Buffer.from(account.hash, "hex");
    if (hashBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(hashBuffer, expectedBuffer)) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    const user = readJson(stateFile).users.find((item) => item.id === account.userId);
    if (!user || user.status === "Rejected" || user.status === "Ditolak") {
      return res.status(403).json({ error: "This account cannot be used." });
    }
    return res.json({ user });
  });

  app.post("/api/auth/register", (req, res) => {
    const { name, email, location, password, role } = req.body || {};
    if (!name || !email || !location || !password || !["buyer", "seller"].includes(role) || String(password).length < 6) {
      return res.status(400).json({ error: "Please complete all registration fields correctly." });
    }

    const state = readJson(stateFile);
    const normalizedEmail = String(email).trim().toLowerCase();
    if (state.users.some((user) => user.email.toLowerCase() === normalizedEmail)) {
      return res.status(409).json({ error: "This email is already registered." });
    }

    const user = {
      id: Math.max(0, ...state.users.map((item) => Number(item.id) || 0)) + 1,
      name: String(name).trim(),
      role,
      email: normalizedEmail,
      status: "Pending verification",
      location: String(location).trim()
    };
    state.users.push(user);
    writeJson(stateFile, state);

    const salt = crypto.randomBytes(16).toString("hex");
    const accounts = readJson(accountsFile);
    accounts.push({
      userId: user.id,
      email: user.email,
      salt,
      hash: crypto.scryptSync(String(password), salt, 48).toString("hex")
    });
    writeJson(accountsFile, accounts);
    return res.status(201).json({ user });
  });

  app.post("/api/ai/chat", async (req, res) => {
    const { question, role } = req.body || {};
    if (!question || !String(question).trim()) {
      return res.status(400).json({ error: "Please enter a question." });
    }
    const state = readJson(stateFile);
    const resolvedKey = geminiApiKey !== undefined ? geminiApiKey : process.env.GEMINI_API_KEY;
    const result = await generateAssistantReply({
      question,
      role,
      state,
      apiKey: resolvedKey,
      fetchImpl
    });
    return res.json(result);
  });

  app.use(express.static(publicDir));
  app.get("*", (req, res) => res.sendFile(path.join(publicDir, "index.html")));

  return app;
}

module.exports = { createApp };
