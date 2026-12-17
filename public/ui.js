(() => {
  const P = {"⌂":"M3 11l9-8 9 8M5 10v10h14V10","⌕":"M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5","▤":"M6 3h12v18H6zM9 8h6M9 12h6M9 16h4","⇄":"M4 8h16l-4-4M20 16H4l4 4","▱":"M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10","◇":"M3 6h18v12H3zM3 10h18","♻":"M4 9a8 8 0 0114-3l2 3M20 4v5h-5M20 15a8 8 0 01-14 3l-2-3M4 20v-5h5","◉":"M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c1-8 13-8 14 0M16 11l2 2 4-4","♙":"M12 11a4 4 0 100-8 4 4 0 000 8zM4 21c1-9 15-9 16 0","⚑":"M5 21V4h13l-3 4 3 4H5","▥":"M4 20V10M10 20V4M16 20v-7M22 20H2","⚙":"M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4","🔔":"M6 9a6 6 0 0112 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4","✓":"M4 12l5 5L20 6"};
  const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  function icons() {
    document.querySelectorAll(".side-icon,.summary-icon,.step-icon,.art-icon,.notification").forEach((el) => {
      const node = [...el.childNodes].find((n) => n.nodeType === 3 && P[n.textContent.trim()]);
      if (!node) return;
      const t = document.createElement("template");
      t.innerHTML = svg(P[node.textContent.trim()]);
      node.replaceWith(t.content);
    });
  }
  function auth() {
    const modal = document.querySelector(".modal"), box = document.getElementById("modal-content");
    const form = box.querySelector('[data-form="login"],[data-form="register"]');
    modal.classList.toggle("auth", !!form);
    if (!form) { modal.querySelector(".auth-side")?.remove(); return; }
    if (!modal.querySelector(".auth-side")) box.insertAdjacentHTML("beforebegin", '<aside class="auth-side"><strong>EcoMarket · Cikarang &amp; Bekasi</strong><h2>Recyclable waste trading, supervised and verified</h2><p>Sorted supply, clear Rp/kg prices, and recorded handover weights in one platform.</p><ul><li>Accounts approved by government admins</li><li>Deals verified by scale weight and payment proof</li></ul></aside>');
    if (box.querySelector(".auth-tabs")) return;
    const on = (k) => (form.dataset.form === k ? "on" : "");
    box.insertAdjacentHTML("afterbegin", `<div class="auth-tabs"><button type="button" data-page="login" class="${on("login")}">Sign in</button><button type="button" data-page="register" class="${on("register")}">Create account</button></div>`);
  }
  function calc() {
    const impact = document.getElementById("impact");
    if (!impact || document.querySelector(".calc")) return;
    impact.insertAdjacentHTML("beforebegin", '<section class="calc"><div><h2>What is your waste worth?</h2><p>Slide to set your weight and price. This is an estimate, not a quote.</p></div><div><label>Weight: <span id="ckg">50</span> kg<input type="range" id="kg" min="1" max="500" value="50"></label><label>Price: Rp <span id="cpr">5,000</span> per kg<input type="range" id="pr" min="500" max="20000" step="500" value="5000"></label></div><output id="total">Rp 250,000</output></section>');
  }
  document.addEventListener("input", (e) => {
    if (e.target.id !== "kg" && e.target.id !== "pr") return;
    const kg = +document.getElementById("kg").value, pr = +document.getElementById("pr").value;
    document.getElementById("ckg").textContent = kg;
    document.getElementById("cpr").textContent = pr.toLocaleString("en-US");
    document.getElementById("total").textContent = "Rp " + (kg * pr).toLocaleString("en-US");
  });
  document.addEventListener("pointermove", (e) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const art = document.querySelector(".hero-art");
    if (!art) return;
    const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
    art.style.transform = `translate(${x * 10}px,${y * 8}px)`;
    art.querySelector(".sun").style.transform = `translate(${x * -28}px,${y * -20}px)`;
  });
  const run = () => { icons(); auth(); calc(); };
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  run();
})();

/* extra visuals: ticker, wordmark, card entrance. Display only. */
(() => {
  const CARDS = ".summary-card,.panel,.step-card,.listings-grid>*,.verification-card,.calc";
  const seen = new WeakSet();
  let page = "";
  const io = new IntersectionObserver((list) => list.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.style.opacity = "";
    e.target.classList.add("pop");
    e.target.addEventListener("animationend", () => e.target.classList.remove("pop"), { once: true });
    io.unobserve(e.target);
  }));
  const icon = (d) => `<span class="big"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></span>`;
  function run() {
    const hero = document.querySelector(".hero"), impact = document.getElementById("impact");
    if (hero && !document.querySelector(".features")) {
      const list = [["M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM8 12l3 3 5-6", "Verified partners", "Every account is approved by an admin."], ["M12 4v16M5 7h14M5 7l-3 7h6zM19 7l-3 7h6zM8 20h8", "Weighed handover", "Scale weight is recorded for each deal."], ["M4 8h16l-4-4M20 16H4l4 4", "Fair negotiation", "Up to 3 counteroffer rounds."], ["M12 3l2.5 6.5L21 12l-6.500 2.500L12 21l-2.500-6.500L3 12l6.500-2.500z", "Smart matching", "Recommended sellers for your demand."]];
      hero.insertAdjacentHTML("afterend", `<section class="features">${list.map(([d, t, p]) => `<article class="step-card">${icon(d)}<h3>${t}</h3><p>${p}</p></article>`).join("")}</section>`);
    }
    const mats = {
      "Plastic": "M10 2h4v4l2 3v12a1 1 0 01-1 1H9a1 1 0 01-1-1V9l2-3zM8 13h8",
      "Electronics": "M5 5h14v11H5zM2 20h20",
      "Batteries": "M3 8h16v9H3zM19 11h2v3h-2M7 12.500h4M9 10.500v4",
      "Paper and cardboard": "M3 8l9-4 9 4v9l-9 4-9-4zM3 8l9 4 9-4M12 12v9",
      "Metal": "M5 6c0-4 14-4 14 0v12c0 4-14 4-14 0zM5 6c0 4 14 4 14 0",
      "Glass": "M6 3h12l-1 7a5 5 0 01-10 0zM12 15v6M8 21h8"
    };
    document.querySelectorAll("#materials .step-card").forEach((card) => {
      const h = card.querySelector("h3"), name = h.childNodes[0].textContent.trim();
      if (mats[name] && !card.querySelector(".big")) card.insertAdjacentHTML("afterbegin", icon(mats[name]));
    });
    const stats = ["M12 4v16M5 7h14M5 7l-3 7h6zM19 7l-3 7h6z", "M12 22s7-6 7-12a7 7 0 10-14 0c0 6 7 12 7 12zM12 12a2 2 0 100-4 2 2 0 000 4z", "M4 12l5 5L20 6"];
    impact?.querySelectorAll(".impact-stat").forEach((el, i) => {
      if (!el.querySelector(".big")) el.insertAdjacentHTML("afterbegin", icon(stats[i]));
    });
    const key = hero ? "home" : document.querySelector(".page-heading h1")?.textContent || "";
    if (!key || key === page) return;
    page = key;
    document.querySelectorAll(CARDS).forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      el.style.opacity = "0";
      io.observe(el);
    });
  }
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  run();
})();

/* short instructions in the "View flow" guide */
new MutationObserver(() => {
  const tips = [
    "Buyer or seller accepts the offer in Offers. The stock is then locked.",
    "One side suggests a time in Deals & history, the other confirms it.",
    "Buyer records the actual weight, quality and a photo.",
    "Seller agrees with the record, or opens a dispute for the admin to decide.",
    "Buyer transfers the money and uploads the payment proof.",
    "Seller checks the money arrived and confirms. The deal is complete."
  ];
  document.querySelectorAll(".flow-guide small").forEach((el, i) => {
    if (el.dataset.tip) return;
    el.dataset.tip = "1";
    el.textContent = tips[i];
  });
}).observe(document.getElementById("modal-content"), { childList: true, subtree: true });

/* flow guide accordion: click a step to show its instruction */
const toggleStep = (item) => item.setAttribute("aria-expanded", item.classList.toggle("open"));
document.addEventListener("click", (e) => {
  const item = e.target.closest(".flow-guide .activity-item");
  if (item) toggleStep(item);
});
document.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches(".flow-guide .activity-item")) {
    e.preventDefault();
    toggleStep(e.target);
  }
});
new MutationObserver(() => {
  document.querySelectorAll(".flow-guide .activity-item:not([tabindex])").forEach((el) => {
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.setAttribute("aria-expanded", "false");
  });
}).observe(document.getElementById("modal-content"), { childList: true, subtree: true });
