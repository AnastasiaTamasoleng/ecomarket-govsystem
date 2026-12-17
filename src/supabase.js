// Small client for Supabase's REST endpoints. The keys stay on the server.
class SupabaseError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function createSupabase({ url, publishableKey, secretKey, fetchImpl = fetch }) {
  async function call(path, { method = "GET", key, token, body, headers = {} } = {}) {
    if (!url || !publishableKey || !secretKey) throw new SupabaseError(503, "Supabase is not configured. Check your .env file.", "not_configured");
    const response = await fetchImpl(`${url.replace(/\/+$/, "")}${path}`, {
      method,
      headers: {
        apikey: key,
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      throw new SupabaseError(response.status, data?.msg || data?.message || data?.error_description || "Database request failed.", data?.error_code || data?.code);
    }
    return data;
  }

  const auth = (path, options = {}) => call(`/auth/v1${path}`, { key: publishableKey, ...options });
  const db = (path, options = {}) => call(`/rest/v1${path}`, { key: secretKey, ...options });

  return {
    rest: db,
    signUp: (email, password, data, redirectTo) =>
      auth(`/signup?redirect_to=${encodeURIComponent(redirectTo)}`, { method: "POST", body: { email, password, data } }),
    signIn: (email, password) => auth("/token?grant_type=password", { method: "POST", body: { email, password } }),
    refresh: (refreshToken) => auth("/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: refreshToken } }),
    getUser: (token) => auth("/user", { token }),
    getProfile: async (id) => (await db(`/profiles?id=eq.${encodeURIComponent(id)}&select=*`))[0],
    listProfiles: () => db("/profiles?select=*&order=created_at.desc"),
    updateProfile: async (id, changes, onlyIfStatus) =>
      (await db(`/profiles?id=eq.${encodeURIComponent(id)}${onlyIfStatus ? `&status=eq.${onlyIfStatus}` : ""}`, {
        method: "PATCH",
        body: changes,
        headers: { Prefer: "return=representation" }
      }))[0]
  };
}

module.exports = { createSupabase, SupabaseError };
