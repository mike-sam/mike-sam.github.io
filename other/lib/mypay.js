/* Malaysian payroll and income tax, shared by the salary, tax and EPF pages under /other/.
   Figures checked 2026-12-16; every page shows MY.asOf. Change them here when the law changes. */
(function () {
  const MY = { asOf: '2026-12-16' };

  /* ---- EPF (KWSP): Third Schedule, citizens / PR ---- */
  MY.epf = function (wage, age, opt = {}) {
    // employee 11% (0% from 60); employer 13% up to RM5,000, 12% above (4% from 60). Rounded up to the next ringgit (approximation of the schedule bands).
    const old = age >= 60;
    const eeRate = opt.eeRate != null ? opt.eeRate : (old ? 0 : 0.11);
    const erRate = old ? 0.04 : wage <= 5000 ? 0.13 : 0.12;
    return { ee: Math.ceil(wage * eeRate), er: Math.ceil(wage * erRate), eeRate, erRate };
  };
  MY.epfAccounts = [['Akaun Persaraan', .75], ['Akaun Sejahtera', .15], ['Akaun Fleksibel', .10]]; // new contributions since 11 May 2024
  MY.epfDividends = [[2025, 6.15], [2024, 6.30], [2023, 5.50], [2022, 5.35], [2021, 6.10], [2020, 5.20], [2019, 5.45]];

  /* ---- SOCSO (PERKESO) and EIS: wage ceiling RM6,000 since 1 Oct 2024, worked on the middle of each RM100 band ---- */
  const up05 = v => Math.ceil(v * 20 - 1e-9) / 20;
  const mid = w => { const c = Math.min(6000, Math.max(0, w)); return c <= 0 ? 0 : Math.ceil(c / 100) * 100 - 50 };
  MY.socso = function (wage, age) {
    const m = mid(wage);
    if (age >= 60) return { ee: 0, er: up05(m * .0125) };           // employment injury only
    return { ee: up05(m * .005), er: up05(m * .0175) };
  };
  MY.eis = function (wage, age) {
    if (age >= 60) return { ee: 0, er: 0 };
    const m = mid(wage); return { ee: up05(m * .002), er: up05(m * .002) };
  };

  /* ---- Income tax, resident individual, YA 2025 / YA 2026 scale (unchanged by Budget 2026) ---- */
  MY.ya = 'YA 2026';
  MY.brackets = [[5000, 0], [20000, .01], [35000, .03], [50000, .06], [70000, .11], [100000, .19], [400000, .25], [600000, .26], [2000000, .28], [Infinity, .30]];
  MY.taxBands = function (ci) {
    const out = []; let lo = 0;
    for (const [hi, r] of MY.brackets) { const amt = Math.max(0, Math.min(ci, hi) - lo); out.push({ lo, hi, r, amt, tax: amt * r }); lo = hi; if (ci <= hi) break }
    return out;
  };
  MY.tax = ci => MY.taxBands(Math.max(0, ci)).reduce((s, b) => s + b.tax, 0);
  MY.marginal = ci => { for (const [hi, r] of MY.brackets) if (ci <= hi) return r; return .30 };
  MY.rebate = ci => ci <= 35000 ? 400 : 0;    // individual rebate (another RM400 for a non-working spouse under joint assessment — not modelled)
  // common reliefs (caps for YA 2026; check LHDN for the full list and conditions)
  MY.reliefs = [
    { id: 'self', name: '个人与受扶养亲属', cap: 9000, fixed: true },
    { id: 'epf', name: 'EPF 供款（强制 + 自愿）', cap: 4000 },
    { id: 'life', name: '人寿保险 / 家庭回教保险', cap: 3000 },
    { id: 'medins', name: '教育与医药保险', cap: 4000 },
    { id: 'socso', name: 'SOCSO + EIS', cap: 350 },
    { id: 'lifestyle', name: '生活方式（书、电脑、手机、上网、课程）', cap: 2500 },
    { id: 'sport', name: '运动（器材、场地、课程、比赛）', cap: 1000 },
    { id: 'medical', name: '本人 / 配偶 / 孩子医药（严重疾病、体检、疫苗等）', cap: 10000 },
    { id: 'parents', name: '父母医药与护理', cap: 8000 },
    { id: 'edu', name: '本人进修学费', cap: 7000 },
    { id: 'sspn', name: 'SSPN 净存款', cap: 8000 },
    { id: 'prs', name: 'PRS / 递延年金', cap: 3000 },
    { id: 'childcare', name: '托儿所 / 幼儿园（6 岁以下）', cap: 3000 },
    { id: 'tourism', name: '国内旅游景点门票（YA 2026 起）', cap: 1000 },
    { id: 'ev', name: '电动车充电 / 厨余堆肥机', cap: 2500 },
    { id: 'homeint', name: '首购屋房贷利息（SPA 2025–2027）', cap: 7000 },
    { id: 'spouse', name: '配偶没有收入（或合并报税）', cap: 4000 },
    { id: 'kid', name: '18 岁以下孩子（每人 RM2,000）', per: 2000 },
    { id: 'kiduni', name: '18 岁以上在读文凭以上的孩子（每人 RM8,000）', per: 8000 },
  ];
  // monthly tax deduction (PCB / MTD) — an estimate: this year's tax on 12 × this month, spread evenly; LHDN's own formula differs in detail
  MY.pcbEstimate = function (monthly, o = {}) {
    const yearly = monthly * 12 + (o.bonus || 0);
    const epfYear = Math.min(4000, (o.epfMonthly || 0) * 12 + (o.epfBonus || 0));
    const relief = 9000 + epfYear + Math.min(350, (o.socsoMonthly || 0) * 12) + (o.spouse ? 4000 : 0) + (o.kids || 0) * 2000;
    const ci = Math.max(0, yearly - relief);
    const t = Math.max(0, MY.tax(ci) - MY.rebate(ci));
    return { yearTax: t, monthly: t / 12, ci };
  };
  window.MY = MY;
})();
