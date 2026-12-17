const crypto = require("node:crypto");

// Photos and payment proofs live in a private bucket; pages get links that expire.
function createStorage({ url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SECRET_KEY } = {}) {
  const base = `${String(url || "").replace(/\/+$/, "")}/storage/v1`;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  return {
    async save(dataUrl) {
      const match = /^data:(image\/(jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
      if (!match) throw Object.assign(new Error("Please choose a JPG or PNG photo."), { status: 400, expose: true });
      const path = `${crypto.randomUUID()}.${match[2]}`;
      const response = await fetch(`${base}/object/uploads/${path}`, {
        method: "POST", headers: { ...headers, "Content-Type": match[1] }, body: Buffer.from(match[3], "base64")
      });
      if (!response.ok) throw new Error(`Upload failed (${response.status})`);
      return path;
    },
    async links(paths) {
      if (!paths.length) return {};
      const response = await fetch(`${base}/object/sign/uploads`, {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600, paths })
      });
      if (!response.ok) return {};
      return Object.fromEntries((await response.json()).filter((f) => f.signedURL).map((f) => [f.path, base + f.signedURL]));
    }
  };
}

module.exports = { createStorage };
