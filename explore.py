"""Exploration for token-radar-01: fit + validate the model on the sealed snapshot.
Writes fitted numbers to stdout; the TypeScript program re-derives all of them at runtime.
"""
import json, math, re, random
from collections import Counter, defaultdict
import numpy as np

SNAP = "kit/token-radar-01-kit/input/snapshot.json"
d = json.load(open(SNAP))
P = d["protocols"]; W = set(d["watchlist"]); AS_OF = d["as_of"]
VER = re.compile(r"\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$")
EXCL_CAT = {"Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"}
EXCH = ("Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini")
WRAP = re.compile(r"\b(wrapped|staked|staking)\b", re.I)

def is_pre(p): return p["mcap_usd"] is None and p["gecko_id"] is None and p["symbol"] is None
def is_versioned(p): return bool(VER.search(p["name"]))
def is_wrapped_product(p):
    return (p["category"] in EXCL_CAT or WRAP.search(p["name"] or "")
            or any((p["name"] or "").startswith(e) for e in EXCH))
def is_rankable(p):
    return is_pre(p) and not is_versioned(p) and not is_wrapped_product(p)
def age_days(p):
    if not p["listed_at"]: return None
    from datetime import date
    a = date.fromisoformat(AS_OF); b = date.fromisoformat(p["listed_at"])
    return max(0, (a - b).days)

rankable = [p for p in P if is_rankable(p)]
pre = [p for p in P if is_pre(p)]
print(f"protocols={len(P)} pre_token={len(pre)} rankable_mine={len(rankable)} watchlist={len(W)} watchlist_rankable={sum(1 for s in W if any(p['slug']==s for p in rankable))}")
excl = [p for p in pre if not is_rankable(p)]
print("excluded breakdown:", Counter(
    ("CEX" if p["category"]=="CEX" else "versioned" if is_versioned(p) else p["category"]) for p in excl))

# ---------------- comps + curve fit ----------------
comps = [p for p in P if p["mcap_usd"] and p["mcap_usd"] > 0 and p["category"] != "CEX"
         and not is_versioned(p) and p["tvl_usd"] > 0]
print(f"comps (mcap>0, non-CEX, non-versioned): {len(comps)}")
X = np.array([math.log(p["tvl_usd"]) for p in comps])
Y = np.array([math.log(p["mcap_usd"]) for p in comps])
A = np.vstack([np.ones_like(X), X]).T
coef, *_ = np.linalg.lstsq(A, Y, rcond=None)
a, b = coef
pred = a + b * X
resid = Y - pred
ss_res = float((resid ** 2).sum()); ss_tot = float(((Y - Y.mean()) ** 2).sum())
print(f"curve: log(mcap) = {a:.4f} + {b:.4f}*log(TVL)  R2={1 - ss_res/ss_tot:.3f}  resid_sd={float(resid.std()):.3f}")

def med_abs_log_err(y_true, y_pred):
    return float(np.median(np.abs(np.array(y_true) - np.array(y_pred))))

def loo_curve(X, Y, form="line"):
    errs = []
    n = len(X)
    for i in range(n):
        m = np.ones(n, bool); m[i] = False
        if form == "line":
            c, *_ = np.linalg.lstsq(np.vstack([np.ones(m.sum()), X[m]]).T, Y[m], rcond=None)
            errs.append(Y[i] - (c[0] + c[1] * X[i]))
        elif form == "quad":
            Xm = np.vstack([np.ones(m.sum()), X[m], X[m] ** 2]).T
            c, *_ = np.linalg.lstsq(Xm, Y[m], rcond=None)
            errs.append(Y[i] - (c[0] + c[1] * X[i] + c[2] * X[i] ** 2))
    return med_abs_log_err([0]*len(errs), errs), float(np.mean(np.array(errs) <= math.log(2)) * 0 + np.mean(np.abs(errs) <= math.log(2)))

def loo_median(X, Y, cats):
    errs = []
    for i in range(len(X)):
        same = [Y[j] for j in range(len(X)) if j != i and cats[j] == cats[i]]
        med = float(np.median(same)) if len(same) >= 3 else float(np.median(Y[[j for j in range(len(X)) if j != i]]))
        errs.append(Y[i] - med)
    return med_abs_log_err([0]*len(errs), errs), float(np.mean(np.abs(errs) <= math.log(2)))

cats = [p["category"] for p in comps]
loo_line = loo_curve(X, Y, "line"); loo_quad = loo_curve(X, Y, "quad"); loo_med = loo_median(X, Y, cats)
print(f"LOO median|log err| line={loo_line[0]:.3f} (within2x {loo_line[1]:.2%})  quad={loo_quad[0]:.3f} ({loo_quad[1]:.2%})  cat-median={loo_med[0]:.3f} ({loo_med[1]:.2%})")

rng = random.Random(20261114)
idx = list(range(len(X))); rng.shuffle(idx)
half = idx[:len(idx)//2]; rest = idx[len(idx)//2:]
def split_err(train, test, form="line"):
    if form == "line":
        c, *_ = np.linalg.lstsq(np.vstack([np.ones(len(train)), X[train]]).T, Y[train], rcond=None)
        e = Y[test] - (c[0] + c[1] * X[test])
    elif form == "quad":
        c, *_ = np.linalg.lstsq(np.vstack([np.ones(len(train)), X[train], X[train]**2]).T, Y[train], rcond=None)
        e = Y[test] - (c[0] + c[1] * X[test] + c[2] * X[test]**2)
    return med_abs_log_err([0]*len(e), e), float(np.mean(np.abs(e) <= math.log(2)))
print(f"random-half split: line={split_err(half, rest, 'line')} quad={split_err(half, rest, 'quad')}")

# walk-forward: fit on comps listed before cutoff, test after
dated = [(p, age_days(p)) for p in comps]
listed = sorted([p for p in comps if p["listed_at"]], key=lambda p: p["listed_at"])
print(f"dated comps: {len(listed)}")
for frac in (0.3, 0.4, 0.5, 0.6, 0.7):
    k = int(len(listed) * frac)
    tr, te = listed[:k], listed[k:]
    Xt = np.array([math.log(p["tvl_usd"]) for p in tr]); Yt = np.array([math.log(p["mcap_usd"]) for p in tr])
    Xe = np.array([math.log(p["tvl_usd"]) for p in te]); Ye = np.array([math.log(p["mcap_usd"]) for p in te])
    c, *_ = np.linalg.lstsq(np.vstack([np.ones(len(tr)), Xt]).T, Yt, rcond=None)
    e = Ye - (c[0] + c[1] * Xe)
    print(f"  walk-forward {frac}: train={len(tr)} test={len(te)} med|log err|={med_abs_log_err([0]*len(e), e):.3f} within2x={float(np.mean(np.abs(e) <= math.log(2))):.2%}")

# ---------------- term tests (two-blind) ----------------
# features per comp: growth (clamped), maturity (age), log chains, category effect
def feats(p):
    age = age_days(p)
    g = p["change_7d"] if p["change_7d"] is not None else 0.0
    g = min(120.0, max(-60.0, g))
    mat = 0.6 + 0.4 * min(age if age is not None else 365, 1095) / 1095
    return {"growth": g, "maturity": mat, "logchains": math.log(max(1, len(p["chains"]))),
            "age": age if age is not None else 365, "cat": p["category"]}
F = [feats(p) for p in comps]
def design(extra):
    cols = [np.ones(len(X)), X]
    names = ["const", "logTVL"]
    if "growth" in extra: cols.append(np.array([f["growth"]/100.0 for f in F])); names.append("growth")
    if "maturity" in extra: cols.append(np.array([f["maturity"] for f in F])); names.append("maturity")
    if "logchains" in extra: cols.append(np.array([f["logchains"] for f in F])); names.append("logchains")
    return np.vstack(cols).T, names
def loo_with(extra):
    D, _ = design(extra)
    errs = []
    for i in range(len(X)):
        m = np.ones(len(X), bool); m[i] = False
        c, *_ = np.linalg.lstsq(D[m], Y[m], rcond=None)
        errs.append(Y[i] - float(D[i] @ c))
    return med_abs_log_err([0]*len(errs), errs)
def wf_with(extra, frac=0.5):
    k = int(len(listed) * frac)
    tr_idx = [comps.index(p) for p in listed[:k]]; te_idx = [comps.index(p) for p in listed[k:]]
    D, _ = design(extra)
    c, *_ = np.linalg.lstsq(D[tr_idx], Y[tr_idx], rcond=None)
    e = Y[te_idx] - D[te_idx] @ c
    return med_abs_log_err([0]*len(e), e)
base_loo = loo_with(set()); base_wf = wf_with(set())
print(f"base curve-only: LOO={base_loo:.3f} WF(0.5)={base_wf:.3f}")
for term in ["growth", "maturity", "logchains"]:
    print(f"  +{term}: LOO={loo_with({term}):.3f} (delta {loo_with({term})-base_loo:+.3f})  WF={wf_with({term}):.3f} (delta {wf_with({term})-base_wf:+.3f})")
# category effect: per-category intercept (shrunk k=5 toward 0) fitted on train, applied on test
def loo_cat():
    errs = []
    for i in range(len(X)):
        m = np.ones(len(X), bool); m[i] = False
        c, *_ = np.linalg.lstsq(np.vstack([np.ones(m.sum()), X[m]]).T, Y[m], rcond=None)
        r = Y[m] - (c[0] + c[1] * X[m])
        catres = defaultdict(list)
        for j, idx in enumerate(np.where(m)[0]): catres[cats[idx]].append(r[j])
        eff = {k: (len(v)/(len(v)+5)) * float(np.mean(v)) for k, v in catres.items()}
        errs.append(Y[i] - (c[0] + c[1] * X[i] + eff.get(cats[i], 0.0)))
    return med_abs_log_err([0]*len(errs), errs)
print(f"  +category(k=5): LOO={loo_cat():.3f} (delta {loo_cat()-base_loo:+.3f})")

# ---------------- launch odds ----------------
dated_all = [p for p in P if p["listed_at"] and p["category"] != "CEX" and not is_versioned(p)]
# token outcome: records a token (gecko or symbol present) — the cohort's token rate
y = np.array([0 if is_pre(p) else 1 for p in dated_all], dtype=float)
print(f"odds cohort: n={len(dated_all)} token_rate={y.mean():.3f}")
def bucket(age):
    if age is None: return "unknown"
    if age < 180: return "0-180"
    if age < 365: return "180-365"
    if age < 730: return "365-730"
    if age < 1100: return "730-1100"
    return "1100+"
cells = defaultdict(list)
for p, yi in zip(dated_all, y): cells[(p["category"], bucket(age_days(p)))].append(yi)
ageb = defaultdict(list)
for p, yi in zip(dated_all, y): ageb[bucket(age_days(p))].append(yi)
print("age-bucket token rates:", {k: (len(v), round(float(np.mean(v)), 2)) for k, v in sorted(ageb.items())})
def table_odds(p, train_idx):
    # shrunk cell rate toward age-bucket rate, 5 pseudo-counts
    cell = [dated_all[j] for j in train_idx if dated_all[j]["category"] == p["category"] and bucket(age_days(dated_all[j])) == bucket(age_days(p))]
    ab = [dated_all[j] for j in train_idx if bucket(age_days(dated_all[j])) == bucket(age_days(p))]
    cr = float(np.mean([0 if is_pre(q) else 1 for q in cell])) if cell else None
    ar = float(np.mean([0 if is_pre(q) else 1 for q in ab])) if ab else float(np.mean([0 if is_pre(q) else 1 for q in [dated_all[j] for j in train_idx]]))
    if cr is None: return ar
    n = len(cell)
    return (n * cr + 5 * ar) / (n + 5)
def brier(pred, truth): return float(np.mean((np.array(pred) - np.array(truth)) ** 2))
def logloss(pred, truth):
    pr = np.clip(np.array(pred), 1e-9, 1 - 1e-9); t = np.array(truth)
    return float(-np.mean(t * np.log(pr) + (1 - t) * np.log(1 - pr)))
# LOO for table
loo_pred = [table_odds(dated_all[i], [j for j in range(len(dated_all)) if j != i]) for i in range(len(dated_all))]
print(f"odds table LOO: Brier={brier(loo_pred, y):.4f} logloss={logloss(loo_pred, y):.4f}")
# logistic: features logTVL, log age, growth, log chains; L2=1; Newton-Raphson
def logi_feats(p):
    age = age_days(p); age = age if age is not None else 365
    g = p["change_7d"] if p["change_7d"] is not None else 0.0
    return np.array([1.0, math.log(max(1, p["tvl_usd"])), math.log(max(1, age)), min(120, max(-60, g)) / 100.0, math.log(max(1, len(p["chains"])))])
def fit_logistic(idxs):
    # standardise non-intercept features on train
    Fm = np.array([logi_feats(dated_all[j]) for j in idxs])
    mu = Fm[:, 1:].mean(0); sd = Fm[:, 1:].std(0); sd[sd == 0] = 1.0
    Z = np.hstack([np.ones((len(idxs), 1)), (Fm[:, 1:] - mu) / sd])
    t = y[idxs]
    w = np.zeros(5)
    for _ in range(50):
        z = Z @ w; pr = 1 / (1 + np.exp(-np.clip(z, -30, 30)))
        g = Z.T @ (pr - t) + np.concatenate([[0], 1.0 * w[1:]])
        Wm = pr * (1 - pr)
        H = Z.T @ (Z * Wm[:, None]) + np.diag([0, 1, 1, 1, 1])
        step = np.linalg.solve(H, g)
        w = w - step
        if float(np.max(np.abs(step))) < 1e-8: break
    return w, mu, sd
def pred_logistic(w, mu, sd, p):
    f = logi_feats(p); z = np.concatenate([[1.0], (f[1:] - mu) / sd])
    return float(1 / (1 + math.exp(-float(z @ w))))
loo_lp = []
for i in range(len(dated_all)):
    tr = [j for j in range(len(dated_all)) if j != i]
    w, mu, sd = fit_logistic(tr)
    loo_lp.append(pred_logistic(w, mu, sd, dated_all[i]))
print(f"odds logistic LOO: Brier={brier(loo_lp, y):.4f} logloss={logloss(loo_lp, y):.4f}")
blend_loo = [0.5 * a + 0.5 * b for a, b in zip(loo_pred, loo_lp)]
print(f"odds BLEND LOO: Brier={brier(blend_loo, y):.4f} logloss={logloss(blend_loo, y):.4f}")
w_full, mu_full, sd_full = fit_logistic(list(range(len(dated_all))))
print("logistic weights (intercept, logTVL, logAge, growth, logChains):", np.round(w_full, 3), "mu:", np.round(mu_full, 2), "sd:", np.round(sd_full, 2))
# time split: fit on older half by listed_at, test newer half
order = sorted(range(len(dated_all)), key=lambda j: dated_all[j]["listed_at"] or "9999")
half = len(order) // 2
tr, te = order[:half], order[half:]
sp_pred = [table_odds(dated_all[j], tr) for j in te]
w2, mu2, sd2 = fit_logistic(tr)
sp_lp = [pred_logistic(w2, mu2, sd2, dated_all[j]) for j in te]
sp_bl = [0.5 * a + 0.5 * b for a, b in zip(sp_pred, sp_lp)]
print(f"odds time-split: table Brier={brier(sp_pred, y[te]):.4f} logloss={logloss(sp_pred, y[te]):.4f} | logistic Brier={brier(sp_lp, y[te]):.4f} logloss={logloss(sp_lp, y[te]):.4f} | blend Brier={brier(sp_bl, y[te]):.4f} logloss={logloss(sp_bl, y[te]):.4f}")

# ---------------- conformal intervals (LOO residuals, per category) ----------------
loo_resid = []
for i in range(len(X)):
    m = np.ones(len(X), bool); m[i] = False
    c, *_ = np.linalg.lstsq(np.vstack([np.ones(m.sum()), X[m]]).T, Y[m], rcond=None)
    loo_resid.append(abs(Y[i] - (c[0] + c[1] * X[i])))
loo_resid = np.array(loo_resid)
def conf_half(cat, q=0.80):
    same = [loo_resid[j] for j in range(len(X)) if cats[j] == cat]
    arr = np.array(same) if len(same) >= 8 else loo_resid
    n = len(arr)
    k = min(n, math.ceil((n + 1) * q))
    return float(np.sort(arr)[k - 1])
cov = 0
for i in range(len(X)):
    h = conf_half(cats[i])
    if loo_resid[i] <= h: cov += 1
print(f"conformal 80%: blind coverage={cov/len(X):.2%} (target 80%)  global half-width={conf_half('__none__'):.2f}")
print("per-category half-widths (n>=8):", {c: round(conf_half(c), 2) for c in sorted(set(cats)) if sum(1 for x in cats if x == c) >= 8})

# ---------------- top of board under curve-only + odds blend ----------------
def curve_implied(p): return math.exp(a + b * math.log(p["tvl_usd"]))
top = sorted(rankable, key=lambda p: -curve_implied(p) * table_odds(p, list(range(len(dated_all)))))
print("top 10 by curve-implied x table-odds:")
for p in top[:10]:
    print(f"  {p['slug']:28s} tvl=${p['tvl_usd']/1e6:,.0f}M cat={p['category']} curve=${curve_implied(p)/1e6:,.0f}M odds={table_odds(p, list(range(len(dated_all)))):.2f}")
print("top 10 by curve-implied alone:")
for p in sorted(rankable, key=lambda p: -curve_implied(p))[:10]:
    print(f"  {p['slug']:28s} tvl=${p['tvl_usd']/1e6:,.0f}M cat={p['category']} curve=${curve_implied(p)/1e6:,.0f}M")
