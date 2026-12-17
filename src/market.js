const { createStorage } = require("./files");
const { rankListings } = require("./match");
const { explainMatches } = require("./ai");

const storage = createStorage();
const LABELS = { accepted: "Offer accepted", scheduled: "Pickup confirmed", recorded: "Awaiting seller confirmation", disputed: "Disputed", collected: "Awaiting payment", paid: "Payment sent", completed: "Completed", cancelled: "Cancelled" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const names = "buyer:profiles!buyer_id(name),seller:profiles!seller_id(name)";

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status, expose: true });
}
const text = (value) => String(value || "").trim().slice(0, 200) || fail("Please complete all fields.");
const positive = (value) => (Number(value) > 0 ? Number(value) : fail("Numbers must be greater than zero."));
const id = (value) => (UUID.test(value) ? value : fail("Not found.", 404));

const empty = () => ({ materials: [], demands: [], offers: [], transactions: [], payments: [], disputes: [], notifications: [], invites: [], matches: {}, feePercent: 0 });
const showDemand = (d) => ({ ...d, amount: d.quantity, collected: d.fulfilled, date: d.deadline, radius: Number(d.radius_km), buyer: d.buyer.name, seller: "",
  status: { open: "Open", fulfilled: "Completed", closed_partial: "Closed partial", cancelled: "Cancelled" }[d.status] });
const showListing = (l, links) => ({ ...l, amount: l.quantity - l.reserved, seller: l.seller.name, status: "Available", photo: links[l.photo_path] || "" });
const listingsQuery = "/listings?status=eq.available&select=*,seller:profiles!seller_id(name)&order=created_at.desc";
const demandsQuery = "/demands?select=*,buyer:profiles!buyer_id(name)&order=created_at.desc";

async function marketState(db, me) {
  const inbox = me ? await db.rest(`/notifications?user_id=eq.${me.id}&select=*&order=created_at.desc&limit=30`) : [];
  const notifications = inbox.map((n) => ({ id: n.id, title: n.title, detail: n.detail || "", unread: !n.read_at, icon: "•" }));
  // Guests and unverified accounts can browse, but see no private data.
  if (!me || me.status !== "verified") {
    const [listings, demands] = await Promise.all([db.rest(listingsQuery), db.rest(`${demandsQuery}&status=eq.open`)]);
    const links = await storage.links(listings.map((l) => l.photo_path).filter(Boolean));
    const hide = ({ seller_id, buyer_id, photo_path, ...row }) => row;
    return { ...empty(), notifications, materials: listings.map((l) => hide(showListing(l, links))), demands: demands.map((d) => hide(showDemand(d))) };
  }
  const mine = me.role === "admin" ? "" : `&or=(buyer_id.eq.${me.id},seller_id.eq.${me.id})`;
  const [listings, demands, offers, deals, invites, settings] = await Promise.all([
    db.rest(listingsQuery),
    db.rest(demandsQuery),
    db.rest(`/offers?select=*,${names},demand:demands(*),listing:listings(*)&order=created_at.desc${mine}`),
    db.rest(`/transactions?select=*,${names},offer:offers(demand_id,listing_id,demand:demands(*),listing:listings(*))&order=created_at.desc${mine}`),
    db.rest("/invites?select=*"),
    db.rest("/settings?select=fee_percent")
  ]);
  const ids = deals.map((t) => t.id);
  const inList = `transaction_id=in.(${ids.join(",")})`;
  const [payments, disputes] = ids.length ? await Promise.all([db.rest(`/payments?${inList}`), db.rest(`/disputes?${inList}&select=*,filer:profiles!filed_by(name)`)]) : [[], []];
  const links = await storage.links([...listings.map((l) => l.photo_path), ...deals.map((t) => t.handover_photo_path), ...payments.map((p) => p.proof_path)].filter(Boolean));
  const about = (row) => row.demand || row.listing;
  const deal = (tid) => deals.find((t) => t.id === tid);
  const matches = {};
  for (const d of demands) if (d.status === "open" && d.buyer_id === me.id) matches[d.id] = rankListings(d, listings);
  return {
    notifications,
    matches,
    feePercent: Number(settings[0]?.fee_percent || 0),
    invites: invites.filter((i) => i.seller_id === me.id || demands.some((d) => d.id === i.demand_id && d.buyer_id === me.id))
      .map((i) => ({ demandId: i.demand_id, sellerId: i.seller_id })),
    payments: payments.map((p) => ({ id: p.id, transactionId: p.transaction_id, buyer: deal(p.transaction_id).buyer.name, seller: deal(p.transaction_id).seller.name,
      amount: p.amount + p.fee, fee: p.fee, method: "Bank transfer", status: p.confirmed_at ? "Completed" : "Pending confirmation", date: p.created_at.slice(0, 10) })),
    disputes: disputes.map((d) => ({ id: d.id, transactionId: d.transaction_id, filedBy: d.filer.name, reason: d.reason, resolution: d.resolution || "", status: d.status === "resolved" ? "Resolved" : "Under review" })),
    materials: listings.map((l) => showListing(l, links)),
    demands: demands.filter((d) => me.role === "admin" || d.buyer_id === me.id || d.status === "open").map(showDemand),
    offers: offers.map((o) => ({ id: o.id, demandId: o.demand_id || "", listingId: o.listing_id || "", category: about(o).category,
      item: about(o).item, material: about(o).title, unit: about(o).unit, buyer: o.buyer.name, seller: o.seller.name,
      quantity: o.quantity, price: o.price, note: o.note || "", rounds: o.round, lastBy: o.last_by,
      status: { waiting: "Waiting", accepted: "Accepted", rejected: "Rejected" }[o.status] })),
    transactions: deals.map((t) => {
      const a = about(t.offer);
      return { id: t.id, demandId: t.offer.demand_id || "", listingId: t.offer.listing_id || "", title: a.title, item: a.item,
        category: a.category, unit: a.unit, location: a.location, buyer: t.buyer.name, seller: t.seller.name,
        quantity: t.quantity, unitPrice: t.price, weight: `${t.actual_quantity ?? t.quantity} ${a.unit}`, total: Math.round((t.actual_quantity ?? t.quantity) * t.price),
        step: t.status, pickup: t.pickup_at, quality: t.quality, feePercent: Number(t.fee_percent),
        handoverPhoto: links[t.handover_photo_path] || "", proof: links[payments.find((p) => p.transaction_id === t.id)?.proof_path] || "",
        status: LABELS[t.status], month: t.created_at.slice(0, 7), date: t.created_at.slice(0, 10) };
    })
  };
}

function marketRoutes(app, db, signedIn, ai = {}) {
  const action = (url, roles, handler) => app.post(url, signedIn(async (req, res, me) => {
    if (me.status !== "verified" || !roles.includes(me.role)) fail("Your account cannot do this.", 403);
    await handler(req.body || {}, me, req.params);
    res.json({ ok: true });
  }));
  const insert = (table, body) => db.rest(`/${table}`, { method: "POST", body });
  const patch = async (query, body) => {
    const rows = await db.rest(query, { method: "PATCH", body, headers: { Prefer: "return=representation" } });
    if (!rows.length) fail("This can no longer be changed.", 409);
  };
  const area = (value) => (["Cikarang", "Bekasi"].includes(value) ? value : fail("Please choose Cikarang or Bekasi."));
  const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10); // WIB
  const future = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) && value >= today() ? value : fail("The deadline cannot be in the past."));
  const myDemand = (p, me) => `/demands?id=eq.${id(p.id)}&buyer_id=eq.${me.id}&status=eq.open`;
  const item = (b) => ({ title: text(b.title), category: text(b.category), item: text(b.category === "Other" ? b.customItem : b.item),
    unit: text(b.unit), quantity: positive(b.amount), price: Math.round(positive(b.price)), location: area(b.location) });

  action("/api/listings", ["seller"], async (b, me) => {
    const fields = item(b);
    await insert("listings", { ...fields, seller_id: me.id, condition: text(b.condition), note: String(b.note || "").slice(0, 500), photo_path: await storage.save(b.photo) });
  });
  action("/api/transactions/:id/:step", ["buyer", "seller", "admin"], async (b, me, p) => {
    const data = { reason: String(b.reason || "").slice(0, 500), weight: b.weight, quality: String(b.quality || "").slice(0, 100) };
    if (p.step === "propose") data.pickup = `${text(b.pickup)}:00+07:00`;
    if (["dispute", "resolve_approve", "resolve_cancel", "cancel"].includes(p.step)) text(data.reason);
    if (["record", "pay"].includes(p.step)) data.path = await storage.save(b.photo);
    await db.rest("/rpc/tx_action", { method: "POST", body: { p_tx: id(p.id), p_user: me.id, p_action: p.step, p_data: data } });
  });
  action("/api/demands", ["buyer"], (b, me) => insert("demands", { ...item(b), buyer_id: me.id, deadline: future(b.deadline), radius_km: Number(b.radius) === 15 ? 15 : 25 }));
  action("/api/demands/:id/extend", ["buyer"], (b, me, p) => patch(`${myDemand(p, me)}&deadline=lt.${future(b.deadline)}`, { deadline: b.deadline }));
  action("/api/demands/:id/close", ["buyer"], (b, me, p) => patch(`${myDemand(p, me)}&fulfilled=gt.0`, { status: "closed_partial" }));
  action("/api/demands/:id/invite", ["buyer"], async (b, me, p) => {
    const [demand] = await db.rest(`${myDemand(p, me)}&select=id`);
    if (!demand) fail("This demand is closed.", 409);
    const [already] = await db.rest(`/invites?demand_id=eq.${demand.id}&seller_id=eq.${id(b.sellerId)}&select=seller_id`);
    if (already) fail("This seller is already invited.", 409);
    await insert("invites", { demand_id: demand.id, seller_id: b.sellerId });
  });
  app.post("/api/demands/:id/explain", signedIn(async (req, res, me) => {
    if (me.status !== "verified" || me.role !== "buyer") fail("Your account cannot do this.", 403);
    const [demand] = await db.rest(`${myDemand(req.params, me)}&select=*`);
    if (!demand) fail("Not found.", 404);
    const listings = await db.rest(listingsQuery);
    const ranked = rankListings(demand, listings).map((m) => ({ ...m, listing: listings.find((l) => l.id === m.listingId) }));
    res.json(await explainMatches({ demand, ranked, ...ai }));
  }));
  app.post("/api/notifications/read", signedIn(async (req, res, me) => {
    await db.rest(`/notifications?user_id=eq.${me.id}&read_at=is.null`, { method: "PATCH", body: { read_at: new Date().toISOString() } });
    res.json({ ok: true });
  }));
  action("/api/admin/settings", ["admin"], (b) => {
    const fee = Number(b.feePercent);
    if (b.feePercent === "" || !(fee >= 0 && fee <= 20)) fail("The fee must be between 0 and 20%.");
    return patch("/settings?id=is.true", { fee_percent: fee });
  });
  action("/api/listings/:id/remove", ["seller", "admin"], (b, me, p) =>
    patch(`/listings?id=eq.${id(p.id)}&reserved=eq.0${me.role === "admin" ? "" : `&seller_id=eq.${me.id}`}`, { status: "removed" }));
  action("/api/demands/:id/cancel", ["buyer"], (b, me, p) =>
    patch(`/demands?id=eq.${id(p.id)}&buyer_id=eq.${me.id}&status=eq.open`, { status: "cancelled" }));

  // Sellers offer on a demand, buyers offer on a listing.
  action("/api/offers", ["buyer", "seller"], async (b, me) => {
    const selling = me.role === "seller";
    const table = selling ? "demands" : "listings";
    const [target] = await db.rest(`/${table}?id=eq.${id(selling ? b.demandId : b.listingId)}&status=eq.${selling ? "open" : "available"}&select=*`);
    if (!target) fail("Not found.", 404);
    if (selling && target.deadline < today()) fail("This demand is past its deadline.", 409);
    if (selling) {
      const stock = await db.rest(`/listings?seller_id=eq.${me.id}&status=eq.available&select=item,unit,quantity,reserved`);
      if (!stock.some((l) => l.item === target.item && l.unit === target.unit && l.quantity - l.reserved >= positive(b.quantity))) {
        fail(`List at least ${positive(b.quantity)} ${target.unit} of ${target.item} before offering it.`);
      }
    }
    await insert("offers", { demand_id: selling ? target.id : null, listing_id: selling ? null : target.id,
      buyer_id: selling ? target.buyer_id : me.id, seller_id: selling ? me.id : target.seller_id,
      quantity: positive(b.quantity), price: Math.round(positive(b.price)), note: String(b.note || "").slice(0, 500), last_by: me.role });
  });
  action("/api/offers/:id/:move", ["buyer", "seller"], async (b, me, p) => {
    if (p.move === "accept") return db.rest("/rpc/accept_offer", { method: "POST", body: { p_offer: id(p.id), p_user: me.id } });
    // Only the person whose turn it is may reject or counter.
    const turn = `/offers?id=eq.${id(p.id)}&${me.role}_id=eq.${me.id}&status=eq.waiting&last_by=neq.${me.role}`;
    if (p.move === "reject") return patch(turn, { status: "rejected" });
    const [offer] = await db.rest(`${turn}&select=round`);
    if (p.move !== "counter" || !offer || offer.round >= 3) fail("You cannot counter this offer.", 409);
    return patch(`${turn}&round=eq.${offer.round}`, { quantity: positive(b.quantity), price: Math.round(positive(b.price)), round: offer.round + 1, last_by: me.role });
  });
}

module.exports = { marketState, marketRoutes };
