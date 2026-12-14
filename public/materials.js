(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ECOMARKET_MATERIALS = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const HAZARDOUS_WARNING =
    "Hazardous material warning: Batteries can leak toxic chemicals or catch fire if damaged. Tape or insulate terminals, store in a dry non-conductive container away from heat, and never crush or puncture.";

  const CATEGORIES = [
    {
      name: "Plastic",
      items: ["PET bottles", "HDPE", "PP", "Mixed plastic"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Electronics",
      items: ["Phones", "Laptops", "TVs", "Cables", "Circuit boards", "Appliances"],
      defaultUnit: "piece",
      hazardous: false
    },
    {
      name: "Batteries",
      items: ["Lithium-ion batteries", "Lead-acid batteries", "Household batteries", "EV / industrial batteries"],
      defaultUnit: "kg",
      hazardous: true,
      safetyWarning: HAZARDOUS_WARNING
    },
    {
      name: "Paper and cardboard",
      items: ["Cardboard", "Office paper", "Newspaper & magazines", "Mixed paper"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Metal",
      items: ["Iron", "Aluminium", "Copper", "Cans"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Glass",
      items: ["Clear glass", "Colored glass", "Glass bottles"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Textiles",
      items: ["Cotton & clothes", "Denim & fabric scraps", "Industrial textiles"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Rubber and tyres",
      items: ["Car tyres", "Motorcycle tyres", "Rubber scraps"],
      defaultUnit: "piece",
      hazardous: false
    },
    {
      name: "Wood",
      items: ["Pallets", "Timber offcuts", "Sawdust & chips"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Used cooking oil",
      items: ["Filtered cooking oil", "Unfiltered cooking oil"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Organic waste",
      items: ["Food scraps", "Garden & green waste", "Coffee grounds"],
      defaultUnit: "kg",
      hazardous: false
    },
    {
      name: "Other",
      items: [],
      defaultUnit: "kg",
      hazardous: false,
      customItem: true
    }
  ];

  const UNITS = ["kg", "piece"];

  const CONDITIONS = [
    "Clean & sorted",
    "Dry & bundled",
    "Used - working",
    "Used - for parts",
    "Mixed",
    "Sealed & insulated"
  ];

  function getCategoryInfo(categoryName) {
    return CATEGORIES.find((c) => c.name.toLowerCase() === String(categoryName || "").toLowerCase()) || null;
  }

  function isHazardous(categoryName) {
    const info = getCategoryInfo(categoryName);
    return Boolean(info && info.hazardous);
  }

  function getSafetyWarning(categoryName) {
    const info = getCategoryInfo(categoryName);
    return info && info.safetyWarning ? info.safetyWarning : "";
  }

  return {
    CATEGORIES,
    UNITS,
    CONDITIONS,
    HAZARDOUS_WARNING,
    getCategoryInfo,
    isHazardous,
    getSafetyWarning
  };
});
