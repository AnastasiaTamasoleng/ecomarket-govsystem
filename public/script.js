const MAT = window.ECOMARKET_MATERIALS;

const initialState = {
  activeRole: "buyer",
  page: "home",
  userName: "",
  currentUserId: null,
  users: [],
  materials: [],
  demands: [],
  offers: [],
  transactions: [],
  payments: [],
  disputes: [],
  notifications: [],
  invites: [],
  matches: {},
  feePercent: 0
};

let state = structuredClone(initialState);
let saveQueue = Promise.resolve();
let mobileSidebarOpen = false;
let aiOpen = false;
let aiBusy = false;
let aiMessages = {
  buyer: [{ sender: "bot", text: "Hi! Ask me about current seller listings, pricing ideas, or how EcoMarket works." }],
  seller: [{ sender: "bot", text: "Hi! Ask me who needs specific materials, or how to sort and prepare your waste safely." }]
};
let pendingPhotoDataUrl = "";

function txModal(id) {
  const t = state.transactions.find((x) => x.id === id);
  if (!t) return;
  const me = currentUser();
  const buyer = t.buyer === me.name;
  const seller = t.seller === me.name;
  const form = (step, label, fields = "") => `<form data-form="tx" data-id="${esc(t.id)}" data-step="${step}">${fields}<button class="btn" type="submit">${label}</button></form>`;
  const input = (name, label, type, extra = "") => `<div class="field"><label>${label}</label><input class="form-control" name="${name}" type="${type}" required ${extra}></div>`;
  const photo = (label) => input("file", label, "file", 'accept="image/jpeg,image/png"');
  const reason = input("reason", "Reason", "text");
  const image = (src, label) => (src ? `<p>${label}<br><img src="${esc(src)}" alt="${label}" style="max-width:100%"></p>` : "");
  const actions = [];
  if (t.step === "accepted" && buyer) actions.push(form("propose", "Suggest pickup time", input("pickup", "Pickup time (WIB)", "datetime-local")));
  if (t.step === "accepted" && seller && t.pickup) actions.push(form("confirm_pickup", "Confirm pickup time"));
  if (t.step === "scheduled" && buyer) actions.push(form("record", "Save handover", input("weight", `Actual ${esc(t.unit)}`, "number", `step="any" min="0.01" max="${t.quantity}"`) + input("quality", "Quality", "text") + photo("Handover photo")));
  if (["accepted", "scheduled"].includes(t.step) && (buyer || seller)) actions.push(form("cancel", "Cancel deal", reason));
  if (t.step === "recorded" && seller) actions.push(form("agree", "Agree with record"), form("dispute", "Dispute record", reason));
  if (t.step === "disputed" && me.role === "admin") actions.push(form("resolve_approve", "Approve record", reason), form("resolve_cancel", "Cancel deal", reason));
  if (t.step === "collected" && buyer) actions.push(form("pay", `Upload proof for ${money(t.total + Math.round(t.total * t.feePercent / 100))} (incl. ${t.feePercent}% fee)`, photo("Transfer proof")));
  if (t.step === "paid" && seller) actions.push(form("confirm_payment", "Confirm payment received"));
  openModal(`<div class="modal-kicker">${esc(t.status)}</div><h2 id="modal-title">${esc(t.title)}</h2><p class="modal-intro">${esc(t.buyer)} × ${esc(t.seller)} · ${esc(t.weight)} · ${money(t.total)}${t.pickup ? ` · Pickup ${esc(new Date(t.pickup).toLocaleString("en-GB", { timeZone: "Asia/Jakarta" }))} WIB` : ""}${t.quality ? ` · Quality: ${esc(t.quality)}` : ""}</p>${image(t.handoverPhoto, "Handover photo")}${image(t.proof, "Transfer proof")}${actions.join("<hr>") || "<p>Waiting for the other party.</p>"}`);
}

async function send(url, body, message) {
  if (!(await api(url, body))) return;
  await loadState();
  closeModal();
  render();
  toast(message);
}

function matchPanel() {
  const open = state.demands.filter((d) => d.buyer === currentUser().name && d.status === "Open");
  const rows = open.map((d) => {
    const list = (state.matches[d.id] || []).map((match) => {
      const m = state.materials.find((x) => x.id === match.listingId);
      if (!m) return "";
      const invited = state.invites.some((i) => i.demandId === d.id && i.sellerId === match.sellerId);
      return `<div class="match-row"><span class="match-score">${match.score}%</span><div class="match-info"><strong>${esc(m.seller)}</strong><small>${esc(m.item)} · ${m.amount} ${esc(m.unit)} · ${money(m.price)} · ${esc(m.location)}${match.km ? ` (~${match.km} km)` : ""}</small></div><div class="row-actions"><button class="btn btn-outline btn-small" data-action="invite" data-id="${esc(d.id)}" data-seller="${esc(match.sellerId)}" ${invited ? "disabled" : ""}>${invited ? "Invited" : "Invite"}</button><button class="btn btn-small" data-action="offer-listing" data-id="${esc(m.id)}">Send offer</button></div></div>`;
    }).join("");
    return `<div class="match-block"><div class="match-head"><strong>${esc(d.title)}</strong>${list ? `<button class="btn btn-soft btn-small" data-action="explain" data-id="${esc(d.id)}">✦ Explain with AI</button>` : ""}</div>${list || `<p class="form-hint">No match yet. Try a wider radius, a higher price or a later deadline.</p>`}</div>`;
  });
  return rows.length ? `<section class="panel"><div class="panel-head"><div><div class="panel-title">Recommended sellers</div><div class="panel-subtitle">Ranked by material, quantity, price and distance</div></div></div>${rows.join("")}</section>` : "";
}

async function explainMatch(id) {
  openModal(`<div class="modal-kicker">AI recommendation</div><h2 id="modal-title">Looking at your sellers…</h2>`);
  const result = await api(`/api/demands/${id}/explain`);
  if (!result) return closeModal();
  openModal(`<div class="modal-kicker">${result.mode === "gemini" ? "Gemini" : "EcoMarket ranking"}</div><h2 id="modal-title">Recommendation</h2><p class="modal-intro" style="white-space:pre-line">${esc(result.text)}</p>`);
}

// Repeat clicks on the same action are ignored until the first one finishes.
const pending = new Set();
async function api(url, body) {
  const key = url + JSON.stringify(body || {});
  if (pending.has(key)) return null;
  pending.add(key);
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const result = await response.json();
    if (!response.ok) { toast(result.error || "Request failed.", "warning"); return null; }
    return result;
  } catch {
    toast("Could not connect to server.", "warning");
    return null;
  } finally {
    pending.delete(key);
  }
}

async function loadState() {
  try {
    const response = await fetch("/api/state");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    for (const key of ["users", "materials", "demands", "offers", "transactions", "payments", "disputes", "notifications", "invites"]) state[key] = result[key] || [];
    state.matches = result.matches || {};
    state.feePercent = result.feePercent || 0;
    state.currentUserId = result.currentUserId;
    const user = state.users.find((u) => u.id === result.currentUserId);
    state.userName = user?.name || "";
    if (user) state.activeRole = user.role;
    return user || null;
  } catch (error) {
    toast(error.message || "Could not load server data.", "warning");
    return null;
  }
}

function pageFor(user) {
  if (!user) return "home";
  if (user.status === "Rejected" || user.status === "Pending verification") return "verification-status";
  return isApprovedUser(user) ? "overview" : "verification-status";
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function money(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function roleTitle(role) {
  return ({ buyer: "Buyer", seller: "Seller", admin: "Government Admin" })[role] || "Guest";
}

function shortName(name) {
  return (name || "EM").split(" ").slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function todayFormatted() {
  return new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function toast(message, type = "success") {
  const region = document.getElementById("toast-region");
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.textContent = message;
  region.append(node);
  setTimeout(() => node.remove(), 3400);
}

function brand() {
  return `<a class="brand" href="#" data-page="home"><img src="/logo.png" alt="EcoMarket logo" class="brand-logo"><span>EcoMarket</span></a>`;
}

function userByRole(role) {
  return state.users.find((u) => u.role === role && u.status !== "Rejected") || { name: roleTitle(role), status: "Verified" };
}

function currentUser() {
  return state.users.find((u) => u.id === state.currentUserId) || { name: "", email: "", role: state.activeRole, status: "", location: "" };
}

function isApprovedUser(user = currentUser()) {
  return user.status === "Verified" || user.status === "Active";
}

function badge(status) {
  const s = String(status || "");
  const cls =
    ["Completed", "Verified", "Active", "Accepted", "Available", "Resolved"].includes(s) ? "" :
    ["Pending verification", "Waiting", "Open", "Under review", "Pending confirmation", "Awaiting buyer confirmation", "Awaiting payment", "Awaiting seller confirmation"].includes(s) ? "waiting" :
    ["In progress", "Offer accepted", "Pickup confirmed"].includes(s) ? "progress" :
    ["Disputed", "Rejected", "Removed"].includes(s) ? "issue" : "closed";
  return `<span class="status ${cls}">${esc(s)}</span>`;
}

function hazardBadge(category) {
  return MAT.isHazardous(category) ? `<span class="hazard-badge">⚠ Hazardous</span>` : "";
}

function categoryDefaultPhoto(category, item) {
  const label = encodeURIComponent(item || category || "Material");
  const isHaz = MAT.isHazardous(category);
  const bg = isHaz ? "%23fff1eb" : "%23d5f5e6";
  const accent = isHaz ? "%23b94f43" : "%230b7a55";
  return `data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='200' viewBox='0 0 320 200'%3E%3Crect width='320' height='200' rx='16' fill='${bg}'/%3E%3Ccircle cx='160' cy='86' r='34' fill='${accent}' opacity='.2'/%3E%3Ctext x='160' y='94' text-anchor='middle' font-family='sans-serif' font-size='28' fill='${accent}'%3E♻%3C/text%3E%3Ctext x='160' y='156' text-anchor='middle' font-family='sans-serif' font-size='14' font-weight='700' fill='%230c3426'%3E${label}%3C/text%3E%3C/svg%3E`;
}

function totalRecycledKg() {
  return state.transactions
    .filter((t) => t.status === "Completed" && (t.unit || "kg") === "kg")
    .reduce((sum, t) => sum + (Number(t.quantity) || parseFloat(t.weight) || 0), 0);
}

/* Public Landing & Verification Pages */
function publicMarket() {
  const listings = state.materials.slice(0, 6);
  const demands = state.demands.filter((d) => d.status === "Open").slice(0, 6);
  return `<section class="public-section" id="market"><div class="section-heading"><div class="eyebrow">Open Marketplace</div><h2>Browse freely. Verification unlocks trading.</h2></div>
    <h3>Waste listings</h3><div class="listings-grid">${listings.map((m) => listingCardHtml(m, "public")).join("") || `<div class="empty-state">No listings yet.</div>`}</div>
    <h3 style="margin-top:28px">Open demands</h3><div class="steps">${demands.map((d) => `<article class="step-card"><h3>${esc(d.title)}</h3><p>${esc(d.item)} · needs ${d.amount - d.collected} ${esc(d.unit)} · ${money(d.price)} · ${esc(d.location)} · due ${esc(d.deadline)}</p></article>`).join("") || `<p class="form-hint">No open demands yet.</p>`}</div></section>`;
}

function publicPage() {
  const totalKg = totalRecycledKg();
  return `<header class="topnav">
    ${brand()}
    <nav class="nav-links"><a href="#market">Marketplace</a><a href="#how">How it works</a><a href="#materials">Materials</a><a href="#impact">Impact</a></nav>
    <div class="nav-actions">${state.currentUserId ? `<button class="btn" data-action="check-status">My account</button>` : `<button class="btn btn-outline" data-page="login">Sign in</button><button class="btn" data-page="register">Get started <span>↗</span></button>`}</div>
  </header>
  <main>
    <section class="hero"><div class="hero-inner">
      <div class="hero-copy"><div class="eyebrow">Circular Waste &amp; Recycling Marketplace</div>
        <h1>Turn waste into <em>opportunity.</em></h1>
        <p>Sellers list sorted waste and used items, buyers post material demands, and government admins verify partners and monitor recycling impact.</p>
        <div class="hero-buttons"><button class="btn" data-page="register">Create account <span>→</span></button><button class="btn btn-outline" data-page="login">Sign in</button></div>
        <div class="hero-trust"><div class="avatars"><span class="avatar-dot">♻</span><span class="avatar-dot">✓</span></div><span>Verified buyers, sellers &amp; government oversight</span></div>
      </div>
      <div class="hero-visual" aria-label="EcoMarket illustration"><div class="hero-art"><div class="sun"></div><div class="hill one"></div><div class="hill two"></div><div class="plant"><i class="stem"></i><i class="leaf l1"></i><i class="leaf l2"></i><i class="leaf l3"></i></div></div>
        <div class="art-card top"><span class="art-icon">♻</span><span><strong>${totalKg.toLocaleString("en-US")} kg</strong>recycled in completed deals</span></div>
        <div class="art-card bottom"><span class="art-icon">✓</span><span><strong>12 Categories</strong>kg &amp; piece trading</span></div>
      </div>
    </div></section>
    ${publicMarket()}
    <section class="public-section" id="how"><div class="section-heading"><div class="eyebrow">Transparent Workflow</div><h2>One connected flow from listing to payout.</h2><p>Every trade follows verified steps so buyers, sellers, and regulators can trust each kilogram.</p></div>
      <div class="steps">
        <article class="step-card"><div class="step-number">01 — REGISTER &amp; VERIFY</div><div class="step-icon">♙</div><h3>Admin-approved accounts</h3><p>Buyers and sellers register and wait for government approval before posting demands, listings, or offers.</p></article>
        <article class="step-card"><div class="step-number">02 — MATCH &amp; NEGOTIATE</div><div class="step-icon">⇄</div><h3>Up to 3 counteroffer rounds</h3><p>Buyers search seller listings or post demands. Sellers send offers, and both sides can counteroffer up to 3 rounds.</p></article>
        <article class="step-card"><div class="step-number">03 — PICKUP, WEIGH &amp; PAY</div><div class="step-icon">✓</div><h3>Verified completion</h3><p>Confirm pickup, record scale weight, let the buyer confirm or dispute, pay, and confirm receipt to complete.</p></article>
      </div>
    </section>
    <section class="public-section" id="materials" style="background:#fff;border-top:1px solid #dbe7f1;"><div class="section-heading"><div class="eyebrow">Supported Materials</div><h2>12 waste &amp; reusable categories.</h2><p>Trade by kilogram or piece, with automatic hazardous safety warnings for batteries.</p></div>
      <div class="steps">${MAT.CATEGORIES.slice(0, 6).map((c) => `<article class="step-card"><h3>${esc(c.name)} ${hazardBadge(c.name)}</h3><p>${c.items.length ? esc(c.items.join(", ")) : "Custom item name"}</p></article>`).join("")}</div>
    </section>
    <section class="impact" id="impact"><div class="impact-inner"><div class="impact-title"><div class="eyebrow">Government Oversight</div><h2>Circularity backed by real data.</h2></div><div class="impact-stat"><strong>${totalKg.toLocaleString("en-US")} kg</strong><span>Verified recycled weight</span></div><div class="impact-stat"><strong>2</strong><span>Service areas: Cikarang &amp; Bekasi</span></div><div class="impact-stat"><strong>${state.transactions.filter((t) => t.status === "Completed").length}</strong><span>Completed deals</span></div></div></section>
  </main>
  <footer class="footer"><div class="footer-inner">${brand()}<span>© 2026 EcoMarket — Waste &amp; Recycling Marketplace</span><nav class="footer-links"><a href="#how">How it works</a><a href="#materials">Materials</a><a href="#" data-page="login">Sign in</a></nav></div></footer>`;
}

function verificationStatusPage() {
  const user = currentUser();
  const rejected = user.status === "Rejected";
  return `<header class="topnav">${brand()}<div class="nav-actions"><button class="btn btn-outline" data-action="logout">Log out</button></div></header>
    <main class="status-page"><div class="status-page-inner"><div class="eyebrow">Account Approval</div><h1>Your account is ${rejected ? "not approved yet." : "pending approval."}</h1><p class="status-page-copy">Hi ${esc(user.name)}, government admins review every buyer and seller account before trading begins.</p>
      <div class="verification-card"><div class="verification-symbol">${rejected ? "×" : "◷"}</div><div><h3>${esc(user.status)}</h3><p>${rejected ? `Reason: ${esc(user.rejectionReason)}` : `Your registration (${esc(user.email)}) is waiting for admin approval.`}</p></div></div>
      ${rejected ? `<form data-form="resubmit" class="verification-card"><input class="form-control" name="name" value="${esc(user.name)}" required aria-label="Full name"><select class="form-control" name="location" aria-label="Area"><option>Cikarang</option><option ${user.location === "Bekasi" ? "selected" : ""}>Bekasi</option></select><button class="btn" type="submit">Fix and resubmit</button></form>` : `<div class="status-actions"><button class="btn" data-action="check-status">Check status</button><button class="btn btn-outline" data-page="home">Browse marketplace</button></div>`}
    </div></main>`;
}

/* Navigation & Shell */
const navByRole = {
  buyer: [
    ["overview", "⌂", "Overview"],
    ["listings", "⌕", "Browse listings"],
    ["demands", "▤", "My demands"],
    ["offers", "⇄", "Offers"],
    ["transactions", "▱", "Deals & history"],
    ["payments", "◇", "Payments"]
  ],
  seller: [
    ["overview", "⌂", "Overview"],
    ["inventory", "♻", "My listings"],
    ["browse", "⌕", "Buyer demands"],
    ["myoffers", "⇄", "Offers"],
    ["transactions", "▱", "Deals & history"],
    ["earnings", "◇", "Earnings"]
  ],
  admin: [
    ["overview", "⌂", "Overview"],
    ["verification", "◉", "Approvals"],
    ["listings-admin", "♻", "Listings moderation"],
    ["users", "♙", "Users"],
    ["transactions", "▱", "Transactions"],
    ["disputes", "⚑", "Disputes"],
    ["reports", "▥", "Analytics & CSV"],
    ["settings", "⚙", "Fee settings"]
  ]
};

const pageMeta = {
  overview: ["Overview", "Monitor your marketplace activity and deals."],
  listings: ["Browse listings", "Search and filter seller waste & used material listings."],
  demands: ["My demands", "Create material demands and track fulfillment."],
  offers: ["Offers", "Accept, reject, or counteroffer (up to 3 rounds)."],
  transactions: ["Deals & history", "Follow deals from offer acceptance through completion."],
  payments: ["Payments", "Bank transfer records."],
  inventory: ["My listings", "Add waste or used item listings with photos and conditions."],
  browse: ["Buyer demands", "Browse open buyer demands and send offers."],
  myoffers: ["Offers", "Manage your sent offers and incoming buyer offers (max 3 rounds)."],
  earnings: ["Earnings", "Completed deal payouts and sales history."],
  verification: ["Approvals", "Approve or reject pending buyer and seller registrations."],
  "listings-admin": ["Listings moderation", "Review marketplace listings and remove inappropriate items."],
  users: ["Users", "Inspect all registered buyers, sellers, and admins."],
  disputes: ["Disputes", "Mediate and resolve transaction disputes."],
  reports: ["Analytics & CSV", "Recycling breakdown by category, location, and month."],
  settings: ["Fee settings", "Government service fee."]
};

function appShell() {
  const role = state.activeRole;
  const user = currentUser();
  const title = pageMeta[state.page]?.[0] || "Overview";
  const nav = navByRole[role] || navByRole.buyer;
  const showAi = role === "buyer" || role === "seller";

  return `<div class="app-shell">
    <div class="sidebar-backdrop ${mobileSidebarOpen ? "open" : ""}" data-action="close-sidebar"></div>
    <aside class="sidebar ${mobileSidebarOpen ? "mobile-open" : ""}">
      ${brand()}
      <div class="side-label">${esc(roleTitle(role))}</div>
      <nav class="side-nav">${nav.map(([page, icon, label]) => `<button class="side-link ${state.page === page ? "active" : ""}" data-page="${page}"><span class="side-icon">${icon}</span><span>${label}</span></button>`).join("")}</nav>
      <div class="sidebar-bottom">
        <div class="impact-mini"><span>Total recycled (completed)</span><strong>${totalRecycledKg().toLocaleString("en-US")} kg</strong></div>
        <div class="sidebar-foot">© 2026 EcoMarket<br>Circular Waste Marketplace</div>
      </div>
    </aside>
    <section class="workspace">
      <header class="topbar">
        <div class="topbar-left">
          <button class="mobile-menu-btn" data-action="toggle-sidebar" aria-label="Menu">☰</button>
          <div class="breadcrumb">EcoMarket <span>/</span> <strong>${esc(title)}</strong></div>
        </div>
        <div class="topbar-right">
          ${showAi ? `<button class="ai-top-btn" data-action="toggle-ai">✦ <span class="ai-label">AI Assistant</span></button>` : ""}
          <button class="icon-btn notification" data-action="notifications" aria-label="Notifications">🔔${state.notifications.some((n) => n.unread) ? `<i class="dot"></i>` : ""}</button>
          <div class="profile">
            <div class="profile-avatar">${esc(shortName(user.name))}</div>
            <div><div class="profile-name">${esc(user.name)}</div><div class="profile-role">${roleTitle(role)}</div></div>
          </div>
          <button class="switch-btn" data-action="logout">Log out</button>
        </div>
      </header>
      <main class="main-content">${renderPage()}</main>
    </section>
    ${showAi ? aiWidgetHtml(role) : ""}
  </div>`;
}

function heading(title, description, actions = "") {
  return `<div class="page-heading"><div><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function statCard(label, value, caption, icon) {
  return `<article class="summary-card"><div class="summary-top"><span>${esc(label)}</span><span class="summary-icon">${icon}</span></div><div class="summary-value">${value}</div><div class="summary-caption">${caption}</div></article>`;
}

/* AI Assistant Widget */
function aiWidgetHtml(role) {
  const chips = role === "seller"
    ? ["Who needs old laptops?", "How do I prepare my waste?"]
    : ["Who sells PET bottles?", "What price should I offer?"];
  const history = aiMessages[role] || [];
  return `<button class="ai-fab" data-action="toggle-ai">✦ EcoMarket AI</button>
    <section class="ai-drawer ${aiOpen ? "open" : ""}" aria-label="EcoMarket AI Assistant">
      <div class="ai-header">
        <div><strong>EcoMarket AI Assistant</strong><small>${role === "seller" ? "Seller helper" : "Buyer helper"} · Live marketplace data</small></div>
        <button class="ai-close" data-action="toggle-ai" aria-label="Close AI chat">×</button>
      </div>
      <div class="ai-chips">${chips.map((q) => `<button type="button" class="ai-chip" data-action="ai-chip" data-question="${esc(q)}">${esc(q)}</button>`).join("")}</div>
      <div class="ai-messages" id="ai-messages">
        ${history.map((m) => `<div class="ai-msg ${m.sender}">${esc(m.text)}</div>`).join("")}
        ${aiBusy ? `<div class="ai-msg bot">Thinking...</div>` : ""}
      </div>
      <form class="ai-input-row" data-form="ai-chat">
        <input name="question" placeholder="Ask about listings, demands, or prices..." autocomplete="off" ${aiBusy ? "disabled" : ""}>
        <button type="submit" class="btn btn-small" ${aiBusy ? "disabled" : ""}>Send</button>
      </form>
    </section>`;
}

/* Overviews */
function buyerOverview() {
  const me = currentUser().name;
  const myDemands = state.demands.filter((d) => d.buyer === me);
  const openDemands = myDemands.filter((d) => d.status === "Open");
  const waitingOffers = state.offers.filter((o) => o.buyer === me && o.status === "Waiting");
  const myDeals = state.transactions.filter((t) => t.buyer === me);
  const activeDeals = myDeals.filter((t) => !["Completed", "Cancelled"].includes(t.status));
  const totalSpent = myDeals.filter((t) => t.status === "Completed").reduce((sum, t) => sum + (Number(t.total) || 0), 0);

  return `${heading(
    `Welcome back, ${esc(me.split(" ")[0])}`,
    "Post material demands, browse verified seller listings, and track deals.",
    `<button class="btn btn-outline" data-page="listings">⌕ Browse listings</button><button class="btn" data-action="create-demand">＋ Create demand</button>`
  )}
  <div class="cards-grid">
    ${statCard("Open demands", openDemands.length, "active material requests", "▤")}
    ${statCard("Offers waiting", waitingOffers.length, "awaiting response", "⇄")}
    ${statCard("Active deals", activeDeals.length, "pickup to completion", "▱")}
    ${statCard("Total spent", money(totalSpent), "completed purchases", "◇")}
  </div>
  <div class="content-grid">
    <section class="panel">
      <div class="panel-head"><div><div class="panel-title">Your open demands</div><div class="panel-subtitle">Track fulfillment and incoming offers</div></div><button class="text-link" data-page="demands">All demands →</button></div>
      ${demandTable(openDemands.slice(0, 4), "buyer")}
    </section>
    ${activityPanel()}
  </div>
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">Recent seller listings</div><div class="panel-subtitle">Available materials ready for offers</div></div><button class="text-link" data-page="listings">Search all listings →</button></div>
    <div class="listings-grid">${state.materials.filter((m) => m.status === "Available").slice(0, 3).map((m) => listingCardHtml(m, "buyer")).join("")}</div>
  </section>`;
}

function sellerOverview() {
  const me = currentUser().name;
  const myListings = state.materials.filter((m) => m.seller === me);
  const activeListings = myListings.filter((m) => m.status === "Available");
  const myOffers = state.offers.filter((o) => o.seller === me && o.status === "Waiting");
  const myDeals = state.transactions.filter((t) => t.seller === me);
  const activeDeals = myDeals.filter((t) => !["Completed", "Cancelled"].includes(t.status));
  const totalEarnings = myDeals.filter((t) => t.status === "Completed").reduce((sum, t) => sum + (Number(t.total) || 0), 0);

  return `${heading(
    `Welcome back, ${esc(me.split(" ")[0])}`,
    "List sorted waste & used items, answer buyer demands, and confirm pickups.",
    `<button class="btn btn-outline" data-page="browse">⌕ Browse demands</button><button class="btn" data-action="upload-waste">＋ Add listing</button>`
  )}
  <div class="cards-grid">
    ${statCard("Active listings", activeListings.length, "visible to buyers", "♻")}
    ${statCard("Offers", myOffers.length, "waiting in negotiation", "⇄")}
    ${statCard("Active deals", activeDeals.length, "in pickup / weighing / pay", "▱")}
    ${statCard("Total earnings", money(totalEarnings), "completed sales", "◇")}
  </div>
  <div class="content-grid">
    <section class="panel">
      <div class="panel-head"><div><div class="panel-title">Open buyer demands</div><div class="panel-subtitle">Send an offer to verified buyers</div></div><button class="text-link" data-page="browse">All demands →</button></div>
      ${demandTable(state.demands.filter((d) => d.status === "Open").slice(0, 4), "browse")}
    </section>
    ${activityPanel()}
  </div>`;
}

function adminOverview() {
  const pendingUsers = state.users.filter((u) => u.status === "Pending verification");
  const completedDeals = state.transactions.filter((t) => t.status === "Completed");
  const openDisputes = state.disputes.filter((d) => d.status !== "Resolved");

  return `${heading(
    "Government Oversight Dashboard",
    "Monitor marketplace accounts, listings, disputes, and recycling impact.",
    `<button class="btn btn-outline" data-page="reports">▥ Analytics &amp; CSV</button><button class="btn" data-page="verification">◉ Review approvals</button>`
  )}
  <div class="cards-grid">
    ${statCard("Users", state.users.length, "registered accounts", "♙")}
    ${statCard("Pending approvals", pendingUsers.length, "awaiting admin review", "◷")}
    ${statCard("Completed deals", completedDeals.length, "verified transactions", "✓")}
    ${statCard("Total kg recycled", `${totalRecycledKg().toLocaleString("en-US")} kg`, "from completed deals", "♻")}
  </div>
  <div class="content-grid">
    <section class="panel">
      <div class="panel-head"><div><div class="panel-title">Recent transactions</div><div class="panel-subtitle">Live oversight across all buyers and sellers</div></div><button class="text-link" data-page="transactions">All transactions →</button></div>
      ${transactionTable(state.transactions.slice(0, 5), "admin")}
    </section>
    <section class="panel">
      <div class="panel-head"><div><div class="panel-title">Action queue</div><div class="panel-subtitle">Government admin tasks</div></div></div>
      <div class="activity-list">
        <div class="activity-item"><span class="activity-icon">◉</span><div class="activity-copy"><strong>${pendingUsers.length} pending account approval(s)</strong><small>Approve or reject newly registered accounts</small></div></div>
        <div class="activity-item"><span class="activity-icon">⚑</span><div class="activity-copy"><strong>${openDisputes.length} open dispute(s)</strong><small>Review scale weight and pricing disputes</small></div></div>
        <div class="activity-item"><span class="activity-icon">⚠</span><div class="activity-copy"><strong>${state.materials.filter((m) => MAT.isHazardous(m.category) && m.status === "Available").length} hazardous battery listing(s)</strong><small>Ensure safety warnings and compliance</small></div></div>
      </div>
      <div class="row-actions" style="margin-top:12px">
        <button class="btn btn-soft btn-small" data-page="verification">Approvals</button>
        <button class="btn btn-outline btn-small" data-page="disputes">Disputes</button>
        <button class="btn btn-outline btn-small" data-page="listings-admin">Moderate listings</button>
      </div>
    </section>
  </div>`;
}

function activityPanel() {
  const items = state.notifications.slice(0, 4);
  return `<section class="panel"><div class="panel-head"><div><div class="panel-title">Recent activity</div><div class="panel-subtitle">Latest marketplace updates</div></div><button class="text-link" data-action="notifications">View all</button></div><div class="activity-list">${items.map((n) => `<div class="activity-item"><span class="activity-icon">${esc(n.icon)}</span><div class="activity-copy"><strong>${esc(n.title)}</strong><small>${esc(n.detail)}</small></div></div>`).join("") || `<div class="empty-state">No recent notifications.</div>`}</div></section>`;
}

/* Shared Cards & Tables */
function listingCardHtml(m, mode = "buyer") {
  const cat = m.category || m.material || "Other";
  const item = m.item || m.title;
  const unit = m.unit || "kg";
  const photo = m.photo || categoryDefaultPhoto(cat, item);
  const hazardous = MAT.isHazardous(cat);
  return `<article class="listing-card">
    <img class="listing-photo" src="${esc(photo)}" alt="${esc(m.title)}">
    <div class="listing-body">
      <div class="listing-top">
        <h3 class="listing-title">${esc(m.title)}</h3>
        ${badge(m.status)}
      </div>
      <div class="listing-meta">
        <span>${esc(cat)} · ${esc(item)}</span>
        ${hazardBadge(cat)}
      </div>
      ${hazardous ? `<div class="hazard-banner"><strong>Hazardous Waste</strong>Keep terminals insulated and handle safely.</div>` : ""}
      <div class="listing-meta">
        <span>Qty: <strong>${esc(m.amount)} ${esc(unit)}</strong></span>
        <span>·</span>
        <span>Condition: ${esc(m.condition || "Used")}</span>
      </div>
      <div class="listing-meta">
        <span>📍 ${esc(m.location)}</span>
        <span>·</span>
        <span>Seller: ${esc(m.seller)}</span>
      </div>
      ${m.note ? `<div class="form-hint">${esc(m.note)}</div>` : ""}
      <div class="listing-foot">
        <span class="listing-price">${money(m.price)} <small style="font-size:11px;color:var(--muted);font-weight:600">/ ${esc(unit)}</small></span>
        ${mode === "buyer" && m.status === "Available" ? `<button class="btn btn-small" data-action="offer-listing" data-id="${esc(m.id)}">Make offer</button>` : ""}
        ${mode === "admin" ? `<button class="btn btn-danger btn-small" data-action="remove-listing" data-id="${esc(m.id)}">Remove</button>` : ""}
        ${mode === "seller" ? `<button class="btn btn-danger btn-small" data-action="remove-own-listing" data-id="${esc(m.id)}">Delete</button>` : ""}
      </div>
    </div>
  </article>`;
}

function demandTable(rows, context) {
  if (!rows.length) return `<div class="empty-state"><b>No demands found</b>Create a demand or adjust your filters.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Material</th><th>Category &amp; Item</th><th>Quantity</th><th>Target Price</th><th>${context === "buyer" ? "Progress / Deadline" : "Location / Deadline"}</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((d) => {
    const cat = d.category || d.material || "Other";
    const item = d.item || d.title;
    const unit = d.unit || "kg";
    return `<tr>
      <td><div class="item-cell"><span class="item-thumb">♻</span><div><div>${esc(d.title)}</div><small style="color:var(--muted);font-weight:500">${esc(d.id.slice(0, 8))} · ${esc(d.buyer)}</small></div></div></td>
      <td>${esc(cat)}<br><small style="color:var(--muted)">${esc(item)}</small> ${hazardBadge(cat)}</td>
      <td>${esc(d.amount)} ${esc(unit)}</td>
      <td>${money(d.price)} / ${esc(unit)}</td>
      <td>${context === "buyer" ? `${d.collected || 0} / ${d.amount} ${esc(unit)} (${Math.round(((d.collected || 0) / d.amount) * 100)}%)<div class="progress"><i style="width:${Math.min(100, ((d.collected || 0) / d.amount) * 100)}%"></i></div>` : esc(d.location)}<br><small style="color:var(--muted)">Due: ${esc(d.deadline || d.date)}</small></td>
      <td>${badge(d.status)}</td>
      <td><div class="row-actions">${context === "browse" ? `<button class="btn btn-small" data-action="send-offer" data-id="${esc(d.id)}">Send offer</button>` : `<button class="text-link" data-action="demand-detail" data-id="${esc(d.id)}">Details</button>`}</div></td>
    </tr>`;
  }).join("")}</tbody></table></div>`;
}

function offersTable(rows, viewerRole) {
  if (!rows.length) return `<div class="empty-state"><b>No offers yet</b>Offers and counteroffers will appear here.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Material</th><th>Counterparty</th><th>Quantity</th><th>Price / unit</th><th>Round</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map((o) => {
    const unit = o.unit || "kg";
    const counterparty = viewerRole === "seller" ? o.buyer : o.seller;
    const myTurn = o.status === "Waiting" && o.lastBy !== viewerRole;
    const canCounter = myTurn && o.rounds < 3;
    return `<tr>
      <td><div class="item-cell"><span class="item-thumb">⇄</span><div><div>${esc(o.material)}</div><small style="color:var(--muted);font-weight:500">${esc(o.id.slice(0, 8))}</small></div></div></td>
      <td>${esc(counterparty)}</td>
      <td>${esc(o.quantity)} ${esc(unit)}</td>
      <td>${money(o.price)} / ${esc(unit)}</td>
      <td>Round ${o.rounds} / 3<br><small style="color:var(--muted)">${o.status === "Waiting" ? (myTurn ? "Your turn" : "Waiting reply") : ""}</small></td>
      <td>${badge(o.status)}</td>
      <td><div class="row-actions">${myTurn ? `<button class="btn btn-small" data-action="accept-offer" data-id="${esc(o.id)}">Accept</button>${canCounter ? `<button class="btn btn-outline btn-small" data-action="counter-offer" data-id="${esc(o.id)}">Counteroffer</button>` : `<span class="form-hint">Max 3 rounds</span>`}<button class="btn btn-danger btn-small" data-action="decline-offer" data-id="${esc(o.id)}">Reject</button>` : "—"}</div></td>
    </tr>`;
  }).join("")}</tbody></table></div>`;
}

function transactionTable(rows, context) {
  if (!rows.length) return `<div class="empty-state"><b>No transactions yet</b>Accepted offers become tracked deals here.</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Deal</th><th>Material</th><th>${context === "seller" ? "Buyer" : context === "buyer" ? "Seller" : "Buyer → Seller"}</th><th>Measured Qty</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>${rows.map((t) => {
    const unit = t.unit || "kg";
    const qtyDisplay = t.weight || `${t.quantity || 0} ${unit}`;
    const party = context === "admin" ? `${esc(t.buyer)} → ${esc(t.seller)}` : esc(context === "seller" ? t.buyer : t.seller);
    return `<tr>
      <td><strong>${esc(t.id.slice(0, 8))}</strong><br><small style="color:var(--muted)">${esc(t.date)}</small></td>
      <td>${esc(t.title || t.item)} ${hazardBadge(t.category)}<br><small style="color:var(--muted)">${esc(t.category || "")} · ${esc(t.location || "")}</small></td>
      <td>${party}</td>
      <td>${esc(qtyDisplay)}</td>
      <td><strong>${money(t.total)}</strong></td>
      <td>${badge(t.status)}</td>
      <td><button class="btn btn-outline btn-small" data-action="transaction-detail" data-id="${esc(t.id)}">Manage</button></td>
    </tr>`;
  }).join("")}</tbody></table></div>`;
}

/* Buyer Pages */
function buyerListingsPage() {
  const available = state.materials.filter((m) => m.status === "Available");
  const locations = [...new Set(available.map((m) => m.location).filter(Boolean))];
  return `${heading("Browse seller listings", "Search and filter available materials by category, location, and max price.")}
  <section class="panel" style="margin-bottom:16px">
    <div class="toolbar">
      <input class="search-input" style="flex:1;min-width:180px" data-filter-listing="query" placeholder="Search item, title, or seller...">
      <select class="filter-select" data-filter-listing="category">
        <option value="">All categories</option>
        ${MAT.CATEGORIES.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("")}
      </select>
      <select class="filter-select" data-filter-listing="location">
        <option value="">All locations</option>
        ${locations.map((loc) => `<option value="${esc(loc)}">${esc(loc)}</option>`).join("")}
      </select>
      <input class="search-input" style="width:140px" type="number" min="0" data-filter-listing="maxPrice" placeholder="Max price (IDR)">
    </div>
  </section>
  <div id="buyer-listings-grid" class="listings-grid">
    ${available.length ? available.map((m) => listingCardHtml(m, "buyer")).join("") : `<div class="empty-state">No seller listings available right now.</div>`}
  </div>`;
}

function demandsPage() {
  const me = currentUser().name;
  const rows = state.demands.filter((d) => d.buyer === me);
  return `${heading("My demands", "Post what materials you need and track progress.", `<button class="btn" data-action="create-demand">＋ Create demand</button>`)}
  <section class="panel">
    <div class="panel-head">
      <div><div class="panel-title">Demand list</div><div class="panel-subtitle">Sellers can browse open demands and send offers</div></div>
      <div class="toolbar">
        <input class="search-input" data-search="demands" placeholder="Search demands...">
        <select class="filter-select" data-filter="demands"><option value="All">All statuses</option><option>Open</option><option>Completed</option><option>Closed partial</option><option>Cancelled</option></select>
      </div>
    </div>
    <div id="demand-list">${demandTable(rows, "buyer")}</div>
  </section>`;
}

function offersPage() {
  const me = currentUser().name;
  const rows = state.offers.filter((o) => o.buyer === me);
  return `${heading("Offers", "Accept, reject, or counteroffer (maximum 3 negotiation rounds).")}
  <section class="panel">
    <div class="panel-head">
      <div><div class="panel-title">All offers</div><div class="panel-subtitle">Includes offers on your demands and offers you sent on listings</div></div>
      <div class="pill-tabs"><button class="pill-tab active" data-tab="offers-all">All</button><button class="pill-tab" data-tab="offers-waiting">Waiting</button><button class="pill-tab" data-tab="offers-accepted">Accepted</button></div>
    </div>
    <div id="offers-list">${offersTable(rows, "buyer")}</div>
  </section>`;
}

function transactionsPage() {
  const role = state.activeRole;
  const me = currentUser().name;
  const rows = role === "admin" ? state.transactions : state.transactions.filter((t) => (role === "buyer" ? t.buyer === me : t.seller === me));
  return `${heading(role === "admin" ? "All Transactions" : "Deals & History", "Track deals from offer acceptance, pickup, weighing, and payment to completion.", `<button class="btn btn-outline" data-action="workflow-info">ℹ View flow</button>`)}
  <div class="cards-grid">
    ${statCard("Total deals", rows.length, "recorded deals", "▱")}
    ${statCard("Active", rows.filter((t) => !["Completed", "Cancelled"].includes(t.status)).length, "in progress", "◷")}
    ${statCard("Completed", rows.filter((t) => t.status === "Completed").length, "finished deals", "✓")}
    ${statCard("Total value", money(rows.filter((t) => t.status !== "Cancelled").reduce((s, t) => s + (Number(t.total) || 0), 0)), "deal volume", "↗")}
  </div>
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">Deal list</div><div class="panel-subtitle">Click Manage to perform the next step in the flow</div></div><input class="search-input" data-search="transactions" placeholder="Search deals..."></div>
    <div id="transaction-list">${transactionTable(rows, role)}</div>
  </section>`;
}

function paymentsPage() {
  const me = currentUser().name;
  const myPayments = state.payments.filter((p) => !p.buyer || p.buyer === me);
  return `${heading("Payments", "Bank transfers you made, including the government fee.")}
  <div class="cards-grid">
    ${statCard("Total paid", money(myPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0)), "all payments", "◇")}
    ${statCard("Completed", myPayments.filter((p) => p.status === "Completed").length, "confirmed by seller", "✓")}
    ${statCard("Pending", myPayments.filter((p) => p.status !== "Completed").length, "awaiting seller confirmation", "◷")}
  </div>
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">Payment history</div></div></div>
    ${myPayments.length ? `<div class="table-wrap"><table><thead><tr><th>Payment ID</th><th>Deal</th><th>Date</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead><tbody>${myPayments.map((p) => `<tr><td><strong>${esc(p.id.slice(0, 8))}</strong></td><td>${esc(p.transactionId.slice(0, 8))}</td><td>${esc(p.date)}</td><td>${esc(p.method)}</td><td>${money(p.amount)}</td><td>${badge(p.status)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">No payment records yet.</div>`}
  </section>`;
}

/* Seller Pages */
function inventoryPage() {
  const me = currentUser().name;
  const rows = state.materials.filter((m) => m.seller === me);
  return `${heading("My listings", "Add waste or used items with category, unit, photo, condition, and price.", `<button class="btn" data-action="upload-waste">＋ Add listing</button>`)}
  <div class="listings-grid">
    ${rows.length ? rows.map((m) => listingCardHtml(m, "seller")).join("") : `<div class="empty-state"><b>No listings yet</b>Add your first waste or used item listing.</div>`}
  </div>`;
}

function browsePage() {
  const openDemands = state.demands.filter((d) => d.status === "Open");
  const locations = [...new Set(openDemands.map((d) => d.location).filter(Boolean))];
  return `${heading("Browse buyer demands", "Find active demands and send offers.", `<button class="btn btn-outline" data-action="upload-waste">＋ Add listing</button>`)}
  ${state.invites.length ? `<section class="panel" style="margin-bottom:16px"><div class="panel-head"><div><div class="panel-title">Invitations from buyers</div></div></div>${demandTable(openDemands.filter((d) => state.invites.some((i) => i.demandId === d.id)), "browse")}</section>` : ""}
  <section class="panel">
    <div class="panel-head">
      <div><div class="panel-title">Open buyer demands</div><div class="panel-subtitle">Filter by category, location, or keyword</div></div>
      <div class="toolbar">
        <input class="search-input" data-search="browse" placeholder="Search demands...">
        <select class="filter-select" data-filter="browse-category"><option value="">All categories</option>${MAT.CATEGORIES.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join("")}</select>
        <select class="filter-select" data-filter="browse-location"><option value="">All locations</option>${locations.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join("")}</select>
      </div>
    </div>
    <div id="browse-demands-table">${demandTable(openDemands, "browse")}</div>
  </section>`;
}

function myOffersPage() {
  const me = currentUser().name;
  const rows = state.offers.filter((o) => o.seller === me);
  return `${heading("Offers", "View offers you sent and buyer offers on your listings (max 3 rounds).", `<button class="btn" data-page="browse">⌕ Browse demands</button>`)}
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">Active &amp; past offers</div></div></div>
    ${offersTable(rows, "seller")}
  </section>`;
}

function earningsPage() {
  const me = currentUser().name;
  const completed = state.transactions.filter((t) => t.seller === me && t.status === "Completed");
  const pendingPay = state.transactions.filter((t) => t.seller === me && t.status === "Payment sent");
  return `${heading("Earnings", "Sales revenue from completed deals.")}
  <div class="cards-grid">
    ${statCard("Total earnings", money(completed.reduce((s, t) => s + (Number(t.total) || 0), 0)), "completed deals", "◇")}
    ${statCard("Pending confirmation", money(pendingPay.reduce((s, t) => s + (Number(t.total) || 0), 0)), "buyer paid, awaiting confirm", "◷")}
    ${statCard("Completed deals", completed.length, "total payouts", "✓")}
    ${statCard("Kg sold", `${completed.filter((t) => (t.unit || "kg") === "kg").reduce((s, t) => s + (Number(t.quantity) || 0), 0)} kg`, "verified weight", "♻")}
  </div>
  <section class="panel"><div class="panel-head"><div><div class="panel-title">Completed sales history</div></div></div>${transactionTable(completed, "seller")}</section>`;
}

/* Admin Pages */
function verificationPage() {
  const pending = state.users.filter((u) => u.status === "Pending verification");
  return `${heading("Account approvals", "Approve or reject newly registered buyer and seller accounts.")}
  <div class="cards-grid">
    ${statCard("Pending", pending.length, "awaiting decision", "◷")}
    ${statCard("Verified", state.users.filter((u) => u.status === "Verified").length, "approved accounts", "✓")}
    ${statCard("Rejected", state.users.filter((u) => u.status === "Rejected").length, "declined accounts", "×")}
    ${statCard("Total users", state.users.length, "all roles", "♙")}
  </div>
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">Pending registrations</div></div></div>
    ${pending.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Location</th><th>Status</th><th>Action</th></tr></thead><tbody>${pending.map((u) => `<tr><td><div class="item-cell"><span class="profile-avatar">${esc(shortName(u.name))}</span>${esc(u.name)}</div></td><td>${roleTitle(u.role)}</td><td>${esc(u.email)}</td><td>${esc(u.location)}</td><td>${badge(u.status)}</td><td><div class="row-actions"><button class="btn btn-small" data-action="verify-user" data-id="${u.id}">Approve</button><button class="btn btn-danger btn-small" data-action="reject-user" data-id="${u.id}">Reject</button></div></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state"><b>All caught up</b>No pending registrations right now.</div>`}
  </section>`;
}

function adminListingsPage() {
  const rows = state.materials;
  return `${heading("Listings moderation", "Inspect seller listings and remove bad or unsafe listings.")}
  <div class="listings-grid">
    ${rows.length ? rows.map((m) => listingCardHtml(m, "admin")).join("") : `<div class="empty-state">No listings in marketplace.</div>`}
  </div>`;
}

function usersPage() {
  return `${heading("Users", "View all buyer, seller, and government admin accounts.")}
  <section class="panel">
    <div class="panel-head">
      <div><div class="panel-title">All registered users</div><div class="panel-subtitle">${state.users.length} accounts</div></div>
      <div class="toolbar"><input class="search-input" data-search="users" placeholder="Search name, email, location..."></div>
    </div>
    <div class="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th>Email</th><th>Location</th><th>Status</th><th>Actions</th></tr></thead><tbody>${state.users.map((u) => `<tr><td><div class="item-cell"><span class="profile-avatar">${esc(shortName(u.name))}</span>${esc(u.name)}</div></td><td>${roleTitle(u.role)}</td><td>${esc(u.email)}</td><td>${esc(u.location)}</td><td>${badge(u.status)}</td><td><div class="row-actions"><button class="text-link" data-action="user-detail" data-id="${u.id}">Details</button>${u.status === "Pending verification" ? `<button class="btn btn-small" data-action="verify-user" data-id="${u.id}">Approve</button><button class="text-link" data-action="reject-user" data-id="${u.id}">Reject</button>` : ""}</div></td></tr>`).join("")}</tbody></table></div>
  </section>`;
}

function disputesPage() {
  return `${heading("Disputes", "Review buyer and seller disputes and resolve them.")}
  <div class="cards-grid">
    ${statCard("Open disputes", state.disputes.filter((d) => d.status !== "Resolved").length, "needs admin action", "⚑")}
    ${statCard("Resolved", state.disputes.filter((d) => d.status === "Resolved").length, "closed cases", "✓")}
    ${statCard("Disputed deals", state.transactions.filter((t) => t.status === "Disputed").length, "paused transactions", "◷")}
    ${statCard("All disputes", state.disputes.length, "total filed", "▤")}
  </div>
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">Dispute cases</div></div></div>
    ${state.disputes.length ? state.disputes.map((d) => `<div class="dispute-box">
      <div>
        <strong>${esc(d.id.slice(0, 8))} · Deal ${esc(d.transactionId.slice(0, 8))}</strong>
        <small>Filed by ${esc(d.filedBy)} — ${esc(d.reason)}</small>
        ${d.resolution ? `<small style="color:var(--green)">Resolution: ${esc(d.resolution)}</small>` : ""}
      </div>
      <div class="row-actions">
        ${badge(d.status)}
        ${d.status !== "Resolved" ? `<button class="btn btn-small" data-action="resolve-dispute-modal" data-id="${esc(d.id)}">Resolve dispute</button>` : ""}
      </div>
    </div>`).join("") : `<div class="empty-state">No disputes recorded.</div>`}
  </section>`;
}

function computeAnalytics() {
  const valid = state.transactions.filter((t) => t.status === "Completed");
  const byCategory = {};
  const byLocation = {};
  const byMonth = {};

  for (const t of valid) {
    const cat = t.category || "Other";
    const loc = (t.location || "Unknown").split(",")[0].trim();
    const month = t.month || (t.date ? t.date.slice(-8) : "2026-12");
    const qtyKg = (t.unit || "kg") === "kg" ? (Number(t.quantity) || parseFloat(t.weight) || 0) : 0;
    const total = Number(t.total) || 0;

    if (!byCategory[cat]) byCategory[cat] = { label: cat, kg: 0, count: 0, value: 0 };
    byCategory[cat].kg += qtyKg;
    byCategory[cat].count += 1;
    byCategory[cat].value += total;

    if (!byLocation[loc]) byLocation[loc] = { label: loc, kg: 0, count: 0, value: 0 };
    byLocation[loc].kg += qtyKg;
    byLocation[loc].count += 1;
    byLocation[loc].value += total;

    if (!byMonth[month]) byMonth[month] = { label: month, kg: 0, count: 0, value: 0 };
    byMonth[month].kg += qtyKg;
    byMonth[month].count += 1;
    byMonth[month].value += total;
  }

  return {
    categories: Object.values(byCategory).sort((a, b) => b.kg - a.kg || b.value - a.value),
    locations: Object.values(byLocation).sort((a, b) => b.kg - a.kg || b.value - a.value),
    months: Object.values(byMonth).sort((a, b) => a.label.localeCompare(b.label))
  };
}

function renderBarRows(rows) {
  if (!rows.length) return `<div class="empty-state">No transaction data yet.</div>`;
  const maxVal = Math.max(1, ...rows.map((r) => r.kg || r.count));
  return `<div class="chart-rows">${rows.map((r) => {
    const metric = r.kg > 0 ? r.kg : r.count;
    const pct = Math.max(6, Math.round((metric / maxVal) * 100));
    return `<div class="chart-row">
      <div class="chart-row-head"><span>${esc(r.label)}</span><strong>${r.kg.toLocaleString("en-US")} kg · ${r.count} deal(s) · ${money(r.value)}</strong></div>
      <div class="chart-track"><div class="chart-bar" style="width:${pct}%"></div></div>
    </div>`;
  }).join("")}</div>`;
}

function reportsPage() {
  const analytics = computeAnalytics();
  const maxMonthKg = Math.max(1, ...analytics.months.map((m) => m.kg || m.count));
  const completedValue = state.transactions.filter((t) => t.status === "Completed").reduce((s, t) => s + (Number(t.total) || 0), 0);

  return `${heading("Analytics & CSV Export", "Live government monitoring by category, location, and month.", `<button class="btn" data-action="export-report">↓ Export CSV</button>`)}
  <div class="cards-grid">
    ${statCard("Total recycled", `${totalRecycledKg().toLocaleString("en-US")} kg`, "completed kg deals", "♻")}
    ${statCard("Completed value", money(completedValue), "verified volume", "↗")}
    ${statCard("Active categories", analytics.categories.length, "traded categories", "▤")}
    ${statCard("Cities covered", analytics.locations.length, "active locations", "⌖")}
  </div>
  <div class="two-col">
    <section class="panel"><div class="panel-head"><div><div class="panel-title">By Category</div><div class="panel-subtitle">Kilograms, deal count, and IDR value</div></div></div>${renderBarRows(analytics.categories)}</section>
    <section class="panel"><div class="panel-head"><div><div class="panel-title">By Location</div><div class="panel-subtitle">Regional recycling activity</div></div></div>${renderBarRows(analytics.locations)}</section>
  </div>
  <section class="panel">
    <div class="panel-head"><div><div class="panel-title">By Month</div><div class="panel-subtitle">Monthly recycled weight and deal activity</div></div></div>
    ${analytics.months.length ? `<div class="report-chart"><div class="report-bars">${analytics.months.map((m) => {
      const h = Math.max(12, Math.round(((m.kg || m.count) / maxMonthKg) * 100));
      return `<div class="bar-group"><span>${m.kg} kg</span><div class="bar-stack"><div class="bar-fill" style="height:${h}%"></div></div><small>${esc(m.label)}</small></div>`;
    }).join("")}</div></div>` : `<div class="empty-state">No monthly data yet.</div>`}
  </section>`;
}

function settingsPage() {
  const collected = state.payments.filter((p) => p.status === "Completed").reduce((sum, p) => sum + (p.fee || 0), 0);
  return `${heading("Fee settings", "The buyer pays this fee on top of the price. Changes apply to new deals only.")}
  <div class="cards-grid">${statCard("Current fee", `${state.feePercent}%`, "of each deal", "⚙")}${statCard("Fee from completed deals", money(collected), "government revenue", "◇")}</div>
  <section class="panel"><form data-form="settings" class="extend-row"><div class="field"><label>Fee (%)</label><input class="form-control" name="feePercent" type="number" min="0" max="20" step="0.1" value="${state.feePercent}" required></div><button class="btn" type="submit">Save</button></form></section>`;
}

function renderPage() {
  if (state.page === "demands" && state.activeRole === "buyer") return demandsPage() + matchPanel();
  const p = state.page;
  if (p === "overview") return overviewPage();
  if (p === "listings") return buyerListingsPage();
  if (p === "demands") return demandsPage();
  if (p === "offers") return offersPage();
  if (p === "transactions") return transactionsPage();
  if (p === "payments") return paymentsPage();
  if (p === "inventory") return inventoryPage();
  if (p === "browse") return browsePage();
  if (p === "myoffers") return myOffersPage();
  if (p === "earnings") return earningsPage();
  if (p === "verification") return verificationPage();
  if (p === "listings-admin") return adminListingsPage();
  if (p === "users") return usersPage();
  if (p === "disputes") return disputesPage();
  if (p === "reports") return reportsPage();
  if (p === "settings") return settingsPage();
  return overviewPage();
}

function overviewPage() {
  if (state.activeRole === "admin") return adminOverview();
  if (state.activeRole === "seller") return sellerOverview();
  return buyerOverview();
}

function render() {
  const app = document.getElementById("app");
  if (state.page === "verification-status") app.innerHTML = verificationStatusPage();
  else if (["home", "register", "login"].includes(state.page)) app.innerHTML = publicPage();
  else app.innerHTML = appShell();
}

function setPage(page) {
  // Signed-out visitors only see public pages; unapproved users only their status page.
  if (!["home", "register", "login"].includes(page)) {
    const user = state.users.find((u) => u.id === state.currentUserId);
    if (!user) page = "login";
    else if (!isApprovedUser(user)) page = "verification-status";
  }
  mobileSidebarOpen = false;
  state.page = page;
  if (page === "home") return render();
  if (["home", "register", "login", "verification-status"].includes(page)) {
    render();
    if (page === "register") openForm("register");
    if (page === "login") openForm("login");
    return;
  }
  const rolePages = { buyer: ["listings", "demands", "offers", "payments"], seller: ["inventory", "browse", "myoffers", "earnings"], admin: ["verification", "listings-admin", "users", "disputes", "reports", "settings"] };
  if (Object.entries(rolePages).some(([role, pages]) => role !== state.activeRole && pages.includes(page))) state.page = "overview";
  render();
}

/* Modals & Dynamic Category/Item Controls */
function openModal(html) {
  const content = document.getElementById("modal-content");
  content.innerHTML = html;
  const backdrop = document.getElementById("modal-backdrop");
  backdrop.classList.add("open");
  backdrop.setAttribute("aria-hidden", "false");
  const first = backdrop.querySelector("input,select,textarea,button:not(.modal-close)");
  if (first) setTimeout(() => first.focus(), 30);
}

function closeModal() {
  const backdrop = document.getElementById("modal-backdrop");
  backdrop.classList.remove("open");
  backdrop.setAttribute("aria-hidden", "true");
}

function modalForm(title, description, fieldsHtml, submitLabel, formType) {
  openModal(`<div class="modal-kicker">EcoMarket</div><h2 id="modal-title">${title}</h2><p class="modal-intro">${description}</p><form data-form="${formType}"><div class="form-grid">${fieldsHtml}</div><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button type="submit" class="btn">${submitLabel}</button></div></form>`);
}

function materialSelectorFields(defaultCategory = "Plastic") {
  const info = MAT.getCategoryInfo(defaultCategory) || MAT.CATEGORIES[0];
  const items = info.items || [];
  const warning = MAT.getSafetyWarning(defaultCategory);
  return `
    <div class="field"><label>Category</label>
      <select class="form-control" name="category" data-category-select>
        ${MAT.CATEGORIES.map((c) => `<option value="${esc(c.name)}" ${c.name === defaultCategory ? "selected" : ""}>${esc(c.name)}${c.hazardous ? " (Hazardous)" : ""}</option>`).join("")}
      </select>
    </div>
    <div class="field" data-item-wrapper>
      <label>Item</label>
      <select class="form-control" name="item" data-item-select ${info.customItem ? "style='display:none'" : ""}>
        ${items.map((it) => `<option value="${esc(it)}">${esc(it)}</option>`).join("")}
      </select>
      <input class="form-control" name="customItem" data-custom-item placeholder="Type item name..." style="display:${info.customItem ? "block" : "none"}" ${info.customItem ? "required" : ""}>
    </div>
    <div class="field full" data-hazard-box style="display:${warning ? "flex" : "none"}">
      <div class="hazard-banner"><strong>⚠ Hazardous Material Warning</strong><span data-hazard-text>${esc(warning)}</span></div>
    </div>
  `;
}

function syncCategoryControls(form) {
  const catSelect = form.querySelector("[data-category-select]");
  if (!catSelect) return;
  const info = MAT.getCategoryInfo(catSelect.value);
  const itemSelect = form.querySelector("[data-item-select]");
  const customInput = form.querySelector("[data-custom-item]");
  const unitSelect = form.querySelector('select[name="unit"]');
  const hazardBox = form.querySelector("[data-hazard-box]");
  const hazardText = form.querySelector("[data-hazard-text]");

  if (info?.customItem) {
    itemSelect.style.display = "none";
    customInput.style.display = "block";
    customInput.required = true;
  } else {
    itemSelect.style.display = "block";
    customInput.style.display = "none";
    customInput.required = false;
    itemSelect.innerHTML = (info?.items || []).map((it) => `<option value="${esc(it)}">${esc(it)}</option>`).join("");
  }

  if (unitSelect && info?.defaultUnit) unitSelect.value = info.defaultUnit;
  const warn = MAT.getSafetyWarning(catSelect.value);
  if (hazardBox) {
    hazardBox.style.display = warn ? "flex" : "none";
    if (hazardText) hazardText.textContent = warn;
  }
}

function workflowSteps(status) {
  const steps = [
    "Offer accepted",
    "Pickup confirmed",
    "Weighing recorded",
    "Buyer confirms weight",
    "Buyer payment",
    "Seller confirms & complete"
  ];
  const map = {
    "Offer accepted": 1,
    "Pickup confirmed": 2,
    "Awaiting buyer confirmation": 3,
    "Disputed": 3,
    "Awaiting payment": 4,
    "Awaiting seller confirmation": 5,
    "Completed": 6
  };
  const active = map[status] || 0;
  return `<div class="activity-list">${steps.map((step, i) => `<div class="activity-item"><span class="activity-icon" style="${i < active ? "background:#e3eef7;color:#1A3D63" : ""}">${i < active ? "✓" : i + 1}</span><div class="activity-copy"><strong>${step}</strong><small>${i < active ? "Done" : i === active ? (status === "Disputed" ? "Paused (Disputed)" : "Next step") : "Pending"}</small></div></div>`).join("")}</div>`;
}

function openForm(type, id) {
  if (type === "register") {
    modalForm(
      "Create EcoMarket Account",
      "Register as a buyer or seller. A government admin will approve your account before trading.",
      `<div class="field full"><label>Account role</label><div class="radio-cards"><label class="radio-card"><input type="radio" name="role" value="buyer" checked> ♙ Buyer</label><label class="radio-card"><input type="radio" name="role" value="seller"> ♻ Seller</label></div></div>
       <div class="field"><label>Full name / Business</label><input class="form-control" name="name" required placeholder="e.g. Nadia Putri"></div>
       <div class="field"><label>Email</label><input class="form-control" name="email" type="email" required placeholder="name@email.com"></div>
       <div class="field"><label>City / Location</label><select class="form-control" name="location"><option>Cikarang</option><option>Bekasi</option></select></div>
       <div class="field"><label>Password</label><input class="form-control" name="password" type="password" required minlength="8" placeholder="Min 8 characters"></div>`,
      "Register",
      "register"
    );
  } else if (type === "login") {
    modalForm(
      "Sign in to EcoMarket",
      "Use the email and password you registered with.",
      `<div class="field full"><label>Email</label><input class="form-control" name="email" type="email" autocomplete="email" required></div>
       <div class="field full"><label>Password</label><input class="form-control" name="password" type="password" autocomplete="current-password" required></div>`,
      "Sign in",
      "login"
    );
  } else if (type === "demand") {
    modalForm(
      "Create Material Demand",
      "Specify what you need, target price, location, and deadline.",
      `${materialSelectorFields("Plastic")}
       <div class="field"><label>Title / Short description</label><input class="form-control" name="title" required placeholder="e.g. Clean clear PET bottles"></div>
       <div class="field"><label>Unit</label><select class="form-control" name="unit"><option value="kg">kg</option><option value="piece">piece</option></select></div>
       <div class="field"><label>Quantity needed</label><input class="form-control" name="amount" type="number" min="1" required placeholder="100"></div>
       <div class="field"><label>Target price / unit (IDR)</label><input class="form-control" name="price" type="number" min="1" required placeholder="4500"></div>
       <div class="field"><label>Location</label><select class="form-control" name="location"><option>Cikarang</option><option ${currentUser().location === "Bekasi" ? "selected" : ""}>Bekasi</option></select></div>
       <div class="field"><label>Search radius</label><select class="form-control" name="radius"><option value="25">25 km (Cikarang + Bekasi)</option><option value="15">15 km (same area only)</option></select></div>
       <div class="field"><label>Deadline</label><input class="form-control" name="deadline" type="date" required></div>
       <div class="field full"><label>Notes (optional)</label><textarea class="form-control" name="note" placeholder="Quality or packaging requirements..."></textarea></div>`,
      "Publish demand",
      "demand"
    );
  } else if (type === "upload") {
    pendingPhotoDataUrl = "";
    modalForm(
      "Add Seller Listing",
      "List sorted waste or used items for buyers to discover.",
      `${materialSelectorFields("Plastic")}
       <div class="field"><label>Listing title</label><input class="form-control" name="title" required placeholder="e.g. Sorted PET bottles"></div>
       <div class="field"><label>Condition</label><select class="form-control" name="condition">${MAT.CONDITIONS.map((c) => `<option>${esc(c)}</option>`).join("")}</select></div>
       <div class="field"><label>Quantity</label><input class="form-control" name="amount" type="number" min="1" required placeholder="50"></div>
       <div class="field"><label>Unit</label><select class="form-control" name="unit"><option value="kg">kg</option><option value="piece">piece</option></select></div>
       <div class="field"><label>Price / unit (IDR)</label><input class="form-control" name="price" type="number" min="1" required placeholder="4200"></div>
       <div class="field"><label>Location</label><select class="form-control" name="location"><option>Cikarang</option><option ${currentUser().location === "Bekasi" ? "selected" : ""}>Bekasi</option></select></div>
       <div class="field full"><label>Photo (required)</label><input class="form-control" type="file" accept="image/jpeg,image/png" data-photo-input><img class="photo-preview" id="photo-preview" alt="Listing preview"></div>
       <div class="field full"><label>Description</label><textarea class="form-control" name="note" placeholder="Describe condition, packaging, or pickup notes..."></textarea></div>`,
      "Publish listing",
      "upload"
    );
  } else if (type === "offer") {
    const demand = state.demands.find((d) => d.id === id);
    if (!demand) return toast("Demand not found.", "warning");
    const unit = demand.unit || "kg";
    const remaining = Math.max(1, (Number(demand.amount) || 0) - (Number(demand.collected) || 0));
    modalForm(
      "Send Offer to Buyer",
      `Offer for ${esc(demand.title)} (${esc(demand.buyer)}).`,
      `<div class="field"><label>Quantity (${esc(unit)})</label><input class="form-control" name="quantity" type="number" min="1" max="${demand.amount}" required value="${remaining}"></div>
       <div class="field"><label>Offer price / ${esc(unit)} (IDR)</label><input class="form-control" name="price" type="number" min="1" required value="${demand.price}"></div>
       <div class="field full"><label>Message</label><textarea class="form-control" name="note" placeholder="Availability and pickup timing..."></textarea></div>`,
      "Send offer",
      "offer"
    );
    document.querySelector('[data-form="offer"]').dataset.demandId = id;
  } else if (type === "offer-listing") {
    const listing = state.materials.find((m) => m.id === id);
    if (!listing) return toast("Listing not found.", "warning");
    const unit = listing.unit || "kg";
    modalForm(
      "Make Offer on Listing",
      `Offer for ${esc(listing.title)} by ${esc(listing.seller)}.`,
      `${MAT.isHazardous(listing.category) ? `<div class="field full"><div class="hazard-banner"><strong>⚠ Hazardous Material Warning</strong>${esc(MAT.HAZARDOUS_WARNING)}</div></div>` : ""}
       <div class="field"><label>Quantity (${esc(unit)})</label><input class="form-control" name="quantity" type="number" min="1" max="${listing.amount}" required value="${listing.amount}"></div>
       <div class="field"><label>Offer price / ${esc(unit)} (IDR)</label><input class="form-control" name="price" type="number" min="1" required value="${listing.price}"></div>
       <div class="field full"><label>Message</label><textarea class="form-control" name="note" placeholder="Proposed pickup date or notes..."></textarea></div>`,
      "Send offer",
      "offer-listing"
    );
    document.querySelector('[data-form="offer-listing"]').dataset.listingId = id;
  } else if (type === "counter") {
    const offer = state.offers.find((o) => o.id === id);
    if (!offer) return;
    if (offer.rounds >= 3) return toast("Maximum 3 negotiation rounds reached.", "warning");
    const unit = offer.unit || "kg";
    modalForm(
      "Send Counteroffer",
      `Round ${offer.rounds + 1} of 3 maximum rounds.`,
      `<div class="field"><label>Counter price / ${esc(unit)} (IDR)</label><input class="form-control" name="price" type="number" min="1" required value="${offer.price}"></div>
       <div class="field"><label>Quantity (${esc(unit)})</label><input class="form-control" name="quantity" type="number" min="1" required value="${offer.quantity}"></div>
       <div class="field full"><label>Note</label><textarea class="form-control" name="note" placeholder="Explain your counteroffer..."></textarea></div>`,
      "Send counteroffer",
      "counter"
    );
    document.querySelector('[data-form="counter"]').dataset.offerId = id;
  } else if (type === "demand-detail") {
    const d = state.demands.find((x) => x.id === id);
    if (!d) return;
    const unit = d.unit || "kg";
    openModal(`<div class="modal-kicker">Demand Details</div><h2 id="modal-title">${esc(d.title)}</h2><p class="modal-intro">${esc(d.id.slice(0, 8))} · ${esc(d.category)} / ${esc(d.item)}</p>
      ${MAT.isHazardous(d.category) ? `<div class="hazard-banner"><strong>⚠ Hazardous Material Warning</strong>${esc(MAT.HAZARDOUS_WARNING)}</div>` : ""}
      <div class="impact-summary" style="border-top:0;padding-top:0"><div><span>Needed</span><strong>${d.amount} ${esc(unit)}</strong></div><div><span>Collected</span><strong>${d.collected || 0} ${esc(unit)}</strong></div><div><span>Target price</span><strong>${money(d.price)} / ${esc(unit)}</strong></div><div><span>Status</span><strong>${esc(d.status)}</strong></div></div>
      ${d.status === "Open" && d.buyer === currentUser().name ? `<form data-form="extend" data-id="${esc(d.id)}" class="extend-row"><div class="field"><label>New deadline</label><input class="form-control" type="date" name="deadline" min="${esc(d.deadline)}" required></div><button class="btn btn-outline" type="submit">Extend deadline</button></form>` : ""}
      <div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">${d.status === "Open" ? "Keep matching" : "Close"}</button>${d.status === "Open" && d.buyer === currentUser().name ? `${d.collected > 0 ? `<button class="btn" data-action="close-demand" data-id="${esc(d.id)}">Accept partial &amp; close</button>` : ""}<button class="btn btn-danger" data-action="cancel-demand" data-id="${esc(d.id)}">Cancel remaining</button>` : ""}</div>`);
  } else if (type === "user-detail") {
    const u = state.users.find((x) => String(x.id) === String(id));
    if (u) {
      openModal(`<div class="modal-kicker">Account Details</div><h2 id="modal-title">${esc(u.name)}</h2><p class="modal-intro">${roleTitle(u.role)} · ${esc(u.location)}</p><div class="verification-card"><div class="verification-symbol">♙</div><div><h3>${badge(u.status)}</h3><p>${esc(u.email)}</p></div></div><div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">Close</button></div>`);
    }
  }
}

function notificationsModal() {
  openModal(`<div class="modal-kicker">Activity</div><h2 id="modal-title">Notifications</h2><div class="activity-list">${state.notifications.map((n) => `<div class="activity-item"><span class="activity-icon">${esc(n.icon)}</span><div class="activity-copy"><strong>${esc(n.title)}</strong><small>${esc(n.detail)}</small></div></div>`).join("") || `<div class="empty-state">No notifications yet.</div>`}</div><div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">Close</button></div>`);
}

function workflowInfo() {
  openModal(`<div class="modal-kicker">Marketplace Flow</div><h2 id="modal-title">EcoMarket Deal Flow</h2><p class="modal-intro">Register → Admin approves → Demand or listing → Offer → Accept → Pickup → Weighing → Buyer confirms or disputes → Payment → Seller confirms → Completed</p><div class="flow-guide">${workflowSteps("")}</div><div class="modal-actions"><button class="btn btn-outline" data-action="close-modal">Got it</button></div>`);
}

/* Filtering */
function applyBuyerListingFilters() {
  const grid = document.getElementById("buyer-listings-grid");
  if (!grid) return;
  const query = (document.querySelector('[data-filter-listing="query"]')?.value || "").toLowerCase();
  const category = document.querySelector('[data-filter-listing="category"]')?.value || "";
  const location = document.querySelector('[data-filter-listing="location"]')?.value || "";
  const maxPriceRaw = document.querySelector('[data-filter-listing="maxPrice"]')?.value;
  const maxPrice = maxPriceRaw ? Number(maxPriceRaw) : Infinity;

  const filtered = state.materials.filter((m) => {
    if (m.status !== "Available") return false;
    if (category && (m.category || "") !== category) return false;
    if (location && (m.location || "") !== location) return false;
    if (Number(m.price) > maxPrice) return false;
    if (query) {
      const hay = `${m.title} ${m.category} ${m.item} ${m.location} ${m.seller} ${m.condition}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  grid.innerHTML = filtered.length ? filtered.map((m) => listingCardHtml(m, "buyer")).join("") : `<div class="empty-state"><b>No matching listings</b>Try broadening your category, location, or price filters.</div>`;
}

function applySellerBrowseFilters() {
  const container = document.getElementById("browse-demands-table");
  if (!container) return;
  const query = (document.querySelector('[data-search="browse"]')?.value || "").toLowerCase();
  const category = document.querySelector('[data-filter="browse-category"]')?.value || "";
  const location = document.querySelector('[data-filter="browse-location"]')?.value || "";

  const rows = state.demands.filter((d) => {
    if (["Completed", "Cancelled"].includes(d.status)) return false;
    if (category && (d.category || "") !== category) return false;
    if (location && (d.location || "") !== location) return false;
    if (query) {
      const hay = `${d.title} ${d.category} ${d.item} ${d.location} ${d.buyer}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
  container.innerHTML = demandTable(rows, "browse");
}

function rerenderList(kind, query) {
  const q = String(query || "").toLowerCase();
  if (kind === "demands") {
    const statusFilter = document.querySelector('[data-filter="demands"]')?.value || "All";
    const rows = state.demands.filter((d) =>
      d.buyer === currentUser().name &&
      (statusFilter === "All" || d.status === statusFilter) &&
      `${d.title} ${d.item} ${d.id}`.toLowerCase().includes(q)
    );
    const node = document.getElementById("demand-list");
    if (node) node.innerHTML = demandTable(rows, "buyer");
  } else if (kind === "transactions") {
    const role = state.activeRole;
    const rows = state.transactions.filter((t) =>
      (role === "admin" || (role === "buyer" ? t.buyer === currentUser().name : t.seller === currentUser().name)) &&
      `${t.id} ${t.title || t.item} ${t.category} ${t.location}`.toLowerCase().includes(q)
    );
    const node = document.getElementById("transaction-list");
    if (node) node.innerHTML = transactionTable(rows, role);
  } else if (kind === "users") {
    document.querySelectorAll("tbody tr").forEach((row) => {
      row.hidden = !row.textContent.toLowerCase().includes(q);
    });
  } else if (kind === "browse") {
    applySellerBrowseFilters();
  }
}

/* AI Assistant Submission */
async function sendAiQuestion(question) {
  const clean = String(question || "").trim();
  if (!clean || aiBusy) return;
  const role = state.activeRole === "seller" ? "seller" : "buyer";
  aiMessages[role] = [...(aiMessages[role] || []), { sender: "user", text: clean }];
  aiBusy = true;
  render();
  scrollAiMessages();

  try {
    const response = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: clean, role })
    });
    const result = await response.json();
    aiMessages[role].push({
      sender: "bot",
      text: result.reply || result.error || "Sorry, I couldn't answer that right now."
    });
  } catch (error) {
    aiMessages[role].push({ sender: "bot", text: "Unable to reach EcoMarket AI right now." });
  } finally {
    aiBusy = false;
    render();
    scrollAiMessages();
  }
}

function scrollAiMessages() {
  const box = document.getElementById("ai-messages");
  if (box) box.scrollTop = box.scrollHeight;
}

/* Photo Resize Helper */
function readCompressedImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 640;
        const scale = Math.min(1, maxW / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* CSV Export */
function exportAdminCsv() {
  const analytics = computeAnalytics();
  const lines = ["Section,Label,Kg,Deals,Total_IDR,Status,Date"];
  for (const t of state.transactions) {
    lines.push([
      "Transaction",
      `"${String(t.title || t.item).replace(/"/g, '""')}"`,
      (t.unit || "kg") === "kg" ? (Number(t.quantity) || 0) : 0,
      1,
      Number(t.total) || 0,
      `"${t.status}"`,
      `"${t.date}"`
    ].join(","));
  }
  for (const c of analytics.categories) lines.push(`Category,"${c.label}",${c.kg},${c.count},${c.value},,`);
  for (const l of analytics.locations) lines.push(`Location,"${l.label}",${l.kg},${l.count},${l.value},,`);
  for (const m of analytics.months) lines.push(`Month,"${m.label}",${m.kg},${m.count},${m.value},,`);

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "ecomarket-recycling-report.csv";
  link.click();
  URL.revokeObjectURL(link.href);
  toast("CSV report exported.");
}

/* Event Listeners */
document.addEventListener("click", (event) => {
  const pageButton = event.target.closest("[data-page]");
  if (pageButton) {
    event.preventDefault();
    setPage(pageButton.dataset.page);
    return;
  }

  const tab = event.target.closest("[data-tab]");
  if (tab) {
    tab.parentElement.querySelectorAll(".pill-tab").forEach((t) => t.classList.toggle("active", t === tab));
    const rows = state.offers.filter((o) => o.buyer === currentUser().name);
    const filtered = tab.dataset.tab === "offers-waiting" ? rows.filter((o) => o.status === "Waiting")
      : tab.dataset.tab === "offers-accepted" ? rows.filter((o) => o.status === "Accepted") : rows;
    const target = document.getElementById("offers-list");
    if (target) target.innerHTML = offersTable(filtered, "buyer");
    return;
  }

  const actionBtn = event.target.closest("[data-action]");
  if (!actionBtn) return;
  const { action, id } = actionBtn.dataset;

  if (action === "close-modal") closeModal();
  else if (action === "toggle-sidebar") { mobileSidebarOpen = !mobileSidebarOpen; render(); }
  else if (action === "close-sidebar") { mobileSidebarOpen = false; render(); }
  else if (action === "toggle-ai") { aiOpen = !aiOpen; render(); scrollAiMessages(); }
  else if (action === "ai-chip") { sendAiQuestion(actionBtn.dataset.question); }
  else if (action === "logout") {
    api("/api/auth/logout").then(() => location.reload());
  } else if (action === "check-status") {
    loadState().then((user) => { state.page = pageFor(user); render(); });
  } else if (action === "accept-offer" || action === "decline-offer") {
    send(`/api/offers/${id}/${action === "accept-offer" ? "accept" : "reject"}`, {}, action === "accept-offer" ? "Offer accepted. Stock is reserved." : "Offer rejected.");
  } else if (action === "remove-listing" || action === "remove-own-listing") {
    send(`/api/listings/${id}/remove`, {}, "Listing removed.");
  } else if (action === "cancel-demand") {
    send(`/api/demands/${id}/cancel`, {}, "Demand cancelled.");
  } else if (action === "close-demand") {
    send(`/api/demands/${id}/close`, {}, "Demand closed with the amount received.");
  } else if (action === "invite") {
    send(`/api/demands/${id}/invite`, { sellerId: actionBtn.dataset.seller }, "Seller invited.");
  } else if (action === "explain") {
    explainMatch(id);
  } else if (action === "transaction-detail") {
    txModal(id);
  } else if (action === "resolve-dispute-modal") {
    txModal(state.disputes.find((d) => d.id === id)?.transactionId);
  } else if (action === "create-demand") {
    openForm("demand");
  } else if (action === "upload-waste") {
    openForm("upload");
  } else if (action === "send-offer") {
    if (!isApprovedUser()) return toast("Your account must be approved by an admin first.", "warning");
    openForm("offer", id);
  } else if (action === "offer-listing") {
    if (!isApprovedUser()) return toast("Your account must be approved by an admin first.", "warning");
    openForm("offer-listing", id);
  } else if (action === "counter-offer") openForm("counter", id);
  else if (action === "demand-detail") openForm("demand-detail", id);
  else if (action === "user-detail") openForm("user-detail", id);
  else if (action === "notifications") {
    notificationsModal();
    if (state.notifications.some((n) => n.unread)) api("/api/notifications/read").then(() => state.notifications.forEach((n) => (n.unread = false)));
  }
  else if (action === "workflow-info") workflowInfo();
  else if (action === "export-report") exportAdminCsv();
  else if (action === "verify-user") {
    send(`/api/admin/users/${encodeURIComponent(id)}/review`, { decision: "approve" }, "Account approved.");
  } else if (action === "reject-user") {
    openModal(`<div class="modal-kicker">Account review</div><h2 id="modal-title">Reject account</h2><p class="modal-intro">The user sees this reason and can fix and resubmit.</p><form data-form="reject" data-id="${esc(id)}"><div class="field"><label>Reason</label><textarea class="form-control" name="reason" required maxlength="500"></textarea></div><div class="modal-actions"><button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button><button class="btn btn-danger" type="submit">Reject account</button></div></form>`);
  }
});

document.addEventListener("input", (event) => {
  if (event.target.matches("[data-search]")) rerenderList(event.target.dataset.search, event.target.value);
  if (event.target.matches("[data-filter-listing]")) applyBuyerListingFilters();
});

document.addEventListener("change", async (event) => {
  if (event.target.matches("[data-category-select]")) {
    syncCategoryControls(event.target.closest("form"));
  } else if (event.target.matches("[data-photo-input]")) {
    const file = event.target.files?.[0];
    if (file) {
      try {
        pendingPhotoDataUrl = await readCompressedImage(file);
        const preview = document.getElementById("photo-preview");
        if (preview) {
          preview.src = pendingPhotoDataUrl;
          preview.classList.add("visible");
        }
      } catch {
        toast("Could not read that image file.", "warning");
      }
    }
  } else if (event.target.matches('[data-filter="demands"]')) {
    rerenderList("demands", document.querySelector('[data-search="demands"]')?.value || "");
  } else if (event.target.matches('[data-filter="browse-category"], [data-filter="browse-location"]')) {
    applySellerBrowseFilters();
  } else if (event.target.matches("[data-filter-listing]")) {
    applyBuyerListingFilters();

  }
});

document.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-form]");
  if (!form) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  const type = form.dataset.form;

  if (type === "ai-chat") {
    const input = form.querySelector('input[name="question"]');
    const q = input?.value || "";
    if (input) input.value = "";
    await sendAiQuestion(q);
    return;
  }

  if (type === "extend") return send(`/api/demands/${form.dataset.id}/extend`, data, "Deadline extended.");
  if (type === "settings") return send("/api/admin/settings", data, "Fee updated. It applies to new deals.");
  if (type === "reject") {
    if (!(await api(`/api/admin/users/${form.dataset.id}/review`, { decision: "reject", reason: data.reason }))) return;
    await loadState();
    closeModal();
    render();
    return toast("Account rejected.");
  }
  if (type === "tx") {
    const file = form.querySelector('input[type="file"]')?.files[0];
    delete data.file;
    if (file) data.photo = await readCompressedImage(file);
    return send(`/api/transactions/${form.dataset.id}/${form.dataset.step}`, data, "Saved.");
  }
  if (type === "upload") {
    if (!pendingPhotoDataUrl) return toast("Please add a photo of your waste.", "warning");
    data.photo = pendingPhotoDataUrl;
  }
  const urls = { demand: "/api/demands", upload: "/api/listings", offer: "/api/offers", "offer-listing": "/api/offers", counter: `/api/offers/${form.dataset.offerId}/counter` };
  if (urls[type]) {
    await send(urls[type], { ...data, ...form.dataset }, "Saved.");
    if (type === "upload") pendingPhotoDataUrl = "";
    return;
  }

  if (type === "register") {
    const result = await api("/api/auth/register", data);
    if (!result) return;
    closeModal();
    toast(result.message);
  } else if (type === "resubmit") {
    if (!(await api("/api/auth/resubmit", data))) return;
    state.page = pageFor(await loadState());
    render();
    toast("Sent for review again.");
  } else if (type === "login") {
    if (!(await api("/api/auth/login", data))) return;
    const user = await loadState();
    state.page = pageFor(user);
    closeModal();
    render();
    if (user) toast(`Signed in as ${user.name}.`);
  }
});

document.getElementById("modal-backdrop").addEventListener("click", (event) => {
  if (event.target.id === "modal-backdrop") closeModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
});

async function start() {
  state.page = pageFor(await loadState());
  render();
}

start();
