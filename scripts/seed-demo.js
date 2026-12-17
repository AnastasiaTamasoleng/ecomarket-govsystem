// Creates the demo accounts in Supabase. Run: node scripts/seed-demo.js
require("dotenv").config();

const DEMO = [
  { email: "nadia@email.com", name: "Nadia Putri", role: "buyer", status: "verified", location: "Cikarang" },
  { email: "sari@email.com", name: "Sari Daur Ulang", role: "seller", status: "verified", location: "Bekasi" },
  { email: "budi@email.com", name: "Budi Santoso", role: "seller", status: "pending", location: "Cikarang" },
  { email: "admin@ecomarket.id", name: "Dinas Lingkungan", role: "admin", status: "verified", location: "Bekasi" }
];

const url = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const key = process.env.SUPABASE_SECRET_KEY;

async function call(path, method, body) {
  const response = await fetch(url + path, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.msg || data.message || `Request failed (${response.status})`);
  return data;
}

async function main() {
  if (!url || !key) throw new Error("Fill in SUPABASE_URL and SUPABASE_SECRET_KEY in .env first.");
  for (const { email, name, role, status, location } of DEMO) {
    try {
      await call("/auth/v1/admin/users", "POST", { email, password: "ecomarket", email_confirm: true, user_metadata: { name, role, location } });
    } catch (error) {
      if (!/already/i.test(error.message)) throw error;
    }
    const rows = await call(`/rest/v1/profiles?email=eq.${encodeURIComponent(email)}`, "PATCH", { name, role, status, location });
    if (!rows.length) throw new Error(`No profile for ${email}. Run supabase/schema.sql first.`);
    console.log(`Ready: ${email} (${role}, ${status})`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
