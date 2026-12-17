const assert = require("node:assert/strict");
const test = require("node:test");
const { createApp } = require("../src/app");

const profiles = {
  a: { id: "a", name: "Admin", email: "a@x.id", role: "admin", location: "Bekasi", status: "verified" },
  s: { id: "s", name: "Seller", email: "s@x.id", role: "seller", location: "Cikarang", status: "pending" }
};
const fake = {
  rest: async () => [],
  getUser: async (token) => ({ id: token }),
  getProfile: async (id) => profiles[id],
  listProfiles: async () => Object.values(profiles),
  updateProfile: async (id, changes, only) => profiles[id].status === only ? Object.assign(profiles[id], changes) : undefined
};

test("access rules and account review", async (t) => {
  const server = createApp({ supabase: fake }).listen(0);
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (url, who, body) => {
    const res = await fetch(base + url, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", ...(who ? { cookie: `em_access=${who}` } : {}) },
      body: body && JSON.stringify(body)
    });
    return { status: res.status, data: await res.json() };
  };

  assert.deepEqual((await call("/api/state")).data.users, []);
  assert.equal((await call("/api/state", "s")).data.users.length, 1);
  assert.equal((await call("/api/state", "a")).data.users.length, 2);
  assert.equal((await call("/api/admin/users/s/review", "s", { decision: "approve" })).status, 403);
  assert.equal((await call("/api/admin/users/s/review", "a", { decision: "reject" })).status, 400);
  assert.equal((await call("/api/admin/users/s/review", "a", { decision: "reject", reason: "Unclear name" })).status, 200);
  assert.equal((await call("/api/auth/resubmit", "s", { name: "Seller Two", location: "Bekasi" })).data.user.status, "Pending verification");
  assert.equal((await call("/api/auth/register", null, { name: "X", email: "x@x.id", location: "Bekasi", password: "password1", role: "admin" })).status, 400);
});
