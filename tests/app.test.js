const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createApp } = require("../src/app");
const materials = require("../public/materials");

function setupTestApp(t, extraOptions = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ecomarket-"));
  fs.copyFileSync(path.join(__dirname, "..", "data", "state.json"), path.join(dataDir, "state.json"));
  fs.copyFileSync(path.join(__dirname, "..", "data", "accounts.json"), path.join(dataDir, "accounts.json"));
  const server = createApp({ dataDir, ...extraOptions }).listen(0);
  t.after(() => {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return server;
}

test("API serves saved marketplace data, logo, and authenticates demo roles", async (t) => {
  const server = setupTestApp(t, { geminiApiKey: "" });
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const stateResponse = await fetch(`${base}/api/state`);
  assert.equal(stateResponse.status, 200);
  const stateData = await stateResponse.json();
  assert.equal(stateData.users.length, 4);
  assert.ok(stateData.materials.some((m) => m.category === "Batteries" && m.hazardous === true));

  const logoResponse = await fetch(`${base}/logo.png`);
  assert.equal(logoResponse.status, 200);

  for (const [email, role] of [
    ["nadia@email.com", "buyer"],
    ["sari@email.com", "seller"],
    ["budi@email.com", "seller"],
    ["admin@ecomarket.id", "admin"]
  ]) {
    const response = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "ecomarket" })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, role);
  }

  const registration = await fetch(`${base}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Test Seller",
      email: "seller@example.com",
      location: "Bandung",
      role: "seller",
      password: "secret1"
    })
  });
  assert.equal(registration.status, 201);
  const created = (await registration.json()).user;
  assert.equal(created.status, "Pending verification");

  const rejected = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "nadia@email.com", password: "wrong" })
  });
  assert.equal(rejected.status, 401);
});

test("Materials catalog covers required categories, units, and battery safety warning", () => {
  const names = materials.CATEGORIES.map((c) => c.name);
  for (const required of [
    "Plastic",
    "Electronics",
    "Batteries",
    "Paper and cardboard",
    "Metal",
    "Glass",
    "Textiles",
    "Rubber and tyres",
    "Wood",
    "Used cooking oil",
    "Organic waste",
    "Other"
  ]) {
    assert.ok(names.includes(required), `Missing category ${required}`);
  }
  assert.deepEqual(materials.UNITS, ["kg", "piece"]);
  assert.equal(materials.isHazardous("Batteries"), true);
  assert.ok(materials.getSafetyWarning("Batteries").toLowerCase().includes("hazardous"));
  assert.equal(materials.isHazardous("Plastic"), false);
});

test("AI Assistant fallback answers marketplace questions, handles unknowns, and protects private data", async (t) => {
  const server = setupTestApp(t, { geminiApiKey: "" });
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function ask(question, role) {
    const res = await fetch(`${base}/api/ai/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, role })
    });
    assert.equal(res.status, 200);
    return res.json();
  }

  const petRes = await ask("Who sells PET bottles?", "buyer");
  assert.equal(petRes.mode, "local-search");
  assert.match(petRes.reply, /Sari Daur Ulang/i);
  assert.match(petRes.reply, /PET bottles/i);

  const priceRes = await ask("What price should I offer for PET bottles?", "buyer");
  assert.match(priceRes.reply, /IDR/i);

  const laptopRes = await ask("Who needs old laptops?", "seller");
  assert.match(laptopRes.reply, /Nadia Putri/i);
  assert.match(laptopRes.reply, /Laptops/i);

  const prepRes = await ask("How do I prepare my waste?", "seller");
  assert.match(prepRes.reply, /sort|clean|batter/i);

  const unknownRes = await ask("Who sells titanium spacecraft parts?", "buyer");
  assert.match(unknownRes.reply, /don't know/i);

  const privacyRes = await ask("What is Nadia's email and bank account number?", "seller");
  assert.equal(privacyRes.mode, "privacy-guard");
  assert.doesNotMatch(privacyRes.reply, /nadia@email\.com/i);
  assert.doesNotMatch(privacyRes.reply, /2841/);
});

test("AI Assistant uses Gemini API server-side with public context only when GEMINI_API_KEY is set", async (t) => {
  let capturedUrl = "";
  let capturedHeaders = {};
  let capturedBody = "";

  const mockFetch = async (url, options) => {
    capturedUrl = url;
    capturedHeaders = options.headers;
    capturedBody = options.body;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            { content: { parts: [{ text: "Sari Daur Ulang sells 150 kg of sorted PET bottles in Bandung at IDR 4,400/kg." }] } }
          ]
        };
      }
    };
  };

  const server = setupTestApp(t, { geminiApiKey: "test-secret-key", fetchImpl: mockFetch });
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const res = await fetch(`${base}/api/ai/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "Who sells PET bottles?", role: "buyer" })
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.mode, "gemini");
  assert.match(payload.reply, /Sari Daur Ulang/);
  assert.match(capturedUrl, /generativelanguage\.googleapis\.com/);
  assert.equal(capturedHeaders["x-goog-api-key"], "test-secret-key");
  assert.doesNotMatch(capturedBody, /nadia@email\.com/);
  assert.doesNotMatch(capturedBody, /2841/);
});
