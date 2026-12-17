const path = require("node:path");
const express = require("express");
const { generateAssistantReply } = require("./ai");
const { createSupabase, SupabaseError } = require("./supabase");

const { marketState, marketRoutes } = require("./market");

const publicDir = path.join(__dirname, "..", "public");
const AREAS = ["Cikarang", "Bekasi"];

function toUser(p) {
  const status = { pending: "Pending verification", verified: p.role === "admin" ? "Active" : "Verified", rejected: "Rejected" }[p.status];
  return { id: p.id, name: p.name, email: p.email, role: p.role, location: p.location, status, rejectionReason: p.rejection_reason || "" };
}

function readCookies(req) {
  const cookies = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) cookies[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return cookies;
}

function createApp({ supabase, geminiApiKey, fetchImpl, appUrl } = {}) {
  const db = supabase || createSupabase({
    url: process.env.SUPABASE_URL,
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
    secretKey: process.env.SUPABASE_SECRET_KEY
  });
  const app = express();
  app.use(express.json({ limit: "3mb" }));

  const cookieOptions = () => ({ httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  function setSession(res, session) {
    res.cookie("em_access", session.access_token, { ...cookieOptions(), maxAge: 3600 * 1000 });
    res.cookie("em_refresh", session.refresh_token, { ...cookieOptions(), maxAge: 7 * 24 * 3600 * 1000 });
  }
  function clearSession(res) {
    res.clearCookie("em_access", cookieOptions());
    res.clearCookie("em_refresh", cookieOptions());
  }

  // Returns the signed-in person's profile, or null.
  async function currentProfile(req, res) {
    const { em_access: access, em_refresh: refresh } = readCookies(req);
    let authUser = null;
    try {
      if (access) authUser = await db.getUser(access);
    } catch (error) {
      if (![401, 403].includes(error.status)) throw error;
    }
    if (!authUser && refresh) {
      try {
        const session = await db.refresh(refresh);
        setSession(res, session);
        authUser = session.user;
      } catch (error) {
        if (![400, 401, 403].includes(error.status)) throw error;
        clearSession(res);
      }
    }
    return authUser ? (await db.getProfile(authUser.id)) || null : null;
  }

  const route = (handler) => (req, res, next) => handler(req, res).catch(next);
  const signedIn = (handler) => route(async (req, res) => {
    const profile = await currentProfile(req, res);
    if (!profile) return res.status(401).json({ error: "Please sign in." });
    return handler(req, res, profile);
  });
  const adminOnly = (handler) => signedIn(async (req, res, profile) => {
    if (profile.role !== "admin") return res.status(403).json({ error: "Admins only." });
    return handler(req, res, profile);
  });

  app.get("/api/health", (req, res) => res.json({ status: "ok" }));

  app.get("/api/state", route(async (req, res) => {
    const profile = await currentProfile(req, res);
    let users = [];
    if (profile) users = profile.role === "admin" ? await db.listProfiles() : [profile];
    res.set("Cache-Control", "no-store");
    res.json({ currentUserId: profile?.id || null, users: users.map(toUser), ...(await marketState(db, profile)) });
  }));

  app.post("/api/auth/register", route(async (req, res) => {
    const { name, email, location, password, role } = req.body || {};
    const cleanName = String(name || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!cleanName || cleanName.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
        !AREAS.includes(location) || !["buyer", "seller"].includes(role) || String(password || "").length < 8) {
      return res.status(400).json({ error: "Please complete all fields. The password needs at least 8 characters." });
    }
    const redirectTo = appUrl || process.env.APP_URL || "http://localhost:3000";
    await db.signUp(cleanEmail, String(password), { name: cleanName, role, location }, redirectTo);
    return res.status(201).json({ message: "Check your email and click the verification link, then sign in." });
  }));

  app.post("/api/auth/login", route(async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");
    let session;
    try {
      session = await db.signIn(email, password);
    } catch (error) {
      if (error.code === "email_not_confirmed") return res.status(403).json({ error: "Please verify your email first." });
      if ([400, 401].includes(error.status)) return res.status(401).json({ error: "Incorrect email or password." });
      throw error;
    }
    const profile = await db.getProfile(session.user.id);
    if (!profile) return res.status(403).json({ error: "This account has no profile." });
    setSession(res, session);
    return res.json({ user: toUser(profile) });
  }));

  app.post("/api/auth/logout", (req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  app.post("/api/auth/resubmit", signedIn(async (req, res, profile) => {
    const name = String(req.body?.name || "").trim();
    const { location } = req.body || {};
    if (!name || name.length > 100 || !AREAS.includes(location)) return res.status(400).json({ error: "Please enter your name and area." });
    const updated = await db.updateProfile(profile.id, { name, location, status: "pending", rejection_reason: null }, "rejected");
    if (!updated) return res.status(409).json({ error: "Only rejected accounts can resubmit." });
    return res.json({ user: toUser(updated) });
  }));

  app.post("/api/admin/users/:id/review", adminOnly(async (req, res) => {
    const approve = req.body?.decision === "approve";
    const reason = String(req.body?.reason || "").trim();
    if (!approve && (req.body?.decision !== "reject" || !reason)) {
      return res.status(400).json({ error: "A rejection needs a reason." });
    }
    const updated = await db.updateProfile(req.params.id, {
      status: approve ? "verified" : "rejected",
      rejection_reason: approve ? null : reason.slice(0, 500)
    }, "pending");
    if (!updated) return res.status(409).json({ error: "This account is no longer pending." });
    return res.json({ user: toUser(updated) });
  }));

  app.post("/api/ai/chat", signedIn(async (req, res) => {
    const { question, role } = req.body || {};
    if (!question || !String(question).trim()) return res.status(400).json({ error: "Please enter a question." });
    const apiKey = geminiApiKey !== undefined ? geminiApiKey : process.env.GEMINI_API_KEY;
    const profile = await currentProfile(req, res);
    const result = await generateAssistantReply({ question, role, state: await marketState(db, profile), apiKey, fetchImpl });
    return res.json(result);
  }));

  marketRoutes(app, db, signedIn, { apiKey: geminiApiKey !== undefined ? geminiApiKey : process.env.GEMINI_API_KEY, fetchImpl });
  app.use("/api", (req, res) => res.status(404).json({ error: "Not found." }));
  app.use(express.static(publicDir));
  app.get("*", (req, res) => res.sendFile(path.join(publicDir, "index.html")));

  app.use((error, req, res, next) => {
    console.error(error.message);
    // P0001 is a rule message raised by the database.
    if (error.expose || error.code === "P0001") return res.status(error.status || 400).json({ error: error.message });
    if (error.status === 429) return res.status(429).json({ error: "Too many attempts. Please wait and try again." });
    if (error instanceof SupabaseError && error.code === "not_configured") return res.status(503).json({ error: error.message });
    if (error instanceof SupabaseError && ["email_address_not_authorized", "email_address_invalid", "weak_password", "user_already_exists"].includes(error.code)) {
      return res.status(400).json({ error: error.message });
    }
    return res.status(500).json({ error: "Something went wrong on the server." });
  });

  return app;
}

module.exports = { createApp };
