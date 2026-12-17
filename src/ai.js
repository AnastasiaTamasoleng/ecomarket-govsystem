const materialsCatalog = require("../public/materials");

const PRIVATE_DATA_PATTERN = /\b(email|e-mail|password|passcode|hash|salt|bank|account number|rekening|phone|whatsapp|hp|private data|personal info|credit card)\b/i;

function formatIdr(amount) {
  return `IDR ${Number(amount || 0).toLocaleString("en-US")}`;
}

function buildPublicMarketplaceContext(state = {}) {
  const listings = (Array.isArray(state.materials) ? state.materials : [])
    .filter((m) => m && m.status === "Available")
    .map((m) => ({
      id: m.id,
      title: m.title,
      category: m.category || m.material || "Other",
      item: m.item || m.title,
      quantity: Number(m.amount) || 0,
      unit: m.unit || "kg",
      condition: m.condition || "Used",
      pricePerUnit: Number(m.price) || 0,
      location: m.location || "",
      sellerName: m.seller || "Verified Seller",
      hazardous: Boolean(m.hazardous || materialsCatalog.isHazardous(m.category))
    }));

  const demands = (Array.isArray(state.demands) ? state.demands : [])
    .filter((d) => d && !["Completed", "Cancelled", "Selesai", "Dibatalkan"].includes(d.status))
    .map((d) => ({
      id: d.id,
      title: d.title,
      category: d.category || d.material || "Other",
      item: d.item || d.title,
      neededQuantity: Math.max(0, (Number(d.amount) || 0) - (Number(d.collected) || 0)),
      totalQuantity: Number(d.amount) || 0,
      unit: d.unit || "kg",
      targetPricePerUnit: Number(d.price) || 0,
      location: d.location || "",
      deadline: d.deadline || d.date || "",
      buyerName: d.buyer || "Verified Buyer",
      hazardous: Boolean(d.hazardous || materialsCatalog.isHazardous(d.category))
    }));

  return { listings, demands };
}

function tokenize(text) {
  const stop = new Set([
    "who", "what", "where", "when", "how", "is", "are", "the", "a", "an", "i", "my", "me",
    "do", "does", "can", "should", "for", "to", "in", "of", "on", "with", "and", "or",
    "sells", "sell", "selling", "buy", "buys", "buying", "needs", "need", "want", "wants",
    "offer", "price", "much", "cost", "prepare", "waste", "old", "used", "any", "there", "eco", "ecomarket"
  ]);
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w))
    .map((w) => (w.endsWith("s") && w.length > 3 ? w.slice(0, -1) : w));
}

function scoreMatch(record, tokens) {
  if (!tokens.length) return 0;
  const primaryHay = [record.title, record.category, record.item, record.location]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const secondaryHay = [record.condition, record.sellerName, record.buyerName]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let score = 0;
  let primaryHits = 0;
  for (const token of tokens) {
    if (primaryHay.includes(token)) {
      score += 3;
      primaryHits += 1;
    } else if (secondaryHay.includes(token)) {
      score += 1;
    }
  }
  if (tokens.length >= 2 && primaryHits === 0 && score < 2) return 0;
  return score;
}

function preparationGuidance(question) {
  const q = String(question || "").toLowerCase();
  if (q.includes("batter")) {
    return `${materialsCatalog.HAZARDOUS_WARNING} Group batteries by chemistry (lithium-ion vs lead-acid), weigh them accurately, and label the shipment clearly as hazardous.`;
  }
  if (q.includes("pet") || q.includes("plastic") || q.includes("hdpe") || q.includes("pp")) {
    return "To prepare plastic waste: empty and rinse containers, remove caps and loose labels if requested by the buyer, sort by resin type (PET, HDPE, PP), and keep batches dry and compacted.";
  }
  if (q.includes("laptop") || q.includes("phone") || q.includes("electronic") || q.includes("circuit") || q.includes("cable")) {
    return "To prepare e-waste: wipe or remove personal storage drives, separate lithium batteries safely (mark batteries as hazardous), bundle cables by type, and note whether units are working or for parts.";
  }
  if (q.includes("paper") || q.includes("cardboard")) {
    return "To prepare paper and cardboard: flatten boxes, keep everything completely dry and free of food grease, remove heavy tape or plastic liners, and tie into neat bundles for weighing.";
  }
  if (q.includes("metal") || q.includes("copper") || q.includes("aluminium") || q.includes("iron") || q.includes("can")) {
    return "To prepare scrap metal: separate ferrous (iron/steel) from non-ferrous metals (aluminium, copper), drain any fluids, and remove non-metal attachments to get a better price per kg.";
  }
  if (q.includes("oil")) {
    return "To prepare used cooking oil: let it cool, strain out food particles, and store it in sealed, leak-proof plastic drums or jerrycans.";
  }
  return "General waste preparation tips: sort materials by category (Plastic, Paper & cardboard, Metal, Electronics, Glass, etc.), clean and dry items to prevent contamination, weigh or count accurately (kg or piece), and insulate terminals on any Batteries (hazardous).";
}

function fallbackAnswer(question, role, context) {
  const text = String(question || "").trim();
  if (!text) {
    return "Please ask a question about current EcoMarket listings, buyer demands, pricing, or waste preparation.";
  }
  if (PRIVATE_DATA_PATTERN.test(text)) {
    return "I cannot share private user details such as emails, passwords, phone numbers, or bank accounts. I can only help with public listings, open demands, pricing, and waste preparation.";
  }

  const q = text.toLowerCase();
  const tokens = tokenize(text);

  if (/\b(prepare|preparation|pack|clean|sort|store|safe|safety|hazardous)\b/i.test(q)) {
    return preparationGuidance(q);
  }

  const matchedListings = context.listings
    .map((item) => ({ item, score: scoreMatch(item, tokens) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  const matchedDemands = context.demands
    .map((item) => ({ item, score: scoreMatch(item, tokens) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  if (/\b(price|offer|rate|worth|much|cost)\b/i.test(q)) {
    const pool = [...matchedListings.map((l) => ({
      name: `${l.item} (${l.unit})`,
      price: l.pricePerUnit,
      unit: l.unit,
      source: `listing by ${l.sellerName}`
    })), ...matchedDemands.map((d) => ({
      name: `${d.item} (${d.unit})`,
      price: d.targetPricePerUnit,
      unit: d.unit,
      source: `demand by ${d.buyerName}`
    }))];

    if (!pool.length && tokens.length === 0) {
      const sample = context.listings.slice(0, 4).map((l) => `${l.item}: ${formatIdr(l.pricePerUnit)}/${l.unit}`);
      return sample.length
        ? `Current listing prices include: ${sample.join("; ")}. Ask about a specific material (for example PET bottles or copper) for a tailored offer range.`
        : "I don't know — there are no current listings or demands with pricing data right now.";
    }
    if (!pool.length) {
      return "I don't know what price to suggest because there are no current listings or open demands matching that material.";
    }
    const prices = pool.map((p) => p.price).filter((n) => n > 0);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
    const unit = pool[0].unit;
    const lowOffer = Math.round(avg * 0.92);
    const highOffer = Math.round(avg * 1.03);
    return `Based on ${pool.length} matching marketplace record(s), current prices range from ${formatIdr(min)} to ${formatIdr(max)} per ${unit} (average ${formatIdr(avg)}/${unit}). A reasonable starting offer is around ${formatIdr(lowOffer)}–${formatIdr(highOffer)} per ${unit}, leaving room for up to 3 negotiation rounds.`;
  }

  const wantsSellerListings =
    /\b(who sells|selling|seller|available|buy|looking to buy)\b/i.test(q) ||
    (role === "buyer" && !/\b(who needs|buyer|demand|looking for)\b/i.test(q));
  const wantsBuyerDemands =
    /\b(who needs|who wants|buyer|demand|looking for|requests)\b/i.test(q) ||
    (role === "seller" && !/\b(who sells|seller)\b/i.test(q));

  if (wantsSellerListings && matchedListings.length) {
    const lines = matchedListings.slice(0, 4).map((l) =>
      `- ${l.title} (${l.category} / ${l.item}): ${l.quantity} ${l.unit} at ${formatIdr(l.pricePerUnit)}/${l.unit} in ${l.location} — Seller: ${l.sellerName} (${l.condition})${l.hazardous ? " [HAZARDOUS]" : ""}`
    );
    return `Here are current seller listings matching your query:\n${lines.join("\n")}`;
  }

  if (wantsBuyerDemands && matchedDemands.length) {
    const lines = matchedDemands.slice(0, 4).map((d) =>
      `- ${d.title} (${d.category} / ${d.item}): needs ${d.neededQuantity} ${d.unit} at ${formatIdr(d.targetPricePerUnit)}/${d.unit} in ${d.location} (deadline: ${d.deadline}) — Buyer: ${d.buyerName}`
    );
    return `Here are open buyer demands matching your query:\n${lines.join("\n")}`;
  }

  if (matchedListings.length || matchedDemands.length) {
    const parts = [];
    if (matchedListings.length) {
      parts.push(
        "Matching seller listings:\n" +
          matchedListings
            .slice(0, 3)
            .map((l) => `- ${l.title}: ${l.quantity} ${l.unit} at ${formatIdr(l.pricePerUnit)}/${l.unit} in ${l.location} (${l.sellerName})`)
            .join("\n")
      );
    }
    if (matchedDemands.length) {
      parts.push(
        "Matching open buyer demands:\n" +
          matchedDemands
            .slice(0, 3)
            .map((d) => `- ${d.title}: needs ${d.neededQuantity} ${d.unit} at ${formatIdr(d.targetPricePerUnit)}/${d.unit} in ${d.location} (${d.buyerName})`)
            .join("\n")
      );
    }
    return parts.join("\n\n");
  }

  return "I don't know — I couldn't find any current seller listings or open buyer demands matching that in EcoMarket right now.";
}

async function callGemini({ question, role, context, apiKey, fetchImpl = fetch }) {
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const systemInstruction = [
    "You are the EcoMarket AI Assistant helping users on a waste and recycling marketplace.",
    `The current user's role is: ${role === "seller" ? "Seller" : "Buyer"}.`,
    "Rules you MUST follow:",
    "1. Answer using ONLY the current marketplace listings and open buyer demands JSON provided below, plus general safe waste-preparation guidance (including highlighting that Batteries are hazardous).",
    "2. If the answer is not in the provided marketplace data and is not general waste-preparation/EcoMarket-flow advice, clearly say you don't know.",
    "3. NEVER invent listings, demands, prices, or users. NEVER output or guess private user data (emails, phone numbers, addresses, passwords, bank accounts).",
    "4. Keep answers concise, practical, and formatted cleanly in plain text or short bullets. Prices are in IDR."
  ].join("\n");

  const payload = {
    system_instruction: { parts: [{ text: systemInstruction }] },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Current public marketplace data:\n${JSON.stringify(context, null, 2)}\n\nUser question: ${question}`
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2000
    }
  };

  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Gemini API responded with status ${response.status}`);
  }
  const data = await response.json();
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join("\n").trim();
  if (!reply) {
    throw new Error("Gemini API returned an empty response");
  }
  return reply;
}

// Explains the ranking; the ranking itself never depends on Gemini.
async function explainMatches({ demand, ranked, apiKey, fetchImpl = fetch }) {
  if (!ranked.length) return { text: "No matching seller yet. Try a higher price, a wider radius or a later deadline.", mode: "local" };
  const rows = ranked.map((m, i) => `${i + 1}. ${m.listing.seller.name}: ${m.listing.item}, ${m.listing.quantity - m.listing.reserved} ${m.listing.unit} at ${formatIdr(m.listing.price)}, ${m.km ? `about ${m.km} km away` : "same area"}, match ${m.score}%`);
  const local = { text: `Ranked by material, quantity, price and distance:\n${rows.join("\n")}`, mode: "local" };
  if (!String(apiKey || "").trim()) return local;
  try {
    const context = { demand: { item: demand.item, quantity: demand.quantity - demand.fulfilled, unit: demand.unit, targetPrice: demand.price, area: demand.location }, rankedSellers: rows };
    const text = await callGemini({ question: "In under 90 words, explain which seller in rankedSellers I should contact first and why. Do not change the ranking.", role: "buyer", context, apiKey: String(apiKey).trim(), fetchImpl });
    return { text, mode: "gemini" };
  } catch (error) {
    console.warn("Match explanation fallback:", error.message);
    return local;
  }
}

async function generateAssistantReply({ question, role, state, apiKey = process.env.GEMINI_API_KEY, fetchImpl = fetch }) {
  const safeRole = role === "seller" ? "seller" : "buyer";
  const cleanQuestion = String(question || "").trim();
  if (!cleanQuestion) {
    return { reply: "Please enter a question to ask the EcoMarket assistant.", mode: "validation" };
  }

  if (PRIVATE_DATA_PATTERN.test(cleanQuestion)) {
    return {
      reply: "I cannot share private user details such as emails, passwords, phone numbers, or bank accounts. I can only help with public listings, open demands, pricing, and waste preparation.",
      mode: "privacy-guard"
    };
  }

  const context = buildPublicMarketplaceContext(state);
  const trimmedKey = String(apiKey || "").trim();

  if (trimmedKey) {
    try {
      const reply = await callGemini({ question: cleanQuestion, role: safeRole, context, apiKey: trimmedKey, fetchImpl });
      return { reply, mode: "gemini" };
    } catch (error) {
      console.warn("EcoMarket AI fallback activated:", error.message);
    }
  }

  return {
    reply: fallbackAnswer(cleanQuestion, safeRole, context),
    mode: "local-search"
  };
}

module.exports = {
  buildPublicMarketplaceContext,
  explainMatches,
  fallbackAnswer,
  generateAssistantReply
};
