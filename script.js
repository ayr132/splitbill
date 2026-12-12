// ================= State =================
const { toCents, compute, expenseBreakdown } = window.Calc;
const { t } = window.I18n;
const STORAGE_KEY = "splitbill-trip-v2";
const TAB_KEY = "splitbill-tab";
const COLORS = ["#d8a7c0", "#f8c99a", "#b6d7a8", "#a2c4c9", "#c9b6e4", "#f5e08c", "#f4a6a6", "#9fc5e8", "#d5c4a1", "#b4e0d4"];

const emptyState = () => ({ title: "", currency: "RM", people: [], expenses: [] });
const AI_MAX_IMAGES = 4;
const AI_MAX_IMAGE_BYTES = 100 * 1024; // must match api/parse.js

let state = loadState();
let draft = null;        // expense being edited in the inline editor
let lastResult = null;   // latest compute() output

function loadState() {
    try {
        const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (s && Array.isArray(s.people) && Array.isArray(s.expenses)) return { ...emptyState(), ...s };
    } catch (_) { /* unavailable or corrupt */ }
    return emptyState();
}

function saveState() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        return true;
    } catch (_) {
        return false;
    }
}

// ================= Helpers =================
const $ = id => document.getElementById(id);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = obj => JSON.parse(JSON.stringify(obj));
const person = id => state.people.find(p => p.id === id);

function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// HTML-safe money string (currency symbol is escaped)
function money(cents) {
    const sign = cents < 0 ? "-" : "";
    return `${sign}${esc(state.currency)}${(Math.abs(cents) / 100).toFixed(2)}`;
}

function pill(id) {
    const p = person(id);
    if (!p) return `<span class="pill" style="--pc:#ccc">${esc(t("removed"))}</span>`;
    return `<span class="pill" style="--pc:${p.color}">${esc(p.name)}</span>`;
}

function moneyCell(cents, extraClass = "") {
    return `<td class="num ${cents === 0 ? "zero" : ""} ${extraClass}">${money(cents)}</td>`;
}

function netBadge(cents) {
    if (cents > 0) return `<span class="net-badge pos">${t("getsBack", { amt: money(cents) })}</span>`;
    if (cents < 0) return `<span class="net-badge neg">${t("owes", { amt: money(-cents) })}</span>`;
    return `<span class="net-badge even">${t("allSquare")}</span>`;
}

function nextColor(people = state.people) {
    const used = new Set(people.map(p => p.color));
    return COLORS.find(c => !used.has(c)) || COLORS[people.length % COLORS.length];
}

function updateDocTitle() {
    document.title = state.title ? `${state.title} · ${t("appName")}` : t("appName");
}

// ================= Language =================
function applyLanguage() {
    window.I18n.applyStatic();
    $("aiDropText").textContent = t("aiDrop", { n: AI_MAX_IMAGES });
    document.querySelectorAll("[data-lang]").forEach(b => {
        const on = b.dataset.lang === window.I18n.getLang();
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on);
    });
}

document.querySelectorAll("[data-lang]").forEach(b => b.addEventListener("click", () => {
    window.I18n.setLang(b.dataset.lang);
    applyLanguage();
    render();
    if (editorOpen()) {
        $("dialogTitle").textContent = t(draft.id ? "editExpenseTitle" : "addExpenseTitle");
        renderDraft();
    }
    if (aiData && $("aiDialog").open) renderAiPreview();
    if ($("exportDialog").open) openExport();
    if ($("reportDialog").open) openReport();
    renderUsePlan();
    renderPlan();
    // Re-translate any error message that's currently on screen.
    setDialogError(dialogErrorState.key, dialogErrorState.vars);
    aiError(aiErrorState.key, aiErrorState.vars);
}));

// Error messages remember their translation key so they can follow a language switch.
let dialogErrorState = { key: "", vars: {} };
let aiErrorState = { key: "", vars: {} };
function setDialogError(key, vars = {}) {
    dialogErrorState = { key, vars };
    $("dialogError").textContent = key ? t(key, vars) : "";
}
function aiError(key, vars = {}) {
    aiErrorState = { key, vars };
    $("aiError").textContent = key ? t(key, vars) : "";
}

// ================= Tabs =================
function currentTab() {
    try { return localStorage.getItem(TAB_KEY) || "shared"; } catch (_) { return "shared"; }
}
function showTab(tab) {
    document.querySelectorAll(".tab").forEach(el => {
        const on = el.dataset.tab === tab;
        el.classList.toggle("active", on);
        el.setAttribute("aria-selected", on);
    });
    document.querySelectorAll(".panel").forEach(p => p.classList.toggle("hidden", p.dataset.panel !== tab));
    // The trip name, AI card and friends list belong to the recorded trip, not the planner.
    document.body.classList.toggle("planning", tab === "plan");
    try { localStorage.setItem(TAB_KEY, tab); } catch (_) { /* ignore */ }
}
document.querySelectorAll(".tab").forEach(el => el.addEventListener("click", () => showTab(el.dataset.tab)));

// ================= Render =================
function render() {
    lastResult = compute(state);
    $("tripTitle").value = state.title;
    $("currency").value = state.currency;
    updateDocTitle();
    renderPeople();
    renderShared();
    renderSpend();
    renderIndividual();
    renderOwe();
    renderSummary();
}

function commit() {
    const ok = saveState();
    render();
    if (!ok) alert(t("storageFull"));
    return ok;
}

// ---------- Friends ----------
function renderPeople() {
    $("peopleList").innerHTML = state.people.length
        ? state.people.map(p => `
            <li class="person-pill" style="--pc:${p.color}">
                <span class="avatar" aria-hidden="true"><span class="ico ico-user"></span></span>
                <button type="button" class="name-btn" data-rename="${p.id}" title="${esc(t("rename"))}">${esc(p.name)}</button>
                <button type="button" class="remove-btn" data-remove-person="${p.id}" aria-label="${esc(t("removeName", { name: p.name }))}" title="${esc(t("removeName", { name: p.name }))}"><span class="ico ico-user-minus" aria-hidden="true"></span></button>
            </li>`).join("")
        : `<li class="muted">${t("noFriendsYet")}</li>`;
    $("peopleCount").textContent = state.people.length ? t("peopleCount", { n: state.people.length }) : "";
    $("welcome").classList.toggle("hidden", state.people.length > 0);
}

// ---------- 1. Shared expenses ----------
function renderShared() {
    const list = $("expenseList");
    if (!state.people.length) {
        list.innerHTML = `<div class="empty">${t("emptyNoPeople")}<br><br>
            <button type="button" class="link-btn" data-action="example">${t("orExample")}</button></div>`;
        return;
    }
    if (!state.expenses.length) {
        list.innerHTML = `<div class="empty">${t("emptyShared")}</div>`;
        return;
    }
    list.innerHTML = state.expenses.map(exp => {
        const b = lastResult.perExpense.get(exp.id);
        const sharers = state.people.filter(p => b.shares.get(p.id) > 0);
        const splitText = exp.mode === "itemized"
            ? t("splitItems")
            : (sharers.length === state.people.length ? t("splitEveryone") : t("splitN", { n: sharers.length }));

        const chips = sharers.map(p =>
            `<span class="share-chip">${pill(p.id)} ${money(b.shares.get(p.id))}</span>`).join("");

        let items = "";
        if (exp.mode === "itemized" && exp.items.length) {
            const count = exp.items.length === 1 ? t("itemsOne") : t("itemsMany", { n: exp.items.length });
            items = `<details class="items"><summary>${count}</summary>
                <table><thead><tr><th>${t("thOrder")}</th><th>${t("thSharedBy")}</th><th class="num">${t("thPrice")}</th></tr></thead><tbody>
                ${exp.items.map(it => {
                    const who = it.people.filter(id => person(id));
                    const whoHtml = who.length === state.people.length && state.people.length > 1
                        ? `<span class="muted">${t("everyone")}</span>`
                        : (who.map(pill).join(" ") || `<span class="muted">${t("noOnePayerCovers")}</span>`);
                    return `<tr><td>${esc(it.name || t("defaultItem"))}</td><td>${whoHtml}</td>${moneyCell(toCents(it.price))}</tr>`;
                }).join("")}
                </tbody></table></details>`;
        }

        const warnings = [];
        if (exp.mode === "itemized" && b.itemsTotal !== b.total) {
            warnings.push(t("warnDiff", { items: money(b.itemsTotal), diff: money(Math.abs(b.total - b.itemsTotal)) }));
        }
        if (b.unassigned > 0) warnings.push(t("warnUnassigned", { amt: money(b.unassigned) }));

        return `
        <article class="card expense">
            <div class="expense-head">
                <div>
                    <h3 class="expense-name">${esc(exp.name)}</h3>
                    <div class="expense-meta">${t("paidBy")} ${pill(exp.payer)} · ${splitText}</div>
                </div>
                <div class="expense-right">
                    <span class="expense-amount"><span class="ico ico-money" aria-hidden="true"></span>${money(b.total)}</span>
                    <button type="button" class="btn soft small" data-edit="${exp.id}">✎ ${t("edit")}</button>
                </div>
            </div>
            <div class="expense-body">
                <div class="shares">
                    <div class="share-chips">${chips}</div>
                    ${items}
                    ${warnings.map(w => `<p class="warn">${w}</p>`).join("")}
                </div>
                ${exp.receipt ? `<img class="receipt-thumb" src="${exp.receipt}" alt="${esc(t("receiptFor", { name: exp.name }))}" data-view-receipt="${exp.id}">` : ""}
            </div>
        </article>`;
    }).join("");
}

// ---------- Spending pie (below the shared expenses) ----------
let spendSlices = [];   // what each pie slice stands for, for the tooltip

const pct = (part, whole) => `${(whole ? (part / whole) * 100 : 0).toFixed(1).replace(/\.0$/, "")}%`;

function renderSpend() {
    const r = lastResult;
    const order = new Map(state.people.map((p, i) => [p.id, i]));
    // One slice per bill, grouped by payer so each person's bills sit together.
    spendSlices = state.expenses
        .map(exp => ({ exp, total: r.perExpense.get(exp.id).total, payer: person(exp.payer) }))
        .filter(s => s.total > 0)
        .sort((a, b) => (order.get(a.exp.payer) ?? 1e9) - (order.get(b.exp.payer) ?? 1e9));
    const total = spendSlices.reduce((a, s) => a + s.total, 0);
    $("spendCard").classList.toggle("hidden", !total);
    const noReport = !state.expenses.length || !state.people.length;
    $("reportCta").classList.toggle("hidden", noReport);
    $("reportBtnSummary").classList.toggle("hidden", noReport);
    hidePieTip();
    if (!total) return;

    const cx = 100, cy = 100, rad = 96;
    const point = a => [cx + rad * Math.sin(a), cy - rad * Math.cos(a)];
    let angle = 0;
    const paths = spendSlices.map((s, i) => {
        const color = s.payer ? s.payer.color : "#ccc";
        const label = `${s.exp.name}: ${money(s.total)} (${pct(s.total, total)}), ${t("paidBy")} ${s.payer ? s.payer.name : t("removed")}`;
        const common = `class="slice" data-slice="${i}" fill="${color}" tabindex="0" aria-label="${esc(label)}"`;
        if (spendSlices.length === 1) return `<circle ${common} cx="${cx}" cy="${cy}" r="${rad}"/>`;
        const start = angle;
        angle += (s.total / total) * Math.PI * 2;
        const [x1, y1] = point(start), [x2, y2] = point(angle);
        const large = angle - start > Math.PI ? 1 : 0;
        return `<path ${common} d="M${cx},${cy} L${x1.toFixed(2)},${y1.toFixed(2)} A${rad},${rad} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z"/>`;
    });
    const pie = $("spendPie");
    pie.innerHTML = paths.join("");
    pie.setAttribute("aria-label", t("spendAria", { n: spendSlices.length, amt: `${state.currency}${(total / 100).toFixed(2)}` }));

    // Legend: one group per payer, listing the bills they paid.
    const groups = [];
    spendSlices.forEach((s, i) => {
        const key = s.exp.payer;
        let g = groups.find(x => x.key === key);
        if (!g) groups.push(g = { key, payer: s.payer, sum: 0, rows: [] });
        g.sum += s.total;
        g.rows.push({ s, i });
    });
    $("spendLegend").innerHTML = groups.map(g => `
        <div class="spend-group">
            <div class="spend-payer">${pill(g.key)} <span class="muted">${t("spendPaidShare", { amt: money(g.sum), pct: pct(g.sum, total) })}</span></div>
            <ul>${g.rows.map(({ s, i }) => `
                <li data-slice="${i}">
                    <span class="swatch" style="--pc:${s.payer ? s.payer.color : "#ccc"}" aria-hidden="true"></span>
                    <span class="spend-name">${esc(s.exp.name)}</span>
                    <span class="num">${money(s.total)}</span>
                    <span class="num spend-pct">${pct(s.total, total)}</span>
                </li>`).join("")}
            </ul>
        </div>`).join("") + `
        <div class="spend-total"><span>${t("total")}</span><span class="num">${money(total)}</span><span class="num spend-pct">100%</span></div>`;
}

function showPieTip(i, evt) {
    const s = spendSlices[i];
    if (!s) return;
    const total = spendSlices.reduce((a, x) => a + x.total, 0);
    const tip = $("pieTip");
    tip.innerHTML = `<b>${esc(s.exp.name)}</b>
        <div class="tip-row"><span>${money(s.total)}</span><span class="muted">${pct(s.total, total)}</span></div>
        <div>${t("paidBy")} ${pill(s.exp.payer)}</div>`;
    tip.classList.remove("hidden");
    const wrap = $("spendPie").parentElement.getBoundingClientRect();
    let x, y;
    if (evt && evt.clientX !== undefined) { x = evt.clientX - wrap.left; y = evt.clientY - wrap.top; }
    else { const b = evt.target.getBoundingClientRect(); x = b.left + b.width / 2 - wrap.left; y = b.top + b.height / 2 - wrap.top; }
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = `${Math.max(0, Math.min(wrap.width - w, x + 12))}px`;
    tip.style.top = `${Math.max(0, y - h - 12)}px`;
    document.querySelectorAll("[data-slice]").forEach(el => el.classList.toggle("active", el.dataset.slice === String(i)));
}
function hidePieTip() {
    $("pieTip").classList.add("hidden");
    document.querySelectorAll("[data-slice].active").forEach(el => el.classList.remove("active"));
}
$("spendPie").addEventListener("pointermove", e => {
    const i = e.target.closest("[data-slice]")?.dataset.slice;
    i === undefined ? hidePieTip() : showPieTip(Number(i), e);
});
$("spendPie").addEventListener("pointerleave", hidePieTip);
$("spendPie").addEventListener("focusin", e => {
    const i = e.target.closest("[data-slice]")?.dataset.slice;
    if (i !== undefined) showPieTip(Number(i), { target: e.target });
});
$("spendPie").addEventListener("focusout", hidePieTip);
$("spendLegend").addEventListener("pointerover", e => {
    const i = e.target.closest("[data-slice]")?.dataset.slice;
    if (i === undefined) return hidePieTip();
    const slice = $("spendPie").querySelector(`[data-slice="${i}"]`);
    showPieTip(Number(i), { target: slice });
});
$("spendLegend").addEventListener("pointerleave", hidePieTip);

// ---------- 2. Individual expenses ----------
function renderIndividual() {
    const r = lastResult;
    if (!state.people.length) {
        $("individualList").innerHTML = `<div class="empty">${t("nobodyHere")}</div>`;
        return;
    }
    $("individualList").innerHTML = state.people.map((p, i) => {
        const rows = state.expenses.map(exp => {
            const b = r.perExpense.get(exp.id);
            const share = b.shares.get(p.id) || 0;
            const paid = exp.payer === p.id ? b.total : 0;
            if (!share && !paid) return "";
            return `<tr><td>${esc(exp.name)}</td>${moneyCell(share)}${moneyCell(paid)}</tr>`;
        }).join("");
        return `
        <article class="card person-card" style="--pc:${p.color}">
            <h3>${esc(p.name)} ${netBadge(r.net[i])}</h3>
            <table>
                <thead><tr><th>${t("thItem")}</th><th class="num">${t("thShare")}</th><th class="num">${t("thPaid")}</th></tr></thead>
                <tbody>${rows || `<tr><td colspan="3" class="muted">${t("notInAny")}</td></tr>`}</tbody>
                <tfoot><tr><td>${t("total")}</td>${moneyCell(r.spent[i])}${moneyCell(r.paid[i])}</tr></tfoot>
            </table>
        </article>`;
    }).join("");
}

// ---------- 3. Total amount owed ----------
function renderOwe() {
    const r = lastResult;
    const people = state.people;
    if (people.length < 2) {
        $("oweMatrix").innerHTML = `<p class="muted">${t("needTwo")}</p>`;
        $("pairwiseList").innerHTML = "";
        $("flowList").innerHTML = "";
        $("exportImgBtn").disabled = true;
        return;
    }

    $("exportImgBtn").disabled = false;

    // Matrix: row owes column
    const head = `<tr><th class="corner">${t("owesArrow")}</th>${people.map(p => `<th>${pill(p.id)}</th>`).join("")}<th>${t("totalOwes")}</th></tr>`;
    const body = people.map((p, i) => `<tr><td>${pill(p.id)}</td>${
        people.map((_, j) => i === j ? `<td class="self"></td>` : moneyCell(r.matrix[i][j])).join("")
    }${moneyCell(r.owes[i])}</tr>`).join("");
    const owedRow = `<tr class="total"><td>${t("totalOwedTo")}</td>${people.map((_, j) => moneyCell(r.owedTo[j])).join("")}<td class="self"></td></tr>`;
    const netRow = `<tr><td><b>${t("net")}</b> <span class="muted">${t("netHint")}</span></td>${
        people.map((_, j) => `<td class="num ${r.net[j] > 0 ? "pos" : r.net[j] < 0 ? "neg" : "zero"}">${money(r.net[j])}</td>`).join("")
    }<td class="self"></td></tr>`;
    $("oweMatrix").innerHTML = `<table class="matrix"><thead>${head}</thead><tbody>${body}${owedRow}${netRow}</tbody></table>`;

    $("pairwiseList").innerHTML = r.pairwise.length
        ? r.pairwise.map(x => {
            const key = `${x.from}|${x.to}`;
            const open = openPairs.has(key);
            return `<li>
                ${pill(x.from)} <span class="arrow">${t("pays")}</span> ${pill(x.to)}
                <span class="amt">${money(x.amount)}</span>
                <button type="button" class="link-btn" data-pair="${esc(key)}" aria-expanded="${open}">${t(open ? "hideDetails" : "seeDetails")}</button>
                <div class="pair-detail ${open ? "" : "hidden"}">${pairDetail(x.from, x.to)}</div>
            </li>`;
        }).join("")
        : `<li class="muted">${t("everyoneSquare")}</li>`;

    // Cash in / cash out per person (pair-by-pair netting)
    $("flowList").innerHTML = people.map((p, i) => {
        let inSum = 0, outSum = 0;
        const rows = people.map((q, j) => {
            if (i === j) return "";
            const n = r.matrix[j][i] - r.matrix[i][j]; // >0: q pays p
            const cin = n > 0 ? n : 0, cout = n < 0 ? n : 0;
            inSum += cin; outSum += cout;
            return `<tr><td>${pill(q.id)}</td>${moneyCell(cin, cin ? "pos" : "")}${moneyCell(cout, cout ? "neg" : "")}</tr>`;
        }).join("");
        const flow = inSum + outSum;
        const balanced = flow === r.net[i];
        return `
        <article class="card person-card" style="--pc:${p.color}">
            <h3>${esc(p.name)} ${netBadge(flow)}</h3>
            <table>
                <thead><tr><th></th><th class="num">${t("cashIn")}</th><th class="num">${t("cashOut")}</th></tr></thead>
                <tbody>${rows}</tbody>
                <tfoot><tr><td>${t("sum")}</td>${moneyCell(inSum)}${moneyCell(outSum)}</tr></tfoot>
            </table>
            <p class="check ${balanced ? "ok" : "bad"}">${t(balanced ? "balancedOk" : "balancedBad")}</p>
        </article>`;
    }).join("");
}

// Bills behind one pair, from the left person's side: a bill the right person paid and the
// left person shared counts as minus (left owes right); a bill the left person paid and the
// right person shared counts as plus. The total is what is left after the two cancel out.
const openPairs = new Set();

function pairLines(a, b) {
    const lines = [];
    state.expenses.forEach(exp => {
        const shares = lastResult.perExpense.get(exp.id).shares;
        if (exp.payer === b && shares.get(a) > 0) lines.push({ exp, amount: -shares.get(a) });
        else if (exp.payer === a && shares.get(b) > 0) lines.push({ exp, amount: shares.get(b) });
    });
    return { lines, total: lines.reduce((s, l) => s + l.amount, 0) };
}

function pairDetail(a, b) {
    const { lines, total } = pairLines(a, b);
    const signed = c => `<td class="num ${c > 0 ? "pos" : c < 0 ? "neg" : "zero"}">${c > 0 ? "+" : ""}${money(c)}</td>`;
    const pa = person(a), pb = person(b);
    const vars = { a: esc(pa.name), b: esc(pb.name), amt: money(Math.abs(total)) };
    const result = total < 0 ? t("pairPays", vars) : total > 0 ? t("pairGets", vars) : t("allSquare");
    return `
        <p class="muted small-text">${t("pairHint", { a: esc(pa.name), b: esc(pb.name) })}</p>
        <div class="table-scroll"><table>
            <thead><tr><th>${t("thItem")}</th><th>${t("thBillPayer")}</th><th class="num">${t("thAmount")}</th></tr></thead>
            <tbody>${lines.map(l => `<tr><td>${esc(l.exp.name)}</td><td>${pill(l.exp.payer)}</td>${signed(l.amount)}</tr>`).join("")}</tbody>
            <tfoot><tr><td colspan="2">${t("total")}</td>${signed(total)}</tr></tfoot>
        </table></div>
        <p class="pair-result ${total < 0 ? "neg" : total > 0 ? "pos" : ""}">${result}</p>`;
}

$("pairwiseList").addEventListener("click", e => {
    const btn = e.target.closest("[data-pair]");
    if (!btn) return;
    const key = btn.dataset.pair;
    const open = !openPairs.has(key);
    open ? openPairs.add(key) : openPairs.delete(key);
    btn.setAttribute("aria-expanded", open);
    btn.textContent = t(open ? "hideDetails" : "seeDetails");
    btn.nextElementSibling.classList.toggle("hidden", !open);
});

// ---------- 4. Summary ----------
function renderSummary() {
    const r = lastResult;
    if (!state.expenses.length) {
        $("billSummary").innerHTML = `<p class="muted">${t("noExpenses")}</p>`;
        $("personSummary").innerHTML = "";
        return;
    }
    $("billSummary").innerHTML = `
        <table>
            <thead><tr><th>${t("thBillWhat")}</th><th>${t("thBillPayer")}</th><th class="num">${t("thAmount")}</th></tr></thead>
            <tbody>${state.expenses.map(exp =>
                `<tr><td>${esc(exp.name)}</td><td>${pill(exp.payer)}</td>${moneyCell(r.perExpense.get(exp.id).total)}</tr>`).join("")}
            </tbody>
            <tfoot><tr><td colspan="2">${t("total")}</td>${moneyCell(r.grandTotal)}</tr></tfoot>
        </table>`;

    $("personSummary").innerHTML = `
        <table>
            <thead><tr><th>${t("thName")}</th><th class="num">${t("thActual")}</th><th class="num">${t("thUpfront")}</th><th class="num">${t("thBalance")}</th></tr></thead>
            <tbody>${state.people.map((p, i) => `<tr><td>${pill(p.id)}</td>${moneyCell(r.spent[i])}${moneyCell(r.paid[i])}
                <td class="num ${r.net[i] > 0 ? "pos" : r.net[i] < 0 ? "neg" : "zero"}">${money(r.net[i])}</td></tr>`).join("")}
            </tbody>
            <tfoot><tr><td>${t("total")}</td>${moneyCell(r.spent.reduce((a, b) => a + b, 0))}${moneyCell(r.paid.reduce((a, b) => a + b, 0))}<td></td></tr></tfoot>
        </table>`;
}

// Plain-text version for pasting into a chat (no HTML escaping).
function settleUpText() {
    const r = lastResult;
    const fmt = c => `${state.currency}${(c / 100).toFixed(2)}`;
    const name = id => person(id)?.name ?? "?";
    const lines = [
        t("settleTitle", { title: state.title || t("defaultTrip") }),
        t("totalSpent", { amt: fmt(r.grandTotal) }),
        "",
    ];
    state.expenses.forEach(exp => lines.push(t("billLine", {
        name: exp.name, amt: fmt(r.perExpense.get(exp.id).total), payer: name(exp.payer),
    })));
    lines.push("", t("whoPaysWhom"));
    if (!r.pairwise.length) lines.push(t("everyoneSquareExcl"));
    r.pairwise.forEach(x => lines.push(t("transferLine", { from: name(x.from), to: name(x.to), amt: fmt(x.amount) })));
    return lines.join("\n");
}

// ================= Plan your trip =================
// A step-by-step planner for a trip that hasn't happened yet. Kept apart from the trip itself
// (its own storage key), so planning never touches the recorded expenses.
const PLAN_KEY = "splitbill-plan-v1";
const PLAN_STEPS = ["name", "date", "location", "people", "names", "budget", "tentative"];
const PLAN_LABELS = {
    name: "planStepName", date: "planStepDate", location: "planStepLocation", people: "planStepPeople",
    names: "planStepNames", budget: "planStepBudget", tentative: "planStepTentative",
};
// A place: what the user calls it, an optional Google Maps link, and the pin read from that link.
// `auto` remembers a name filled in from a link, so a new link can replace it but never a typed name.
const newPlace = () => ({ id: uid(), name: "", link: "", lat: null, lng: null, auto: "" });
const emptyPlan = () => ({
    step: 0, reached: 0, name: "", start: "", startTime: "", end: "", endTime: "",
    origin: newPlace(), places: [newPlace()], count: 2, names: [], budget: [],
});
// Only plain web links are allowed, so a pasted link can't run script when opened.
const isWebLink = s => /^https?:\/\/\S+$/i.test((s || "").trim());

let plan = loadPlan();
let planErrorKey = "";

function loadPlan() {
    try {
        const p = JSON.parse(localStorage.getItem(PLAN_KEY));
        if (p && typeof p === "object") {
            const merged = { ...emptyPlan(), ...p };
            // Plans saved before places existed had one location and one link.
            if (!Array.isArray(p.places)) merged.places = [{ ...newPlace(), name: p.location || "", link: p.mapLink || "" }];
            if (!merged.places.length) merged.places = [newPlace()];
            delete merged.location;
            delete merged.mapLink;
            return merged;
        }
    } catch (_) { /* unavailable or corrupt */ }
    return emptyPlan();
}
function savePlan() {
    try { localStorage.setItem(PLAN_KEY, JSON.stringify(plan)); } catch (_) { /* ignore */ }
}

const parseDay = s => { const [y, m, d] = (s || "").split("-").map(Number); return y ? new Date(y, m - 1, d) : null; };
const planDays = () => {
    const a = parseDay(plan.start), b = parseDay(plan.end) || a;
    return a ? Math.round((b - a) / 86400000) + 1 : 0;
};
// A cost is either a group total or a per-person amount (multiplied by the number of people).
const costTotal = it => toCents(it.amount) * (it.mode === "person" ? Math.max(plan.count, 0) : 1);
const planTotal = () => plan.budget.reduce((s, it) => s + costTotal(it), 0);
let planCalcRow = null;   // the cost whose calculator is showing

// ---------- Mini calculator ----------
// Evaluates + − × ÷, brackets and postfix % (10% = 0.1) without eval(). Returns null when invalid.
function calcEvaluate(expr) {
    const src = String(expr).replace(/[×xX]/g, "*").replace(/[÷:]/g, "/").replace(/[−–]/g, "-").replace(/,/g, "");
    const tokens = src.match(/\d*\.?\d+|[-+*/%()]|\S/g) || [];
    let i = 0;
    const peek = () => tokens[i];
    const factor = () => {
        let tok = tokens[i++];
        if (tok === "-") { const v = factor(); return v === null ? null : -v; }
        if (tok === "+") return factor();
        let v;
        if (tok === "(") { v = sum(); if (tokens[i++] !== ")") return null; }
        else if (tok !== undefined && /^\d*\.?\d+$/.test(tok)) v = parseFloat(tok);
        else return null;
        while (peek() === "%") { i++; v = v === null ? null : v / 100; }
        return v;
    };
    const term = () => {
        let v = factor();
        while (v !== null && (peek() === "*" || peek() === "/")) {
            const op = tokens[i++], r = factor();
            if (r === null || (op === "/" && r === 0)) return null;
            v = op === "*" ? v * r : v / r;
        }
        return v;
    };
    function sum() {
        let v = term();
        while (v !== null && (peek() === "+" || peek() === "-")) {
            const op = tokens[i++], r = term();
            if (r === null) return null;
            v = op === "+" ? v + r : v - r;
        }
        return v;
    }
    if (!tokens.length) return null;
    const v = sum();
    return i === tokens.length && Number.isFinite(v) ? v : null;
}
const calcText = v => String(Math.round(v * 100) / 100);

function planDateText() {
    const locale = window.I18n.getLang() === "ms" ? "ms-MY" : "en-GB";
    const fmtDay = d => d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "long", year: "numeric" });
    const fmtTime = hm => {
        const [h, m] = hm.split(":").map(Number);
        return new Date(2000, 0, 1, h, m).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
    };
    const a = parseDay(plan.start), b = parseDay(plan.end);
    if (!a) return "";
    const days = planDays();
    const start = fmtDay(a) + (plan.startTime ? `, ${fmtTime(plan.startTime)}` : "");
    let range = start;
    if (b && days > 1) range = `${start} – ${fmtDay(b)}${plan.endTime ? `, ${fmtTime(plan.endTime)}` : ""}`;
    else if (plan.endTime) range = `${start} – ${fmtTime(plan.endTime)}`;
    return `${range} · ${days > 1 ? t("planDays", { n: days }) : t("planOneDay")}`;
}

// What stops the current step from moving on ("" when it's fine).
function planCheck(step) {
    switch (PLAN_STEPS[step]) {
        case "name": return plan.name.trim() ? "" : "planErrName";
        case "date":
            if (!plan.start) return "planErrDate";
            if (plan.end && plan.end < plan.start) return "planErrEnd";
            // Same day (or no end date): the end time can't be before the start time.
            if ((!plan.end || plan.end === plan.start) && plan.startTime && plan.endTime && plan.endTime < plan.startTime) return "planErrEndTime";
            return "";
        case "location":
            if (!plan.places.some(p => p.name.trim())) return "planErrLocation";
            return [plan.origin, ...plan.places].some(p => p.link.trim() && !isWebLink(p.link)) ? "planErrLink" : "";
        case "people": return plan.count >= 1 ? "" : "planErrPeople";
        default: return "";
    }
}

function setPlanError(key) {
    planErrorKey = key;
    $("planError").textContent = key ? t(key) : "";
}

function renderPlan() {
    const step = plan.step;
    const key = PLAN_STEPS[step];
    const last = PLAN_STEPS.length - 1;

    $("planSteps").innerHTML = PLAN_STEPS.map((k, i) => `
        <li class="${i === step ? "current" : ""} ${i < step || i <= plan.reached ? "done" : ""}">
            <button type="button" data-plan-go="${i}" ${i > plan.reached ? "disabled" : ""} ${i === step ? 'aria-current="step"' : ""}>
                <span class="plan-dot">${i + 1}</span><span class="plan-label">${t(PLAN_LABELS[k])}</span>
            </button>
        </li>`).join("");
    $("planBar").style.width = `${(step / last) * 100}%`;
    $("planCount").textContent = t("planStepOf", { n: step + 1, total: PLAN_STEPS.length });

    const q = text => `<h3 class="plan-q">${text}</h3>`;
    let body = "";
    if (key === "name") {
        body = `${q(t("planNameQ"))}
            <input type="text" data-plan="name" value="${esc(plan.name)}" placeholder="${esc(t("planNamePh"))}" aria-label="${esc(t("planStepName"))}" autocomplete="off">`;
    } else if (key === "date") {
        body = `${q(t("planDateQ"))}
            <div class="grid-2">
                <label class="field">${t("planStart")}<input type="date" data-plan="start" value="${esc(plan.start)}"></label>
                <label class="field">${t("planStartTime")}<input type="time" data-plan="startTime" value="${esc(plan.startTime)}"></label>
                <label class="field">${t("planEnd")}<input type="date" data-plan="end" value="${esc(plan.end)}" min="${esc(plan.start)}"></label>
                <label class="field">${t("planEndTime")}<input type="time" data-plan="endTime" value="${esc(plan.endTime)}"></label>
            </div>`;
    } else if (key === "location") {
        body = `${q(t("planLocationQ"))}
            <p class="muted small-text">${t("planMapLinkHint")}</p>
            <div class="plan-loc-group">
                <h4>${t("planFrom")}</h4>
                ${placeHtml(plan.origin, "origin", t("planStartBadge"), t("planFromPh"), false)}
            </div>
            <div class="plan-loc-group">
                <h4>${t("planTo")}</h4>
                ${plan.places.map((p, i) => placeHtml(p, p.id, String(i + 1), t("planLocationPh"), plan.places.length > 1)).join("")}
                <div><button type="button" class="btn ghost small" data-place-add>${t("planAddPlace")}</button></div>
            </div>`;
    } else if (key === "people") {
        body = `${q(t("planPeopleQ"))}
            <div class="plan-counter">
                <button type="button" class="icon-btn" data-plan-count="-1" aria-label="${esc(t("planFewer"))}">−</button>
                <input type="number" data-plan="count" min="1" max="99" inputmode="numeric" value="${plan.count}" aria-label="${esc(t("planStepPeople"))}">
                <button type="button" class="icon-btn" data-plan-count="1" aria-label="${esc(t("planMore"))}">+</button>
            </div>`;
    } else if (key === "names") {
        body = `${q(t("planNamesQ"))}
            <p class="muted small-text">${t("planNamesHint")}</p>
            <div class="plan-names">${Array.from({ length: plan.count }, (_, i) => `
                <input type="text" data-plan-name="${i}" value="${esc(plan.names[i] || "")}" placeholder="${esc(t("planPersonPh", { n: i + 1 }))}" aria-label="${esc(t("planPersonPh", { n: i + 1 }))}" autocomplete="off">`).join("")}
            </div>`;
    } else if (key === "budget") {
        if (!plan.budget.length) plan.budget.push({ id: uid(), label: "", amount: "", mode: "total" });
        if (!plan.budget.some(it => it.id === planCalcRow)) planCalcRow = plan.budget[0].id;
        body = `${q(t("planBudgetQ"))}
            <p class="plan-for">
                <span class="pill" style="--pc:${COLORS[0]}">${plan.count === 1 ? t("planForOnePerson") : t("planForPeople", { n: plan.count })}</span>
                <button type="button" class="link-btn" data-plan-go="3">${t("edit")}</button>
            </p>
            <p class="muted small-text">${t("planBudgetHint")}</p>
            <div class="plan-costs">${plan.budget.map(it => {
                const active = it.id === planCalcRow;
                const mode = it.mode === "person" ? "person" : "total";
                const ops = [["+", "calcAdd"], ["−", "calcSubtract"], ["×", "calcMultiply"], ["÷", "calcDivide"], ["%", "calcPercent"]];
                return `
                <div class="plan-cost-wrap ${active ? "active" : ""}" data-cost="${it.id}">
                    <div class="plan-cost">
                        <input type="text" data-cost-f="label" value="${esc(it.label)}" placeholder="${esc(t("planItemPh"))}" aria-label="${esc(t("thItem"))}" autocomplete="off">
                        <input type="number" data-cost-f="amount" min="0" step="0.01" inputmode="decimal" value="${esc(it.amount)}" placeholder="0.00" aria-label="${esc(t("thAmount"))}">
                        <div class="seg plan-mode" role="group" aria-label="${esc(t("planCostMode"))}">
                            <button type="button" data-cost-mode="person" class="${mode === "person" ? "active" : ""}" aria-pressed="${mode === "person"}">${t("planModePerson")}</button>
                            <button type="button" data-cost-mode="total" class="${mode === "total" ? "active" : ""}" aria-pressed="${mode === "total"}">${t("planModeTotal")}</button>
                        </div>
                        <button type="button" class="icon-btn" data-cost-remove="${it.id}" aria-label="${esc(t("planRemoveCost"))}">&times;</button>
                    </div>
                    <p class="plan-cost-note muted small-text ${mode === "person" && toCents(it.amount) ? "" : "hidden"}">${t("planTimesPeople", { n: plan.count, amt: money(costTotal(it)) })}</p>
                    <div class="plan-calc ${active ? "" : "hidden"}">
                        <input type="text" data-calc inputmode="decimal" placeholder="${esc(t("planCalcPh"))}" aria-label="${esc(t("planCalcPh"))}" autocomplete="off">
                        <div class="calc-keys">
                            ${ops.map(([sym, label]) => `<button type="button" class="calc-key" data-calc-op="${sym}" aria-label="${esc(t(label))}" title="${esc(t(label))}">${sym}</button>`).join("")}
                            <button type="button" class="calc-key calc-word" data-calc-round title="${esc(t("calcRound"))}">${t("calcRound")}</button>
                            <button type="button" class="calc-key calc-eq" data-calc-eq aria-label="${esc(t("calcEqual"))}" title="${esc(t("calcEqual"))}">=</button>
                        </div>
                        <p class="error calc-error" aria-live="polite"></p>
                    </div>
                </div>`;
            }).join("")}
            </div>
            <div class="plan-cost-foot">
                <button type="button" class="btn ghost small" data-cost-add>${t("planAddCost")}</button>
                <span class="plan-total">${t("planBudgetTotal")}: <b id="planTotal">${money(planTotal())}</b></span>
            </div>`;
    } else {
        body = planTentativeHtml();
    }
    $("planBody").innerHTML = body;
    $("planError").textContent = planErrorKey ? t(planErrorKey) : "";
    if (key === "tentative") drawPlanMap();

    const namesEmpty = key === "names" && !plan.names.slice(0, plan.count).some(n => n && n.trim());
    const nextLabel = step === last - 1 ? t("planSeeTentative") : namesEmpty ? t("planSkip") : t("planNext");
    $("planNav").innerHTML = step === last
        ? `<button type="button" class="btn ghost danger-text" data-plan-reset>${t("planStartOver")}</button>
           <span class="spacer"></span>
           <button type="button" class="btn ghost" data-plan-go="0">${t("edit")}</button>
           <button type="button" class="btn" data-plan-download>⬇ ${t("download")}</button>`
        : `${step > 0 ? `<button type="button" class="btn ghost" data-plan-back>${t("planBack")}</button>` : ""}
           <span class="spacer"></span>
           <button type="submit" class="btn">${nextLabel}</button>`;
}

function planTentativeHtml() {
    const total = planTotal();
    const days = planDays();
    const names = plan.names.slice(0, plan.count).map(n => (n || "").trim()).filter(Boolean);
    const perPerson = plan.count ? Math.round(total / plan.count) : 0;
    const row = (label, value, step) => `
        <div class="plan-row">
            <span class="plan-row-label">${label}</span>
            <span class="plan-row-value">${value}</span>
            <button type="button" class="link-btn" data-plan-go="${step}">${t("edit")}</button>
        </div>`;
    const who = `${plan.count === 1 ? t("planOnePerson") : t("planPeopleN", { n: plan.count })}${
        names.length ? `<span class="plan-people">${names.map((n, i) => `<span class="pill" style="--pc:${COLORS[i % COLORS.length]}">${esc(n)}</span>`).join("")}</span>` : ""}`;
    const costs = plan.budget.filter(it => it.label.trim() || toCents(it.amount));
    return `
        <div class="plan-tentative">
            <h3 class="plan-trip-name">${esc(plan.name)}</h3>
            <p class="muted">${t("planTentativeTitle")}</p>
            ${row(t("planWhen"), esc(planDateText()), 1)}
            ${row(t("planWhere"), whereHtml(), 2)}
            <div class="plan-map hidden" id="planMap" role="region" aria-label="${esc(t("planMapAria"))}"></div>
            ${row(t("planWho"), who, 4)}
            <div class="plan-budget">
                <div class="plan-budget-head">
                    <h4>${t("planStepBudget")}</h4>
                    <button type="button" class="link-btn" data-plan-go="5">${t("edit")}</button>
                </div>
                ${costs.length ? `<table>
                    <tbody>${costs.map(it => `<tr><td>${esc(it.label || t("defaultItem"))}${it.mode === "person"
                        ? ` <span class="muted small-text">(${money(toCents(it.amount))} × ${plan.count})</span>` : ""}</td>${moneyCell(costTotal(it))}</tr>`).join("")}</tbody>
                    <tfoot><tr><td>${t("planBudgetTotal")}</td>${moneyCell(total)}</tr></tfoot>
                </table>` : `<p class="muted">${t("planNoBudget")}</p>`}
            </div>
            <div class="plan-stats">
                <div class="plan-stat"><span>${t("planBudgetTotal")}</span><b>${money(total)}</b></div>
                <div class="plan-stat"><span>${t("planPerPerson")}</span><b>${money(perPerson)}</b></div>
                ${days > 1 ? `<div class="plan-stat"><span>${t("planPerPersonDay")}</span><b>${money(Math.round(perPerson / days))}</b></div>` : ""}
            </div>
        </div>`;
}

// ---------- Places (location step) ----------
const linkStatus = new Map();   // place key -> status text key ("planLinkFinding", …) while/after reading a link
const linkTimers = new Map();

const placeByKey = key => (key === "origin" ? plan.origin : plan.places.find(p => p.id === key));
const placeLinkHtml = p => isWebLink(p.link)
    ? `<a class="plan-map-link" href="${esc(p.link.trim())}" target="_blank" rel="noopener noreferrer">${t("planOpenMap")}</a>` : "";

function linkStatusText(key, p) {
    const s = linkStatus.get(key);
    if (s === "planLinkFound") return t("planLinkFound", { name: esc(p.auto || p.name) });
    if (s) return t(s);
    return p.link.trim() && p.lat !== null ? t("planLinkPin") : "";
}

function placeHtml(p, key, badge, placeholder, removable) {
    return `
        <div class="plan-place" data-place="${esc(key)}">
            <div class="plan-place-head">
                <span class="plan-badge ${key === "origin" ? "origin" : ""}" aria-hidden="true">${esc(badge)}</span>
                <input type="text" data-place-f="name" value="${esc(p.name)}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" autocomplete="off">
                ${removable ? `<button type="button" class="icon-btn" data-place-remove="${esc(key)}" aria-label="${esc(t("planRemovePlace"))}">&times;</button>` : ""}
            </div>
            <input type="url" data-place-f="link" value="${esc(p.link)}" placeholder="${esc(t("planMapLinkPh"))}" aria-label="${esc(t("planMapLink"))}" inputmode="url" autocomplete="off">
            <p class="plan-link-status small-text" data-link-status>${linkStatusText(key, p)}</p>
        </div>`;
}

function setLinkStatus(key, status) {
    if (status) linkStatus.set(key, status); else linkStatus.delete(key);
    const el = $("planBody").querySelector(`[data-place="${CSS.escape(key)}"] [data-link-status]`);
    const p = placeByKey(key);
    if (el && p) {
        el.innerHTML = linkStatusText(key, p);
        el.classList.toggle("bad", status === "planLinkFail");
    }
}

// Read the place out of a pasted link. Full links are read here; short share links
// (maps.app.goo.gl/…) are followed by /api/map-link, since the browser can't follow them.
async function readPlaceLink(key) {
    const p = placeByKey(key);
    if (!p) return;
    const link = p.link.trim();
    if (!isWebLink(link)) { setLinkStatus(key, ""); return; }
    let info = window.MapLink.parse(link);
    if (window.MapLink.isShortLink(link) || !info || (!info.name && info.lat === null)) {
        setLinkStatus(key, "planLinkFinding");
        try {
            const r = await fetch(`/api/map-link?url=${encodeURIComponent(link)}`);
            info = r.ok ? await r.json() : null;
        } catch (_) { info = null; }
    }
    if (placeByKey(key) !== p || p.link.trim() !== link) return;   // changed while waiting
    if (!info || (!info.name && info.lat === null)) { setLinkStatus(key, "planLinkFail"); return; }
    p.lat = info.lat;
    p.lng = info.lng;
    if (info.name && (!p.name.trim() || p.name === p.auto)) {
        p.name = info.name;
        const input = $("planBody").querySelector(`[data-place="${CSS.escape(key)}"] [data-place-f="name"]`);
        if (input) input.value = info.name;
    }
    if (info.name) p.auto = info.name;
    setLinkStatus(key, info.name ? "planLinkFound" : "planLinkPin");
    if (planErrorKey === "planErrLocation" && p.name.trim()) setPlanError("");
    savePlan();
}

function whereHtml() {
    const o = plan.origin;
    const from = o.name.trim() || o.lat !== null
        ? `<div class="plan-where-line"><span class="plan-badge origin">${esc(t("planStartBadge"))}</span>
               <span><span class="muted">${t("planFromLabel")}</span> ${esc(o.name.trim() || `${o.lat}, ${o.lng}`)} ${placeLinkHtml(o)}</span></div>` : "";
    const to = plan.places.filter(p => p.name.trim() || p.lat !== null).map((p, i) => `
        <div class="plan-where-line"><span class="plan-badge">${i + 1}</span>
            <span>${esc(p.name.trim() || `${p.lat}, ${p.lng}`)} ${placeLinkHtml(p)}</span></div>`).join("");
    return from + to;
}

// ---------- Map on the tentative step ----------
// With a Google Maps API key (from /api/map-config) the map is drawn with the Maps JavaScript API:
// one numbered pin per place. Without a key, or if the key is refused, a keyless Google Maps
// embed shows the same places as a route.
let mapsKeyPromise = null;
let mapsApiPromise = null;
let mapsAuthFailed = false;

function getMapsKey() {
    if (!mapsKeyPromise) {
        mapsKeyPromise = fetch("/api/map-config")
            .then(r => (r.ok ? r.json() : {}))
            .then(j => (typeof j.key === "string" && j.key ? j.key : null))
            .catch(() => null);
    }
    return mapsKeyPromise;
}

function loadMapsApi(key) {
    if (!mapsApiPromise) {
        mapsApiPromise = new Promise((resolve, reject) => {
            window.__splitbillMapsReady = resolve;
            window.gm_authFailure = () => { mapsAuthFailed = true; drawPlanMap(); };
            const s = document.createElement("script");
            const lang = window.I18n.getLang() === "ms" ? "ms" : "en";
            s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&language=${lang}&callback=__splitbillMapsReady`;
            s.async = true;
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }
    return mapsApiPromise;
}

function planMapPoints() {
    const pts = [];
    const add = (p, label, origin) => {
        if (p.name.trim() || p.lat !== null) pts.push({ label, origin, name: p.name.trim(), lat: p.lat, lng: p.lng });
    };
    add(plan.origin, t("planStartBadge"), true);
    plan.places.filter(p => p.name.trim() || p.lat !== null).forEach((p, i) => add(p, String(i + 1), false));
    return pts;
}

function drawEmbedMap(el, pts) {
    const at = p => (p.lat !== null ? `${p.lat},${p.lng}` : p.name);
    const src = pts.length === 1
        ? `https://maps.google.com/maps?q=${encodeURIComponent(at(pts[0]))}&z=13&output=embed`
        : `https://maps.google.com/maps?saddr=${encodeURIComponent(at(pts[0]))}&daddr=${pts.slice(1).map(p => encodeURIComponent(at(p))).join("+to:")}&output=embed`;
    el.innerHTML = `<iframe src="${esc(src)}" title="${esc(t("planMapAria"))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>`;
}

async function drawJsMap(el, pts) {
    const g = window.google.maps;
    const map = new g.Map(el, { zoom: 12, center: { lat: 4.2, lng: 101.9 }, mapTypeControl: false, streetViewControl: false, fullscreenControl: true });
    const geocoder = new g.Geocoder();
    const bounds = new g.LatLngBounds();
    const info = new g.InfoWindow();
    let placed = 0;
    for (const p of pts) {
        let pos = p.lat !== null ? { lat: p.lat, lng: p.lng } : null;
        if (!pos) {
            // No pin in the link (or no link): look the name up.
            try {
                const { results } = await geocoder.geocode({ address: p.name });
                if (results[0]) pos = results[0].geometry.location.toJSON();
            } catch (_) { /* not found */ }
        }
        if (!pos || !el.isConnected) continue;
        const marker = new g.Marker({
            map, position: pos, title: p.name,
            label: { text: p.label, color: "#ffffff", fontWeight: "700" },
            zIndex: p.origin ? 1 : 10,
        });
        marker.addListener("click", () => { info.setContent(document.createTextNode(p.name || `${pos.lat}, ${pos.lng}`)); info.open({ map, anchor: marker }); });
        bounds.extend(pos);
        placed++;
    }
    if (!placed) { drawEmbedMap(el, pts); return; }
    if (placed === 1) { map.setCenter(bounds.getCenter()); map.setZoom(13); } else map.fitBounds(bounds, 48);
}

async function drawPlanMap() {
    const el = $("planMap");
    if (!el) return;
    const pts = planMapPoints();
    el.classList.toggle("hidden", !pts.length);
    if (!pts.length) return;
    const key = mapsAuthFailed ? null : await getMapsKey();
    if (!el.isConnected) return;
    if (!key) { drawEmbedMap(el, pts); return; }
    try {
        await loadMapsApi(key);
        if (el.isConnected && !mapsAuthFailed) await drawJsMap(el, pts);
    } catch (_) {
        if (el.isConnected) drawEmbedMap(el, pts);
    }
}

// Jumping ahead stops at the first earlier step that isn't filled in yet.
function jumpPlan(target) {
    for (let i = 0; i < target; i++) {
        const err = planCheck(i);
        if (err) { goPlan(i); setPlanError(err); return; }
    }
    goPlan(target);
}

function goPlan(step) {
    plan.step = Math.max(0, Math.min(PLAN_STEPS.length - 1, step));
    plan.reached = Math.max(plan.reached, plan.step);
    setPlanError("");
    savePlan();
    renderPlan();
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    $("planSteps").closest(".plan-card").scrollIntoView({ behavior, block: "start" });
    $("planBody").querySelector("input")?.focus({ preventScroll: true });
}

$("planForm").addEventListener("submit", e => {
    e.preventDefault();
    const err = planCheck(plan.step);
    if (err) { setPlanError(err); $("planBody").querySelector("input")?.focus(); return; }
    goPlan(plan.step + 1);
});

// Typing updates the plan without re-rendering, so the cursor stays put.
$("planForm").addEventListener("input", e => {
    const el = e.target;
    if (el.dataset.plan === "count") {
        const n = parseInt(el.value, 10);
        plan.count = Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : 0;
    } else if (el.dataset.plan) {
        plan[el.dataset.plan] = el.value;
        if (el.dataset.plan === "start") {
            const end = $("planBody").querySelector("[data-plan='end']");
            if (end) end.min = el.value;
        }
    } else if (el.dataset.planName !== undefined) {
        plan.names[Number(el.dataset.planName)] = el.value;
        const btn = $("planNav").querySelector("[type='submit']");
        const empty = !plan.names.slice(0, plan.count).some(n => n && n.trim());
        if (btn) btn.textContent = empty ? t("planSkip") : t("planNext");
    } else if (el.dataset.costF) {
        const it = plan.budget.find(x => x.id === el.closest("[data-cost]").dataset.cost);
        if (it) it[el.dataset.costF] = el.value;
        updatePlanCosts();
    } else if (el.dataset.placeF) {
        const key = el.closest("[data-place]").dataset.place;
        const p = placeByKey(key);
        if (!p) return;
        p[el.dataset.placeF] = el.value;
        if (el.dataset.placeF === "link") {
            // A new link means a new pin; read it once typing or pasting has settled.
            p.lat = p.lng = null;
            clearTimeout(linkTimers.get(key));
            linkTimers.set(key, setTimeout(() => readPlaceLink(key), 400));
        }
    } else if (el.dataset.calc !== undefined) {
        el.closest(".plan-calc").querySelector(".calc-error").textContent = "";
        return;
    }
    if (planErrorKey) setPlanError("");
    savePlan();
});

// Refresh the running total and each per-person note without re-rendering the inputs.
function updatePlanCosts() {
    const total = $("planTotal");
    if (total) total.innerHTML = money(planTotal());
    plan.budget.forEach(it => {
        const note = $("planBody").querySelector(`[data-cost="${it.id}"] .plan-cost-note`);
        if (!note) return;
        note.innerHTML = t("planTimesPeople", { n: plan.count, amt: money(costTotal(it)) });
        note.classList.toggle("hidden", !(it.mode === "person" && toCents(it.amount)));
    });
}

// Show the calculator under whichever cost is being worked on.
function showCalcFor(id) {
    if (planCalcRow === id) return;
    planCalcRow = id;
    $("planBody").querySelectorAll(".plan-cost-wrap").forEach(w => {
        const on = w.dataset.cost === id;
        w.classList.toggle("active", on);
        w.querySelector(".plan-calc").classList.toggle("hidden", !on);
    });
}
$("planForm").addEventListener("focusin", e => {
    const wrap = e.target.closest(".plan-cost-wrap");
    if (wrap) showCalcFor(wrap.dataset.cost);
});

// "=": work out the sum and put the answer into this cost's amount.
function calcEquals(wrap) {
    const box = wrap.querySelector("[data-calc]");
    const err = wrap.querySelector(".calc-error");
    if (!box.value.trim()) return;
    const v = calcEvaluate(box.value);
    if (v === null || v < 0) { err.textContent = t("calcError"); return; }
    err.textContent = "";
    const it = plan.budget.find(x => x.id === wrap.dataset.cost);
    box.value = calcText(v);
    it.amount = (Math.round(v * 100) / 100).toFixed(2);
    wrap.querySelector("[data-cost-f='amount']").value = it.amount;
    updatePlanCosts();
    savePlan();
}

$("planForm").addEventListener("keydown", e => {
    // Enter in the calculator means "=", not "next step".
    if (e.key === "Enter" && e.target.dataset.calc !== undefined) {
        e.preventDefault();
        calcEquals(e.target.closest(".plan-cost-wrap"));
    }
});

$("planForm").addEventListener("click", e => {
    const calcWrap = e.target.closest(".plan-cost-wrap");
    if (calcWrap && e.target.closest("[data-calc-op], [data-calc-round], [data-calc-eq], [data-cost-mode]")) {
        const box = calcWrap.querySelector("[data-calc]");
        const err = calcWrap.querySelector(".calc-error");
        const op = e.target.closest("[data-calc-op]");
        const mode = e.target.closest("[data-cost-mode]");
        if (mode) {
            const it = plan.budget.find(x => x.id === calcWrap.dataset.cost);
            it.mode = mode.dataset.costMode;
            calcWrap.querySelectorAll("[data-cost-mode]").forEach(b => {
                const on = b === mode;
                b.classList.toggle("active", on);
                b.setAttribute("aria-pressed", on);
            });
            updatePlanCosts();
            savePlan();
            return;
        }
        if (op) {
            // Start from the amount already entered when the calculator is empty.
            const amount = calcWrap.querySelector("[data-cost-f='amount']").value;
            if (!box.value.trim() && amount && op.dataset.calcOp !== "%") box.value = amount;
            box.value = op.dataset.calcOp === "%" ? `${box.value.trimEnd()}%` : `${box.value.trimEnd()} ${op.dataset.calcOp} `;
            err.textContent = "";
        } else if (e.target.closest("[data-calc-round]")) {
            const v = calcEvaluate(box.value || calcWrap.querySelector("[data-cost-f='amount']").value);
            if (v === null) err.textContent = t("calcError");
            else { box.value = String(Math.round(v)); err.textContent = ""; }
        } else {
            calcEquals(calcWrap);
        }
        box.focus();
        return;
    }
    const go = e.target.closest("[data-plan-go]");
    if (go) { jumpPlan(Number(go.dataset.planGo)); return; }
    if (e.target.closest("[data-plan-back]")) { goPlan(plan.step - 1); return; }
    const count = e.target.closest("[data-plan-count]");
    if (count) {
        plan.count = Math.max(1, Math.min(99, (plan.count || 0) + Number(count.dataset.planCount)));
        $("planBody").querySelector("[data-plan='count']").value = plan.count;
        if (planErrorKey) setPlanError("");
        savePlan();
        return;
    }
    if (e.target.closest("[data-plan-download]")) { openReport("plan"); return; }
    if (e.target.closest("[data-place-add]")) {
        const p = newPlace();
        plan.places.push(p);
        savePlan();
        renderPlan();
        $("planBody").querySelector(`[data-place="${p.id}"] input`)?.focus();
        return;
    }
    const removePlace = e.target.closest("[data-place-remove]");
    if (removePlace) {
        plan.places = plan.places.filter(p => p.id !== removePlace.dataset.placeRemove);
        if (!plan.places.length) plan.places.push(newPlace());
        linkStatus.delete(removePlace.dataset.placeRemove);
        savePlan();
        renderPlan();
        return;
    }
    if (e.target.closest("[data-cost-add]")) {
        const id = uid();
        plan.budget.push({ id, label: "", amount: "", mode: "total" });
        planCalcRow = id;
        savePlan();
        renderPlan();
        $("planBody").querySelector(`[data-cost="${id}"] input`)?.focus();
        return;
    }
    const remove = e.target.closest("[data-cost-remove]");
    if (remove) {
        plan.budget = plan.budget.filter(x => x.id !== remove.dataset.costRemove);
        savePlan();
        renderPlan();
        return;
    }
    if (e.target.closest("[data-plan-reset]") && confirm(t("planStartOverConfirm"))) {
        plan = emptyPlan();
        setPlanError("");
        savePlan();
        renderPlan();
    }
});

// The step list sits above the form, so it needs its own listener.
$("planSteps").addEventListener("click", e => {
    const go = e.target.closest("[data-plan-go]");
    if (go && !go.disabled) jumpPlan(Number(go.dataset.planGo));
});

// ================= Friends events =================
$("getStartedBtn").addEventListener("click", () => {
    const input = $("personName");
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    input.scrollIntoView({ behavior, block: "center" });
    input.focus({ preventScroll: true });
});

// ---------- Use the plan for the real trip ----------
// Nothing is changed until the confirmation section's Proceed button: it shows the trip name,
// the people and the planned costs as shared expenses (split equally between everyone), and
// "Edit expenses" lets the user fix names, amounts and who paid before anything is saved.
let planDraft = null;   // { title, names: [string], expenses: [{ id, name, amount, payer: index }], editing }
let planDraftError = "";

function planDraftFromPlan() {
    const seen = new Map();   // lower-case name -> index in names
    const names = [];
    Array.from({ length: Math.max(plan.count, 1) }, (_, i) => (plan.names[i] || "").trim() || t("planPersonPh", { n: i + 1 }))
        .forEach(n => { if (!seen.has(n.toLowerCase())) { seen.set(n.toLowerCase(), names.length); names.push(n); } });
    const expenses = plan.budget
        .filter(it => costTotal(it) > 0)
        .map(it => ({ id: uid(), name: it.label.trim() || t("defaultItem"), amount: (costTotal(it) / 100).toFixed(2), payer: 0 }));
    return { title: plan.name.trim(), names, expenses, editing: false };
}

function renderUsePlan() {
    const card = $("usePlanCard");
    const d = planDraft;
    card.classList.toggle("hidden", !d);
    if (!d) return;
    const total = d.expenses.reduce((s, x) => s + toCents(x.amount), 0);
    const pillFor = i => `<span class="pill" style="--pc:${COLORS[i % COLORS.length]}">${esc(d.names[i] ?? "?")}</span>`;
    const options = sel => d.names.map((n, i) => `<option value="${i}" ${i === sel ? "selected" : ""}>${esc(n)}</option>`).join("");

    const list = !d.expenses.length
        ? `<p class="muted">${t("usePlanNoExpenses")}</p>`
        : d.editing
            ? `<div class="up-edit">${d.expenses.map(x => `
                <div class="up-edit-row" data-up="${x.id}">
                    <input type="text" data-up-f="name" value="${esc(x.name)}" aria-label="${esc(t("thItem"))}" autocomplete="off">
                    <input type="number" data-up-f="amount" min="0" step="0.01" inputmode="decimal" value="${esc(x.amount)}" aria-label="${esc(t("thAmount"))}">
                    <label class="up-payer"><span>${t("paidByLabel")}</span><select data-up-f="payer">${options(x.payer)}</select></label>
                    <button type="button" class="icon-btn" data-up-remove="${x.id}" aria-label="${esc(t("removeItem"))}">&times;</button>
                </div>`).join("")}
               </div>`
            : `<div class="table-scroll"><table>
                <thead><tr><th>${t("thItem")}</th><th>${t("thBillPayer")}</th><th class="num">${t("thAmount")}</th></tr></thead>
                <tbody>${d.expenses.map(x => `<tr><td>${esc(x.name)}</td><td>${pillFor(x.payer)}</td>${moneyCell(toCents(x.amount))}</tr>`).join("")}</tbody>
                <tfoot><tr><td colspan="2">${t("total")}</td>${moneyCell(total)}</tr></tfoot>
               </table></div>`;

    card.innerHTML = `
        <h2 class="card-title">${t("usePlanTitle")}</h2>
        <p class="muted up-desc">${t("usePlanDesc")}</p>
        <div class="up-facts">
            <div class="up-fact"><span>${t("usePlanTrip")}</span><b>${esc(d.title || t("defaultTrip"))}</b></div>
            <div class="up-fact"><span>${t("usePlanPeople")}</span><div class="up-people">${d.names.map((_, i) => pillFor(i)).join("")}</div></div>
        </div>
        <h3 class="up-sub">${t("usePlanExpenses")} <span class="muted small-text">· ${t("splitEveryone")}</span></h3>
        ${list}
        ${d.expenses.length ? `<p class="muted small-text up-hint">${t("usePlanPaidHint")}</p>` : ""}
        <p class="error" aria-live="assertive">${planDraftError ? t(planDraftError) : ""}</p>
        <div class="up-actions">
            <button type="button" class="btn ghost" data-up-cancel>${t("cancel")}</button>
            <span class="spacer"></span>
            ${d.expenses.length ? `<button type="button" class="btn ghost" data-up-edit>${t(d.editing ? "usePlanDoneEdit" : "usePlanEdit")}</button>` : ""}
            <button type="button" class="btn" data-up-proceed>${t("usePlanProceed")}</button>
        </div>`;
}

function proceedUsePlan() {
    const d = planDraft;
    if (d.expenses.some(x => !x.name.trim() || !toCents(x.amount))) {
        planDraftError = "usePlanErrAmount";
        renderUsePlan();
        return;
    }
    if (d.title) state.title = d.title;
    // Reuse friends already on the trip with the same name; add the rest.
    const ids = d.names.map(name => {
        const found = state.people.find(p => p.name.toLowerCase() === name.toLowerCase());
        if (found) return found.id;
        const p = { id: uid(), name, color: nextColor() };
        state.people.push(p);
        return p.id;
    });
    const everyone = [...new Set(ids)];
    d.expenses.forEach(x => state.expenses.push({
        id: uid(), name: x.name.trim(), payer: ids[x.payer] ?? ids[0], mode: "equal",
        amount: (toCents(x.amount) / 100).toFixed(2), paidOverride: "", participants: everyone, items: [], receipt: null,
    }));
    planDraft = null;
    planDraftError = "";
    renderUsePlan();
    commit();
    showTab("shared");
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    $("expenseList").scrollIntoView({ behavior, block: "start" });
}

$("usePlanBtn").addEventListener("click", () => {
    const planned = plan.name.trim() || plan.names.some(n => n && n.trim()) || plan.budget.some(it => costTotal(it) > 0);
    if (!planned) {
        alert(t("usePlanEmpty"));
        showTab("plan");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
    }
    planDraft = planDraftFromPlan();
    planDraftError = "";
    renderUsePlan();
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    $("usePlanCard").scrollIntoView({ behavior, block: "start" });
});

$("usePlanCard").addEventListener("input", e => {
    const row = e.target.closest("[data-up]");
    const x = row && planDraft.expenses.find(v => v.id === row.dataset.up);
    if (!x) return;
    const f = e.target.dataset.upF;
    x[f] = f === "payer" ? Number(e.target.value) : e.target.value;
    if (planDraftError) { planDraftError = ""; $("usePlanCard").querySelector(".error").textContent = ""; }
});

$("usePlanCard").addEventListener("click", e => {
    if (!planDraft) return;
    if (e.target.closest("[data-up-cancel]")) { planDraft = null; planDraftError = ""; renderUsePlan(); return; }
    if (e.target.closest("[data-up-proceed]")) { proceedUsePlan(); return; }
    if (e.target.closest("[data-up-edit]")) { planDraft.editing = !planDraft.editing; planDraftError = ""; renderUsePlan(); return; }
    const remove = e.target.closest("[data-up-remove]");
    if (remove) {
        planDraft.expenses = planDraft.expenses.filter(x => x.id !== remove.dataset.upRemove);
        if (!planDraft.expenses.length) planDraft.editing = false;
        renderUsePlan();
    }
});

$("addPersonForm").addEventListener("submit", e => {
    e.preventDefault();
    const name = $("personName").value.trim();
    if (!name) return;
    if (state.people.some(p => p.name.toLowerCase() === name.toLowerCase())) {
        alert(t("alreadyOnList", { name }));
        return;
    }
    state.people.push({ id: uid(), name, color: nextColor() });
    $("personName").value = "";
    commit();
    $("personName").focus();
});

$("peopleList").addEventListener("click", e => {
    const renameId = e.target.closest("[data-rename]")?.dataset.rename;
    const removeId = e.target.closest("[data-remove-person]")?.dataset.removePerson;
    if (renameId) {
        const p = person(renameId);
        const name = prompt(t("rename"), p.name)?.trim();
        if (name) { p.name = name; commit(); }
    } else if (removeId) {
        const p = person(removeId);
        const paidFor = state.expenses.filter(x => x.payer === removeId);
        if (paidFor.length) {
            alert(t("paidForFirst", { name: p.name, list: paidFor.map(x => x.name).join(", ") }));
            return;
        }
        const involved = state.expenses.some(x => x.participants?.includes(removeId) || x.items?.some(it => it.people.includes(removeId)));
        if (involved && !confirm(t("removeConfirm", { name: p.name }))) return;
        state.people = state.people.filter(x => x.id !== removeId);
        if (editorOpen()) closeExpense();
        state.expenses.forEach(x => {
            x.participants = (x.participants || []).filter(id => id !== removeId);
            (x.items || []).forEach(it => { it.people = it.people.filter(id => id !== removeId); });
        });
        commit();
    }
});

// ================= Expense list events =================
$("addExpenseBtn").addEventListener("click", () => openExpense(null));

$("expenseList").addEventListener("click", e => {
    const edit = e.target.closest("[data-edit]")?.dataset.edit;
    const view = e.target.closest("[data-view-receipt]")?.dataset.viewReceipt;
    if (edit) openExpense(edit);
    else if (view) {
        $("imageView").src = state.expenses.find(x => x.id === view).receipt;
        $("imageDialog").showModal();
    } else if (e.target.closest("[data-action='example']")) loadExample();
});

// ================= Expense dialog =================
function openExpense(id) {
    if (!state.people.length) { alert(t("addFriendsFirst")); return; }
    const all = state.people.map(p => p.id);
    draft = id
        ? clone(state.expenses.find(x => x.id === id))
        : { id: null, name: "", payer: all[0], mode: "equal", amount: "", paidOverride: "", participants: all, items: [], receipt: null };
    $("dialogTitle").textContent = t(id ? "editExpenseTitle" : "addExpenseTitle");
    $("deleteExpenseBtn").classList.toggle("hidden", !id);
    setDialogError("");
    renderDraft();
    const editor = $("expenseEditor");
    editor.classList.remove("hidden");
    editor.scrollIntoView({ behavior: "smooth", block: "start" });
    if (!id) $("dialogBody").querySelector("[data-f='name']").focus({ preventScroll: true });
}

// Keep sticky/scroll offsets clear of the pinned top bar, whose height changes with screen width.
const topbar = document.querySelector(".topbar");
if (topbar) new ResizeObserver(() =>
    document.documentElement.style.setProperty("--topbar-h", topbar.offsetHeight + "px")).observe(topbar);

function editorOpen() { return !$("expenseEditor").classList.contains("hidden"); }

function closeExpense() {
    $("expenseEditor").classList.add("hidden");
    setDialogError("");
}

function togglePills(selected, attr, extra = "") {
    return state.people.map(p => {
        const on = selected.includes(p.id);
        return `<button type="button" class="toggle ${on ? "on" : ""}" style="--pc:${p.color}" ${attr}="${p.id}" ${extra} aria-pressed="${on}">${esc(p.name)}</button>`;
    }).join("");
}

function renderDraft() {
    const d = draft;
    const payerOptions = state.people.map(p =>
        `<option value="${p.id}" ${p.id === d.payer ? "selected" : ""}>${esc(p.name)}</option>`).join("");

    const equalHtml = `
        <label class="field">${t("amountPaid")}
            <input type="number" data-f="amount" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${esc(d.amount)}">
        </label>
        <div class="field">
            <span class="field-label">${t("splitBetween")} <button type="button" class="link-btn" data-all="1">${t("everyoneLink")}</button> · <button type="button" class="link-btn" data-all="0">${t("noOneLink")}</button></span>
            <div class="toggle-row">${togglePills(d.participants, "data-participant")}</div>
        </div>`;

    const itemizedHtml = `
        <div class="field">
            <span class="field-label">${t("itemsHelp")}</span>
            <div class="item-rows">
                ${d.items.map(it => `
                <div class="item-row" data-item="${it.id}">
                    <div class="item-top">
                        <input type="text" data-if="name" placeholder="${esc(t("itemNamePh"))}" value="${esc(it.name)}" aria-label="${esc(t("itemNameAria"))}">
                        <input type="number" data-if="price" min="0" step="0.01" inputmode="decimal" placeholder="${esc(t("pricePh"))}" value="${esc(it.price)}" aria-label="${esc(t("pricePh"))}">
                        <button type="button" class="icon-btn" data-remove-item="${it.id}" aria-label="${esc(t("removeItem"))}">&times;</button>
                    </div>
                    <div class="toggle-row">
                        ${togglePills(it.people, "data-item-person", `data-item-id="${it.id}"`)}
                        <button type="button" class="link-btn" data-item-all="${it.id}">${t("all")}</button>
                    </div>
                </div>`).join("")}
            </div>
            <div><button type="button" class="btn ghost small" data-add-item>${t("addItem")}</button></div>
        </div>
        <label class="field">${t("receiptTotal")}
            <input type="number" data-f="paidOverride" min="0" step="0.01" inputmode="decimal" placeholder="${esc(t("receiptTotalPh"))}" value="${esc(d.paidOverride)}">
        </label>`;

    $("dialogBody").innerHTML = `
        <div style="display:flex;flex-direction:column;gap:14px">
            <label class="field">${t("whatFor")}
                <input type="text" data-f="name" placeholder="${esc(t("whatForPh"))}" value="${esc(d.name)}" autocomplete="off">
            </label>
            <div class="grid-2">
                <label class="field">${t("paidByLabel")} <select data-f="payer">${payerOptions}</select></label>
                <div class="field">${t("howSplit")}
                    <div class="seg">
                        <button type="button" data-mode="equal" class="${d.mode === "equal" ? "active" : ""}">${t("equally")}</button>
                        <button type="button" data-mode="itemized" class="${d.mode === "itemized" ? "active" : ""}">${t("byItems")}</button>
                    </div>
                </div>
            </div>
            ${d.mode === "equal" ? equalHtml : itemizedHtml}
            <div class="field">
                <span class="field-label">${t("receiptPhoto")}</span>
                <div class="receipt-row">
                    ${d.receipt ? `<img src="${d.receipt}" alt="${esc(t("receiptPreview"))}"><button type="button" class="link-btn" data-remove-receipt>${t("remove")}</button>` : ""}
                    <label class="btn ghost small file-btn">${t(d.receipt ? "replace" : "attachPhoto")}
                        <input type="file" accept="image/*" data-receipt hidden>
                    </label>
                </div>
            </div>
            <div class="preview" id="draftPreview"></div>
        </div>`;
    updatePreview();
}

function updatePreview() {
    const b = expenseBreakdown(draft, state.people);
    const chips = state.people.filter(p => b.shares.get(p.id) > 0)
        .map(p => `<span class="share-chip">${pill(p.id)} ${money(b.shares.get(p.id))}</span>`).join("");
    let note = "";
    if (draft.mode === "itemized" && toCents(draft.paidOverride) && b.itemsTotal !== b.total) {
        note = `<p class="warn">${t("previewDiff", { items: money(b.itemsTotal) })}</p>`;
    }
    $("draftPreview").innerHTML = `
        <div class="preview-total"><span>${t("total")}</span><span>${money(b.total)}</span></div>
        <div class="share-chips">${chips || `<span class="muted">${t("previewEmpty")}</span>`}</div>${note}`;
}

const dialogBody = $("dialogBody");

dialogBody.addEventListener("input", e => {
    const el = e.target;
    if (el.dataset.f) draft[el.dataset.f] = el.value;
    else if (el.dataset.if) {
        const item = draft.items.find(it => it.id === el.closest("[data-item]").dataset.item);
        item[el.dataset.if] = el.value;
    } else return;
    updatePreview();
});

dialogBody.addEventListener("click", e => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const all = state.people.map(p => p.id);
    const toggle = (arr, id) => arr.includes(id) ? arr.filter(x => x !== id) : [...arr, id];

    if (btn.dataset.mode) {
        draft.mode = btn.dataset.mode;
        if (draft.mode === "itemized" && !draft.items.length) {
            draft.items.push({ id: uid(), name: "", price: "", people: all });
        }
    } else if (btn.dataset.participant) {
        draft.participants = toggle(draft.participants, btn.dataset.participant);
    } else if (btn.dataset.all !== undefined) {
        draft.participants = btn.dataset.all === "1" ? all : [];
    } else if (btn.dataset.itemPerson) {
        const item = draft.items.find(it => it.id === btn.dataset.itemId);
        item.people = toggle(item.people, btn.dataset.itemPerson);
    } else if (btn.dataset.itemAll) {
        const item = draft.items.find(it => it.id === btn.dataset.itemAll);
        item.people = item.people.length === all.length ? [] : all;
    } else if (btn.dataset.removeItem) {
        draft.items = draft.items.filter(it => it.id !== btn.dataset.removeItem);
    } else if (btn.hasAttribute("data-add-item")) {
        const id = uid();
        draft.items.push({ id, name: "", price: "", people: all });
        renderDraft();
        dialogBody.querySelector(`[data-item="${id}"] [data-if="name"]`).focus();
        return;
    } else if (btn.hasAttribute("data-remove-receipt")) {
        draft.receipt = null;
    } else return;
    renderDraft();
});

dialogBody.addEventListener("change", async e => {
    if (!e.target.hasAttribute("data-receipt")) return;
    const file = e.target.files[0];
    if (!file) return;
    try {
        draft.receipt = await compressImage(file);
        renderDraft();
    } catch (_) {
        setDialogError("badImage");
    }
});

// Shrink photos so they fit in browser storage (about 100–200 KB each).
function compressImage(file, maxSide = 1100, quality = 0.7) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(img.src);
            resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = reject;
        img.src = URL.createObjectURL(file);
    });
}

$("expenseForm").addEventListener("submit", e => {
    e.preventDefault();
    const d = draft;
    d.name = d.name.trim();
    if (d.mode === "itemized") d.items = d.items.filter(it => it.name.trim() || toCents(it.price));
    const b = expenseBreakdown(d, state.people);

    const err = !d.name ? "errName"
        : !person(d.payer) ? "errPayer"
        : d.mode === "equal" && !toCents(d.amount) ? "errAmount"
        : d.mode === "equal" && !d.participants.length ? "errParticipants"
        : d.mode === "itemized" && !b.total ? "errItems"
        : "";
    if (err) {
        setDialogError(err);
        if (d.mode === "itemized" && !d.items.length) {
            d.items.push({ id: uid(), name: "", price: "", people: state.people.map(p => p.id) });
            renderDraft();
        }
        return;
    }

    const backup = clone(state.expenses);
    const isNew = !d.id;
    if (isNew) {
        d.id = uid();
        state.expenses.push(d);
    } else {
        state.expenses = state.expenses.map(x => x.id === d.id ? d : x);
    }
    if (!saveState()) {
        state.expenses = backup;
        if (isNew) d.id = null;
        setDialogError("errStorageFull");
        return;
    }
    closeExpense();
    render();
});

$("cancelBtn").addEventListener("click", closeExpense);

$("deleteExpenseBtn").addEventListener("click", () => {
    if (!draft?.id || !confirm(t("deleteConfirm", { name: draft.name || t("thisExpense") }))) return;
    state.expenses = state.expenses.filter(x => x.id !== draft.id);
    closeExpense();
    commit();
});

// ================= Toolbar =================
$("tripTitle").addEventListener("input", e => {
    state.title = e.target.value;
    updateDocTitle();
    saveState();
});

$("currency").addEventListener("input", e => {
    state.currency = e.target.value;
    saveState();
    lastResult = compute(state);
    renderShared(); renderIndividual(); renderOwe(); renderSummary();
});

function loadExample() {
    if ((state.people.length || state.expenses.length) && !confirm(t("replaceExample"))) return;
    state = clone(window.EXAMPLE_TRIP);
    commit();
}
$("exampleBtn").addEventListener("click", loadExample);

$("exportBtn").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(state.title || "splitbill").replace(/[^\w-]+/g, "_")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$("importInput").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
        const data = JSON.parse(await file.text());
        if (!Array.isArray(data.people) || !Array.isArray(data.expenses)) throw new Error("bad file");
        if ((state.people.length || state.expenses.length) && !confirm(t("replaceImport"))) return;
        state = { ...emptyState(), ...data };
        commit();
    } catch (_) {
        alert(t("badImport"));
    }
});

$("resetBtn").addEventListener("click", () => {
    if (!confirm(t("clearConfirm"))) return;
    state = emptyState();
    commit();
});

$("copyBtn").addEventListener("click", async () => {
    const text = settleUpText();
    try {
        await navigator.clipboard.writeText(text);
        $("copyStatus").textContent = t("copied");
    } catch (_) {
        prompt(t("copyThis"), text);
    }
    setTimeout(() => { $("copyStatus").textContent = ""; }, 3000);
});

// ================= Read with AI =================
let aiImages = [];   // { mediaType, data (base64), url (data URL for preview) }
let aiData = null;   // last result from /api/parse

function aiStep(step) {
    $("aiInputStep").classList.toggle("hidden", step !== "input");
    $("aiPreviewStep").classList.toggle("hidden", step !== "preview");
}


function renderAiThumbs() {
    $("aiThumbs").innerHTML = aiImages.map((img, i) => `
        <div class="ai-thumb">
            <img src="${img.url}" alt="">
            <button type="button" data-remove-ai-image="${i}" aria-label="${esc(t("aiRemoveImage"))}">&times;</button>
        </div>`).join("");
}

async function addAiFiles(files) {
    aiError("");
    for (const file of files) {
        if (!file.type.startsWith("image/")) continue;
        if (aiImages.length >= AI_MAX_IMAGES) { aiError("aiTooMany", { n: AI_MAX_IMAGES }); break; }
        try {
            const url = await compressToLimit(file, AI_MAX_IMAGE_BYTES);
            if (!url) { aiError("aiErr_image_too_large"); continue; }
            aiImages.push({ mediaType: "image/jpeg", data: url.split(",")[1], url });
        } catch (_) {
            aiError("badImage");
        }
    }
    renderAiThumbs();
}

// Re-encode an image as JPEG, stepping quality and then size down until it fits in maxBytes.
// Starts sharp so small handwriting and receipt text stay readable. Returns null if it can't fit.
function compressToLimit(file, maxBytes) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(img.src);
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            const bytesOf = url => Math.floor((url.length - url.indexOf(",") - 1) * 3 / 4);
            let side = Math.min(2000, Math.max(img.width, img.height));
            while (side >= 400) {
                const scale = side / Math.max(img.width, img.height);
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                ctx.fillStyle = "#fff"; // transparent PNGs would otherwise turn black
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                for (const q of [0.85, 0.75, 0.65, 0.55]) {
                    const url = canvas.toDataURL("image/jpeg", q);
                    if (bytesOf(url) <= maxBytes) return resolve(url);
                }
                side = Math.floor(side * 0.8);
            }
            resolve(null);
        };
        img.onerror = reject;
        img.src = URL.createObjectURL(file);
    });
}

function openAi() {
    aiData = null;
    aiError("");
    aiStep("input");
    renderAiThumbs();
    $("aiDialog").showModal();
    $("aiText").focus();
}

function setAiLoading(on) {
    $("aiLoading").classList.toggle("hidden", !on);
    $("aiReadBtn").disabled = on;
    $("aiText").disabled = on;
}

async function callParse(text) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    try {
        return await fetch("/api/parse", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
                text,
                images: aiImages.map(({ mediaType, data }) => ({ mediaType, data })),
                lang: window.I18n.getLang(),
            }),
        });
    } finally {
        clearTimeout(timer);
    }
}

async function runAi() {
    const text = $("aiText").value.trim();
    if (!text && !aiImages.length) { aiError("aiNeedInput"); return; }
    aiError("");
    setAiLoading(true);
    try {
        const res = await callParse(text);
        // Vercel's own errors (timeouts, crashes) come back as HTML, not JSON.
        const body = await res.json().catch(() => ({ error: "failed", detail: `HTTP ${res.status}` }));
        if (!res.ok) {
            if (res.status === 504) { aiError("aiErr_timeout"); return; }
            const key = window.I18n.STRINGS.en[`aiErr_${body.error}`] ? `aiErr_${body.error}` : "aiErr_failed";
            const detail = body.detail || "";
            aiError(key, { detail, why: detail ? ` (${detail})` : "" });
            return;
        }
        if (!Array.isArray(body.expenses) || !body.expenses.length) {
            aiError("aiErrNothing");
            return;
        }
        aiData = body;
        renderAiPreview();
        aiStep("preview");
    } catch (_) {
        aiError("aiErrNetwork");
    } finally {
        setAiLoading(false);
    }
}

// Turn the AI's answer into app data, merged into `base` (people matched by name).
function mergeAiResult(data, base) {
    const trip = clone(base);
    const ids = new Map(trip.people.map(p => [p.name.trim().toLowerCase(), p.id]));
    const idFor = name => {
        const clean = String(name ?? "").trim();
        const key = clean.toLowerCase();
        if (!key) return null;
        if (!ids.has(key)) {
            const p = { id: uid(), name: clean, color: nextColor(trip.people) };
            trip.people.push(p);
            ids.set(key, p.id);
        }
        return ids.get(key);
    };
    const unique = list => [...new Set(list.filter(Boolean))];
    const amount = n => (Number.isFinite(Number(n)) && Number(n) > 0 ? Number(n).toFixed(2) : "");

    const everyone = unique((data.people || []).map(idFor));
    for (const e of data.expenses || []) {
        const payer = idFor(e.payer) || everyone[0];
        if (!payer) continue;
        const exp = {
            id: uid(), name: String(e.name || "").trim() || t("defaultItem"), payer,
            mode: e.split === "itemized" ? "itemized" : "equal",
            amount: "", paidOverride: "", participants: [], items: [], receipt: null,
        };
        if (exp.mode === "equal") {
            const who = unique((e.participants || []).map(idFor));
            exp.participants = who.length ? who : everyone;
            exp.amount = amount(e.total);
            if (!toCents(exp.amount)) continue;
        } else {
            const items = (e.items || []).map(it => ({
                name: String(it.name || "").trim(),
                price: amount(it.price),
                people: unique((it.people || []).map(idFor)),
            })).filter(it => toCents(it.price));
            if (!items.length) continue;
            const group = unique(items.flatMap(it => it.people));
            exp.items = items.map(it => ({ id: uid(), ...it, people: it.people.length ? it.people : (group.length ? group : everyone) }));
            const itemsTotal = exp.items.reduce((a, it) => a + toCents(it.price), 0);
            if (toCents(e.total) && toCents(e.total) !== itemsTotal) exp.paidOverride = amount(e.total);
        }
        trip.expenses.push(exp);
    }
    if (!trip.title && data.title) trip.title = String(data.title).trim();
    return trip;
}

function aiFreshBase() {
    const cur = String(aiData?.currency || "").trim().slice(0, 4);
    return { ...emptyState(), currency: cur || state.currency };
}

function renderAiPreview() {
    const trip = mergeAiResult(aiData, aiFreshBase());
    const r = compute(trip);
    const fmt = c => `${c < 0 ? "-" : ""}${esc(trip.currency)}${(Math.abs(c) / 100).toFixed(2)}`;
    const tp = id => {
        const p = trip.people.find(x => x.id === id);
        return p ? `<span class="pill" style="--pc:${p.color}">${esc(p.name)}</span>` : "";
    };

    $("aiFound").textContent = t("aiFound", { people: trip.people.length, expenses: trip.expenses.length });

    const notes = (aiData.notes || []).filter(n => String(n).trim());
    const notesHtml = notes.length
        ? `<div class="ai-notes"><b>${t("aiNotes")}</b><ul>${notes.map(n => `<li>${esc(n)}</li>`).join("")}</ul></div>`
        : "";

    const expensesHtml = trip.expenses.map(exp => {
        const b = r.perExpense.get(exp.id);
        const sharers = trip.people.filter(p => b.shares.get(p.id) > 0);
        const splitText = exp.mode === "itemized" ? t("splitItems")
            : (sharers.length === trip.people.length ? t("splitEveryone") : t("splitN", { n: sharers.length }));
        const warn = exp.mode === "itemized" && b.itemsTotal !== b.total
            ? `<p class="warn">${t("warnDiff", { items: fmt(b.itemsTotal), diff: fmt(Math.abs(b.total - b.itemsTotal)) })}</p>` : "";
        return `
        <div class="ai-expense">
            <div class="expense-head">
                <div>
                    <b>${esc(exp.name)}</b>
                    <div class="expense-meta">${t("paidBy")} ${tp(exp.payer)} · ${splitText}</div>
                </div>
                <span class="expense-amount">${fmt(b.total)}</span>
            </div>
            <div class="share-chips">${sharers.map(p => `<span class="share-chip">${tp(p.id)} ${fmt(b.shares.get(p.id))}</span>`).join("")}</div>
            ${warn}
        </div>`;
    }).join("");

    const sharesHtml = `
        <div class="ai-shares">
            <h3>${t("aiShares")}</h3>
            <table>
                <thead><tr><th>${t("thName")}</th><th class="num">${t("thActual")}</th><th class="num">${t("thUpfront")}</th></tr></thead>
                <tbody>${trip.people.map((p, i) => `<tr><td>${tp(p.id)}</td><td class="num">${fmt(r.spent[i])}</td><td class="num">${fmt(r.paid[i])}</td></tr>`).join("")}</tbody>
                <tfoot><tr><td>${t("total")}</td><td class="num">${fmt(r.grandTotal)}</td><td></td></tr></tfoot>
            </table>
        </div>`;

    $("aiPreview").innerHTML = notesHtml + expensesHtml + sharesHtml;
}

function finishAi(newState) {
    state = newState;
    if (!commit()) return;
    aiData = null;
    aiImages = [];
    $("aiText").value = "";
    $("aiDialog").close();
    showTab("shared");
}

$("aiBtn").addEventListener("click", openAi);
$("aiCancelBtn").addEventListener("click", () => $("aiDialog").close());
$("aiReadBtn").addEventListener("click", runAi);
$("aiBackBtn").addEventListener("click", () => aiStep("input"));
$("aiAddBtn").addEventListener("click", () => finishAi(mergeAiResult(aiData, state)));
$("aiReplaceBtn").addEventListener("click", () => {
    if ((state.people.length || state.expenses.length) && !confirm(t("aiReplaceConfirm"))) return;
    finishAi(mergeAiResult(aiData, aiFreshBase()));
});

$("aiFiles").addEventListener("change", e => {
    addAiFiles([...e.target.files]);
    e.target.value = "";
});
$("aiThumbs").addEventListener("click", e => {
    const i = e.target.closest("[data-remove-ai-image]")?.dataset.removeAiImage;
    if (i === undefined) return;
    aiImages.splice(Number(i), 1);
    renderAiThumbs();
});

const drop = $("aiDrop");
drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", e => {
    e.preventDefault();
    drop.classList.remove("over");
    addAiFiles([...e.dataTransfer.files]);
});

// Paste screenshots straight into the dialog (text pastes into the box as normal).
$("aiDialog").addEventListener("paste", e => {
    const files = [...(e.clipboardData?.items || [])]
        .filter(it => it.kind === "file" && it.type.startsWith("image/"))
        .map(it => it.getAsFile())
        .filter(Boolean);
    if (files.length) {
        e.preventDefault();
        addAiFiles(files);
    }
});

// ================= Export owed amounts as an image =================
// Drawn straight onto a canvas (always in the light theme) so it works offline and needs no library.
const IMG = {
    w: 1080, pad: 64, page: "#c8c0e2", card: "#ece8f5", bar: "#746895", line: "#d6cfe7", soft: "#e0dbee",
    text: "#3d3753", muted: "#6f6889", pos: "#2f7d4f", posBg: "#d7efe0", neg: "#a5531a", negBg: "#f8e3d1",
    font: '"Quicksand", system-ui, sans-serif',
};
let exportFormat = "png";

const moneyText = c => `${c < 0 ? "-" : ""}${state.currency}${(Math.abs(c) / 100).toFixed(2)}`;

function fitText(ctx, str, maxW) {
    if (ctx.measureText(str).width <= maxW) return str;
    while (str.length > 1 && ctx.measureText(str + "…").width > maxW) str = str.slice(0, -1);
    return str + "…";
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

// Lays the image out as a list of rows, then draws them; the canvas height follows the content.
function drawExport(canvas, who) {
    const r = lastResult;
    const people = state.people;
    const i = who === "all" ? -1 : (r.idx.get(who) ?? -1);
    const p = i >= 0 ? people[i] : null;
    const { w, pad } = IMG;
    const inner = w - pad * 2;
    const rows = [];   // { h, draw(ctx, y) }
    const font = (size, weight = 600) => `${weight} ${size}px ${IMG.font}`;
    const dot = (ctx, x, y, color, size = 22) => {
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x + size / 2, y, size / 2, 0, Math.PI * 2); ctx.fill();
    };
    const right = (ctx, text, x, y) => { ctx.textAlign = "right"; ctx.fillText(text, x, y); ctx.textAlign = "left"; };
    const sectionTitle = text => rows.push({ h: 72, draw(ctx, y) {
        ctx.fillStyle = IMG.text; ctx.font = font(32, 700); ctx.fillText(text, pad, y + 48);
    } });
    const rule = () => rows.push({ h: 2, draw(ctx, y) { ctx.fillStyle = IMG.line; ctx.fillRect(pad, y, inner, 2); } });
    const netColor = c => (c > 0 ? IMG.pos : c < 0 ? IMG.neg : IMG.muted);
    const transfers = r.pairwise.filter(x => !p || x.from === p.id || x.to === p.id);

    if (!p) {
        // Everyone: one row per person with what they owe in total and their net.
        const cols = [inner * 0.56, inner * 0.78, inner];
        sectionTitle(t("tabOwe"));
        rows.push({ h: 48, draw(ctx, y) {
            ctx.font = font(22); ctx.fillStyle = IMG.muted;
            ctx.fillText(t("thName"), pad, y + 30);
            right(ctx, fitText(ctx, t("totalOwes"), inner * 0.21), pad + cols[1], y + 30);
            right(ctx, fitText(ctx, t("net"), inner * 0.2), pad + cols[2], y + 30);
        } });
        rule();
        people.forEach((q, k) => rows.push({ h: 72, draw(ctx, y) {
            dot(ctx, pad, y + 36, q.color);
            ctx.font = font(30); ctx.fillStyle = IMG.text;
            ctx.fillText(fitText(ctx, q.name, cols[0] - 48), pad + 38, y + 46);
            ctx.font = font(28, 500);
            right(ctx, moneyText(r.owes[k]), pad + cols[1], y + 46);
            ctx.font = font(28, 700); ctx.fillStyle = netColor(r.net[k]);
            right(ctx, moneyText(r.net[k]), pad + cols[2], y + 46);
        } }));
        rule();
        rows.push({ h: 44, draw(ctx, y) {
            ctx.font = font(20, 500); ctx.fillStyle = IMG.muted; ctx.fillText(`${t("net")} ${t("netHint")}`, pad, y + 32);
        } });
    } else {
        // One person: name, a net headline, then their two totals and the net.
        rows.push({ h: 96, draw(ctx, y) {
            dot(ctx, pad, y + 50, p.color, 36);
            ctx.font = font(52, 700); ctx.fillStyle = IMG.text;
            ctx.fillText(fitText(ctx, p.name, inner - 56), pad + 56, y + 68);
        } });
        rows.push({ h: 100, draw(ctx, y) {
            const c = r.net[i];
            const text = c > 0 ? t("getsBack", { amt: moneyText(c) }) : c < 0 ? t("owes", { amt: moneyText(-c) }) : t("allSquare");
            ctx.font = font(36, 700);
            const tw = Math.min(ctx.measureText(text).width, inner - 56);
            ctx.fillStyle = c > 0 ? IMG.posBg : c < 0 ? IMG.negBg : IMG.soft;
            roundRect(ctx, pad, y + 10, tw + 56, 68, 34); ctx.fill();
            ctx.fillStyle = netColor(c); ctx.fillText(fitText(ctx, text, inner - 56), pad + 28, y + 57);
        } });
        const stat = (label, value, color = IMG.text) => rows.push({ h: 72, draw(ctx, y) {
            ctx.font = font(28, 500); ctx.fillStyle = IMG.muted;
            ctx.fillText(fitText(ctx, label, inner * 0.62), pad, y + 46);
            ctx.font = font(30, 700); ctx.fillStyle = color;
            right(ctx, value, pad + inner, y + 46);
        } });
        rule();
        stat(t("totalOwes"), moneyText(r.owes[i]));
        stat(t("totalOwedTo"), moneyText(r.owedTo[i]));
        rule();
        stat(`${t("net")} ${t("netHint")}`, moneyText(r.net[i]), netColor(r.net[i]));
    }

    // Who pays whom (pair by pair), limited to this person when exporting one person.
    rows.push({ h: 24, draw() {} });
    sectionTitle(t("imgSettle"));
    if (!transfers.length) {
        rows.push({ h: 64, draw(ctx, y) { ctx.font = font(28, 500); ctx.fillStyle = IMG.muted; ctx.fillText(t("imgNothing"), pad, y + 42); } });
    }
    transfers.forEach(x => rows.push({ h: 72, draw(ctx, y) {
        const from = people[r.idx.get(x.from)], to = people[r.idx.get(x.to)];
        let text, color;
        if (!p) { text = `${from.name} ${t("pays")} ${to.name}`; color = from.color; }
        else if (x.from === p.id) { text = t("imgOwesTo", { name: to.name }); color = to.color; }
        else { text = t("imgGetsFrom", { name: from.name }); color = from.color; }
        ctx.fillStyle = IMG.soft;
        roundRect(ctx, pad, y + 6, inner, 60, 30); ctx.fill();
        dot(ctx, pad + 20, y + 36, color);
        ctx.font = font(28); ctx.fillStyle = IMG.text;
        ctx.fillText(fitText(ctx, text, inner - 300), pad + 62, y + 46);
        ctx.font = font(30, 700);
        ctx.fillStyle = p ? (x.from === p.id ? IMG.neg : IMG.pos) : IMG.text;
        right(ctx, moneyText(x.amount), pad + inner - 28, y + 46);
    } }));

    // Size the canvas to fit, then paint the frame, header and rows.
    const headerH = 150, footerH = 72, margin = 32;
    const bodyH = rows.reduce((a, row) => a + row.h, 0);
    const h = margin * 2 + headerH + 24 + bodyH + footerH;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = IMG.page; ctx.fillRect(0, 0, w, h);
    ctx.save();
    roundRect(ctx, margin, margin, w - margin * 2, h - margin * 2, 36);
    ctx.fillStyle = IMG.card; ctx.fill();
    ctx.clip();
    ctx.fillStyle = IMG.bar; ctx.fillRect(margin, margin, w - margin * 2, headerH);
    ctx.restore();
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.font = font(24);
    ctx.fillText(t("appName"), pad, margin + 52);
    ctx.fillStyle = "#fff"; ctx.font = font(44, 700);
    ctx.fillText(fitText(ctx, state.title || t("tabOwe"), inner), pad, margin + 112);
    let y = margin + headerH + 24;
    rows.forEach(row => { row.draw(ctx, y); y += row.h; });
    ctx.font = font(20, 500); ctx.fillStyle = IMG.muted;
    const locale = window.I18n.getLang() === "ms" ? "ms-MY" : "en-GB";
    ctx.fillText(new Date().toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }), pad, h - margin - 30);
}

async function refreshExport() {
    try { await document.fonts.load(`600 30px ${IMG.font}`); } catch (_) { /* fall back to the system font */ }
    drawExport($("exportCanvas"), $("exportWho").value);
}

function openExport() {
    const sel = $("exportWho");
    const prev = sel.value;
    sel.innerHTML = `<option value="all">${esc(t("exportEveryone"))}</option>` +
        state.people.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("");
    sel.value = [...sel.options].some(o => o.value === prev) ? prev : "all";
    if (!$("exportDialog").open) $("exportDialog").showModal();
    refreshExport();
}

function downloadExport() {
    const who = $("exportWho").value;
    const name = who === "all" ? (state.title || "everyone") : (person(who)?.name || "person");
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "splitbill";
    const ext = exportFormat === "jpeg" ? "jpg" : "png";
    $("exportCanvas").toBlob(blob => {
        if (!blob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${slug}-owed.${ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, `image/${exportFormat}`, 0.92);
}

$("exportImgBtn").addEventListener("click", openExport);
$("exportCancelBtn").addEventListener("click", () => $("exportDialog").close());
$("exportDownloadBtn").addEventListener("click", downloadExport);
$("exportWho").addEventListener("change", refreshExport);
$("exportFormat").addEventListener("click", e => {
    const b = e.target.closest("[data-format]");
    if (!b) return;
    exportFormat = b.dataset.format;
    $("exportFormat").querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b));
});

// ================= Full report (image / PDF) =================
// The report is laid out once as a list of rows, then painted either as one long image (PNG/JPG)
// or split into A4 pages (PDF). Like the owed-amounts export it is drawn on a canvas in the light
// theme and needs no library; the PDF is assembled by hand from one JPEG per page.
const REP = { w: 1080, pageH: 1527, margin: 32, pad: 64, band: 150, bandSmall: 72, footer: 72, box: "#f7f5fc" };
let reportFormat = "png";
let reportCache = null;   // { long, pages } canvases for the current open report

// Drawing helpers shared by the full report and the tentative plan: each builder adds rows
// (height + draw function) that paintReport lays out on one long image or on A4 pages.
function reportKit() {
    const { pad } = REP;
    const inner = REP.w - pad * 2;
    const rows = [];
    const add = (h, draw, opts = {}) => rows.push({ h, draw, ...opts });
    const gap = h => add(h, () => {}, { spacer: true });
    const font = (size, weight = 600) => `${weight} ${size}px ${IMG.font}`;
    const plain = html => String(html).replace(/<[^>]+>/g, "");
    const measure = document.createElement("canvas").getContext("2d");
    const right = (ctx, text, x, y) => { ctx.textAlign = "right"; ctx.fillText(text, x, y); ctx.textAlign = "left"; };
    const netColor = c => (c > 0 ? IMG.pos : c < 0 ? IMG.neg : IMG.muted);
    const who = id => person(id) || { name: t("removed"), color: "#cccccc" };

    // A coloured name pill, like in the app. Returns its width.
    const pillWidth = (name, max = 400) => { measure.font = font(22); return Math.min(measure.measureText(name).width, max) + 28; };
    const drawPill = (ctx, x, yc, p, max = 400) => {
        ctx.font = font(22);
        const w = pillWidth(p.name, max);
        ctx.fillStyle = p.color; roundRect(ctx, x, yc - 18, w, 36, 18); ctx.fill();
        ctx.fillStyle = IMG.text; ctx.fillText(fitText(ctx, p.name, max), x + 14, yc + 8);
        return w;
    };
    const drawBadge = (ctx, cents, xRight, yc) => {
        const text = cents > 0 ? t("getsBack", { amt: moneyText(cents) }) : cents < 0 ? t("owes", { amt: moneyText(-cents) }) : t("allSquare");
        ctx.font = font(22, 700);
        const w = ctx.measureText(text).width + 36;
        ctx.fillStyle = cents > 0 ? IMG.posBg : cents < 0 ? IMG.negBg : IMG.soft;
        roundRect(ctx, xRight - w, yc - 20, w, 40, 20); ctx.fill();
        ctx.fillStyle = netColor(cents); ctx.fillText(text, xRight - w + 18, yc + 8);
    };
    const rule = (opts = {}) => add(2, (ctx, y) => { ctx.fillStyle = IMG.line; ctx.fillRect(pad, y, inner, 2); }, opts);

    const section = (title, desc) => add(desc ? 112 : 80, (ctx, y) => {
        ctx.fillStyle = IMG.bar; roundRect(ctx, pad, y + 22, 8, 36, 4); ctx.fill();
        ctx.font = font(34, 700); ctx.fillStyle = IMG.text;
        ctx.fillText(fitText(ctx, title, inner - 24), pad + 24, y + 52);
        if (desc) { ctx.font = font(21, 500); ctx.fillStyle = IMG.muted; ctx.fillText(fitText(ctx, plain(desc), inner), pad, y + 92); }
    }, { keep: true });
    const subHead = title => add(60, (ctx, y) => {
        ctx.font = font(27, 700); ctx.fillStyle = IMG.text; ctx.fillText(fitText(ctx, title, inner), pad, y + 40);
    }, { keep: true });

    // Simple table. cols: [{ w: fraction of width, right: bool }]. A cell is a string,
    // { pill: personId }, or { text, color }.
    const table = (cols, head, body, foot) => {
        let x = pad;
        const xs = cols.map(c => { const at = x; x += c.w * inner; return at; });
        const cell = (ctx, v, k, y, weight) => {
            const c = cols[k], w = c.w * inner, base = xs[k];
            if (v && v.pill) { drawPill(ctx, base, y - 8, who(v.pill), w - 40); return; }
            const text = typeof v === "object" && v ? v.text : String(v ?? "");
            ctx.font = font(24, weight);
            ctx.fillStyle = (v && v.color) || IMG.text;
            const fitted = fitText(ctx, text, w - 16);
            if (c.right) right(ctx, fitted, base + w, y); else ctx.fillText(fitted, base, y);
        };
        add(46, (ctx, y) => head.forEach((h, k) => {
            const c = cols[k], w = c.w * inner;
            ctx.font = font(20); ctx.fillStyle = IMG.muted;
            const fitted = fitText(ctx, h, w - 12);
            if (c.right) right(ctx, fitted, xs[k] + w, y + 30); else ctx.fillText(fitted, xs[k], y + 30);
        }), { keep: true });
        rule({ keep: true });
        body.forEach(cells => add(52, (ctx, y) => cells.forEach((v, k) => cell(ctx, v, k, y + 34, 500))));
        if (foot) {
            rule();
            add(56, (ctx, y) => foot.forEach((v, k) => cell(ctx, v, k, y + 38, 700)));
        }
    };
    const moneyCellV = (c, color) => ({ text: moneyText(c), color: c === 0 ? IMG.muted : color || IMG.text });

    return { pad, inner, rows, add, gap, font, plain, measure, right, netColor, who, pillWidth, drawPill, drawBadge, rule, section, subHead, table, moneyCellV };
}

function buildReportRows() {
    const r = lastResult;
    const people = state.people;
    const { pad, inner, rows, add, gap, font, measure, right, netColor, who, pillWidth, drawPill, drawBadge, rule, section, subHead, table, moneyCellV } = reportKit();

    // ---- Overview tiles ----
    add(132, (ctx, y) => {
        const tiles = [[t("reportSpent"), moneyText(r.grandTotal)], [t("reportPeople"), String(people.length)], [t("reportBills"), String(state.expenses.length)]];
        const tw = (inner - 32) / 3;
        tiles.forEach(([label, value], k) => {
            const x = pad + k * (tw + 16);
            ctx.fillStyle = IMG.soft; roundRect(ctx, x, y + 8, tw, 104, 22); ctx.fill();
            ctx.font = font(20); ctx.fillStyle = IMG.muted; ctx.fillText(fitText(ctx, label, tw - 40), x + 22, y + 44);
            ctx.font = font(34, 700); ctx.fillStyle = IMG.text; ctx.fillText(fitText(ctx, value, tw - 40), x + 22, y + 92);
        });
    });
    gap(16);

    // ---- 1. Shared expenses ----
    section(t("sharedTitle"), t("sharedDesc"));
    state.expenses.forEach(exp => {
        const b = r.perExpense.get(exp.id);
        const sharers = people.filter(p => b.shares.get(p.id) > 0);
        const splitText = exp.mode === "itemized" ? t("splitItems")
            : (sharers.length === people.length ? t("splitEveryone") : t("splitN", { n: sharers.length }));

        // Lay the share chips out into lines that fit the box.
        const boxPad = 24, maxLine = inner - boxPad * 2;
        const lines = [[]];
        let lineW = 0;
        sharers.forEach(p => {
            measure.font = font(22, 500);
            const w = pillWidth(p.name, 260) + 8 + measure.measureText(moneyText(b.shares.get(p.id))).width;
            if (lineW && lineW + w > maxLine) { lines.push([]); lineW = 0; }
            lines[lines.length - 1].push({ p, w });
            lineW += w + 22;
        });
        const boxH = 20 + 48 + 44 + lines.length * 48 + 14;
        add(boxH + 14, (ctx, y) => {
            ctx.fillStyle = REP.box; roundRect(ctx, pad, y, inner, boxH, 24); ctx.fill();
            ctx.strokeStyle = IMG.line; ctx.lineWidth = 2; ctx.stroke();
            const x0 = pad + boxPad;
            ctx.font = font(28, 700);
            const amt = moneyText(b.total);
            const amtW = ctx.measureText(amt).width;
            ctx.fillStyle = IMG.text; ctx.font = font(30, 700);
            ctx.fillText(fitText(ctx, exp.name, maxLine - amtW - 40), x0, y + 58);
            ctx.font = font(28, 700); right(ctx, amt, pad + inner - boxPad, y + 58);
            // paid by [pill] · split text
            ctx.font = font(21, 500); ctx.fillStyle = IMG.muted;
            const lead = t("paidBy");
            ctx.fillText(lead, x0, y + 104);
            let x = x0 + ctx.measureText(lead).width + 10;
            x += drawPill(ctx, x, y + 96, who(exp.payer), 240) + 10;
            ctx.font = font(21, 500); ctx.fillStyle = IMG.muted;
            ctx.fillText(fitText(ctx, `· ${splitText}`, pad + inner - boxPad - x), x, y + 104);
            lines.forEach((line, li) => {
                let cx = x0;
                const yc = y + 112 + 30 + li * 48;
                line.forEach(({ p, w }) => {
                    const pw = drawPill(ctx, cx, yc, p, 260);
                    ctx.font = font(22, 500); ctx.fillStyle = IMG.text;
                    ctx.fillText(moneyText(b.shares.get(p.id)), cx + pw + 8, yc + 8);
                    cx += w + 22;
                });
            });
        });
        if (exp.mode === "itemized" && exp.items.length) {
            exp.items.forEach(it => {
                const ids = it.people.filter(id => person(id));
                const whoText = ids.length === people.length && people.length > 1 ? t("everyone")
                    : (ids.map(id => person(id).name).join(", ") || t("noOnePayerCovers"));
                add(40, (ctx, y) => {
                    const x0 = pad + 24;
                    ctx.font = font(21, 600); ctx.fillStyle = IMG.text;
                    ctx.fillText(fitText(ctx, it.name || t("defaultItem"), inner * 0.34), x0, y + 27);
                    ctx.font = font(20, 500); ctx.fillStyle = IMG.muted;
                    ctx.fillText(fitText(ctx, whoText, inner * 0.44), x0 + inner * 0.36, y + 27);
                    ctx.font = font(21, 600); ctx.fillStyle = IMG.text;
                    right(ctx, moneyText(toCents(it.price)), pad + inner - 24, y + 27);
                });
            });
            gap(10);
        }
        gap(12);
    });
    rule();
    add(60, (ctx, y) => {
        ctx.font = font(28, 700); ctx.fillStyle = IMG.text;
        ctx.fillText(t("total"), pad, y + 42); right(ctx, moneyText(r.grandTotal), pad + inner, y + 42);
    });
    gap(28);

    // ---- Where the money went ----
    const order = new Map(people.map((p, i) => [p.id, i]));
    const slices = state.expenses
        .map(exp => ({ exp, total: r.perExpense.get(exp.id).total, payer: who(exp.payer) }))
        .filter(s => s.total > 0)
        .sort((a, b) => (order.get(a.exp.payer) ?? 1e9) - (order.get(b.exp.payer) ?? 1e9));
    const spendTotal = slices.reduce((a, s) => a + s.total, 0);
    if (spendTotal) {
        section(t("spendTitle"));
        add(420, (ctx, y) => {
            const cx = REP.w / 2, cy = y + 205, rad = 185;
            let angle = -Math.PI / 2;
            slices.forEach(s => {
                const end = angle + (s.total / spendTotal) * Math.PI * 2;
                ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, rad, angle, end); ctx.closePath();
                ctx.fillStyle = s.payer.color; ctx.fill();
                if (slices.length > 1) { ctx.strokeStyle = IMG.text; ctx.lineWidth = 2.5; ctx.stroke(); }
                angle = end;
            });
        });
        const groups = [];
        slices.forEach(s => {
            let g = groups.find(x => x.key === s.exp.payer);
            if (!g) groups.push(g = { key: s.exp.payer, payer: s.payer, sum: 0, items: [] });
            g.sum += s.total; g.items.push(s);
        });
        groups.forEach(g => {
            add(56, (ctx, y) => {
                const w = drawPill(ctx, pad, y + 30, g.payer, 300);
                ctx.font = font(21, 500); ctx.fillStyle = IMG.muted;
                ctx.fillText(t("spendPaidShare", { amt: moneyText(g.sum), pct: pct(g.sum, spendTotal) }), pad + w + 12, y + 38);
            }, { keep: true });
            g.items.forEach(s => add(42, (ctx, y) => {
                ctx.fillStyle = s.payer.color; roundRect(ctx, pad + 18, y + 13, 16, 16, 5); ctx.fill();
                ctx.font = font(23, 600); ctx.fillStyle = IMG.text;
                ctx.fillText(fitText(ctx, s.exp.name, inner * 0.6), pad + 48, y + 29);
                right(ctx, moneyText(s.total), pad + inner - 110, y + 29);
                ctx.font = font(21, 500); ctx.fillStyle = IMG.muted;
                right(ctx, pct(s.total, spendTotal), pad + inner, y + 29);
            }));
            gap(8);
        });
        rule();
        add(58, (ctx, y) => {
            ctx.font = font(25, 700); ctx.fillStyle = IMG.text;
            ctx.fillText(t("total"), pad, y + 40);
            right(ctx, moneyText(spendTotal), pad + inner - 110, y + 40);
            right(ctx, "100%", pad + inner, y + 40);
        });
        gap(28);
    }

    // Name + net badge heading used by the per-person tables.
    const personHead = (p, cents) => add(70, (ctx, y) => {
        ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(pad + 14, y + 38, 14, 0, Math.PI * 2); ctx.fill();
        ctx.font = font(30, 700); ctx.fillStyle = IMG.text;
        ctx.fillText(fitText(ctx, p.name, inner * 0.5), pad + 40, y + 49);
        drawBadge(ctx, cents, pad + inner, y + 38);
    }, { keep: true });

    // ---- 2. Individual expenses ----
    section(t("individualTitle"), t("individualDesc"));
    people.forEach((p, i) => {
        personHead(p, r.net[i]);
        const body = [];
        state.expenses.forEach(exp => {
            const b = r.perExpense.get(exp.id);
            const share = b.shares.get(p.id) || 0;
            const paid = exp.payer === p.id ? b.total : 0;
            if (share || paid) body.push([exp.name, moneyCellV(share), moneyCellV(paid)]);
        });
        if (!body.length) body.push([{ text: t("notInAny"), color: IMG.muted }, "", ""]);
        table([{ w: 0.56 }, { w: 0.22, right: true }, { w: 0.22, right: true }],
            [t("thItem"), t("thShare"), t("thPaid")], body,
            [t("total"), moneyText(r.spent[i]), moneyText(r.paid[i])]);
        gap(30);
    });

    // ---- 3. Cash in / cash out ----
    if (people.length >= 2) {
        section(t("flowTitle"));
        people.forEach((p, i) => {
            let inSum = 0, outSum = 0;
            const body = [];
            people.forEach((q, j) => {
                if (i === j) return;
                const n = r.matrix[j][i] - r.matrix[i][j];
                const cin = n > 0 ? n : 0, cout = n < 0 ? n : 0;
                inSum += cin; outSum += cout;
                body.push([{ pill: q.id }, moneyCellV(cin, IMG.pos), moneyCellV(cout, IMG.neg)]);
            });
            const flow = inSum + outSum;
            const balanced = flow === r.net[i];
            personHead(p, flow);
            table([{ w: 0.5 }, { w: 0.25, right: true }, { w: 0.25, right: true }],
                ["", t("cashIn"), t("cashOut")], body,
                [t("sum"), moneyText(inSum), moneyText(outSum)]);
            add(40, (ctx, y) => {
                ctx.font = font(20, 600); ctx.fillStyle = balanced ? IMG.pos : IMG.neg;
                ctx.fillText(t(balanced ? "balancedOk" : "balancedBad"), pad, y + 26);
            });
            gap(26);
        });
    }

    // ---- 4. Summary ----
    section(t("summaryTitle"), t("summaryDesc"));
    table([{ w: 0.5 }, { w: 0.27 }, { w: 0.23, right: true }],
        [t("thBillWhat"), t("thBillPayer"), t("thAmount")],
        state.expenses.map(exp => [exp.name, { pill: exp.payer }, moneyText(r.perExpense.get(exp.id).total)]),
        [t("total"), "", moneyText(r.grandTotal)]);
    gap(30);
    table([{ w: 0.34 }, { w: 0.22, right: true }, { w: 0.22, right: true }, { w: 0.22, right: true }],
        [t("thName"), t("thActual"), t("thUpfront"), t("thBalance")],
        people.map((p, i) => [{ pill: p.id }, moneyText(r.spent[i]), moneyText(r.paid[i]), { text: moneyText(r.net[i]), color: netColor(r.net[i]) }]),
        [t("total"), moneyText(r.spent.reduce((a, b) => a + b, 0)), moneyText(r.paid.reduce((a, b) => a + b, 0)), ""]);
    gap(30);

    subHead(t("imgSettle"));
    if (!r.pairwise.length) {
        add(56, (ctx, y) => { ctx.font = font(24, 500); ctx.fillStyle = IMG.muted; ctx.fillText(t("imgNothing"), pad, y + 36); });
    }
    const transferRow = (x, opts) => add(70, (ctx, y) => {
        ctx.fillStyle = IMG.soft; roundRect(ctx, pad, y + 6, inner, 58, 29); ctx.fill();
        let cx = pad + 18;
        cx += drawPill(ctx, cx, y + 35, who(x.from), 300) + 14;
        ctx.font = font(22, 500); ctx.fillStyle = IMG.muted;
        ctx.fillText(t("pays"), cx, y + 43);
        cx += ctx.measureText(t("pays")).width + 14;
        drawPill(ctx, cx, y + 35, who(x.to), 300);
        ctx.font = font(28, 700); ctx.fillStyle = IMG.text;
        right(ctx, moneyText(x.amount), pad + inner - 24, y + 45);
    }, opts);
    r.pairwise.forEach(x => transferRow(x));

    // ---- Pair by pair details: the bills behind each transfer ----
    if (r.pairwise.length) {
        gap(30);
        section(t("pairTitle"), t("pairDesc"));
        const signedText = c => `${c > 0 ? "+" : ""}${moneyText(c)}`;
        const x0 = pad + 24, w0 = inner - 48;
        const cols = [x0, x0 + w0 * 0.5];
        for (const x of r.pairwise) {
            const a = who(x.from), b = who(x.to);
            const { lines, total } = pairLines(x.from, x.to);
            transferRow(x, { keep: true });
            add(40, (ctx, y) => {
                ctx.font = font(19, 500); ctx.fillStyle = IMG.muted;
                ctx.fillText(fitText(ctx, t("pairHint", { a: a.name, b: b.name }), w0), x0, y + 28);
            }, { keep: true });
            add(38, (ctx, y) => {
                ctx.font = font(19); ctx.fillStyle = IMG.muted;
                ctx.fillText(t("thItem"), cols[0], y + 26);
                ctx.fillText(t("thBillPayer"), cols[1], y + 26);
                right(ctx, t("thAmount"), x0 + w0, y + 26);
            }, { keep: true });
            add(2, (ctx, y) => { ctx.fillStyle = IMG.line; ctx.fillRect(x0, y, w0, 2); }, { keep: true });
            lines.forEach(l => add(46, (ctx, y) => {
                ctx.font = font(22, 500); ctx.fillStyle = IMG.text;
                ctx.fillText(fitText(ctx, l.exp.name, w0 * 0.48), cols[0], y + 31);
                drawPill(ctx, cols[1], y + 23, who(l.exp.payer), w0 * 0.25);
                ctx.font = font(22, 600); ctx.fillStyle = netColor(l.amount);
                right(ctx, signedText(l.amount), x0 + w0, y + 31);
            }));
            add(2, (ctx, y) => { ctx.fillStyle = IMG.line; ctx.fillRect(x0, y, w0, 2); }, { keep: true });
            add(50, (ctx, y) => {
                ctx.font = font(23, 700); ctx.fillStyle = IMG.text;
                ctx.fillText(t("total"), cols[0], y + 34);
                ctx.fillStyle = netColor(total);
                right(ctx, signedText(total), x0 + w0, y + 34);
            }, { keep: true });
            add(42, (ctx, y) => {
                const vars = { a: a.name, b: b.name, amt: moneyText(Math.abs(total)) };
                ctx.font = font(22, 700); ctx.fillStyle = netColor(total);
                ctx.fillText(fitText(ctx, total < 0 ? t("pairPays", vars) : total > 0 ? t("pairGets", vars) : t("allSquare"), w0), cols[0], y + 28);
            });
            gap(26);
        }
    }
    return rows;
}

// The tentative plan as report rows (no map: a picture of a map would be blank offline).
function buildPlanRows() {
    const { pad, inner, rows, add, gap, font, measure, section, table } = reportKit();
    const total = planTotal();
    const days = planDays();
    const perPerson = plan.count ? Math.round(total / plan.count) : 0;

    // Overview tiles.
    const tiles = [[t("planBudgetTotal"), moneyText(total)], [t("planPerPerson"), moneyText(perPerson)],
        days > 1 ? [t("planPerPersonDay"), moneyText(Math.round(perPerson / days))] : [t("reportPeople"), String(plan.count)]];
    add(132, (ctx, y) => {
        const tw = (inner - 32) / 3;
        tiles.forEach(([label, value], k) => {
            const x = pad + k * (tw + 16);
            ctx.fillStyle = IMG.soft; roundRect(ctx, x, y + 8, tw, 104, 22); ctx.fill();
            ctx.font = font(20); ctx.fillStyle = IMG.muted; ctx.fillText(fitText(ctx, label, tw - 40), x + 22, y + 44);
            ctx.font = font(34, 700); ctx.fillStyle = IMG.text; ctx.fillText(fitText(ctx, value, tw - 40), x + 22, y + 92);
        });
    });
    gap(12);

    const line = (text, opts = {}) => add(opts.h || 46, (ctx, y) => {
        ctx.font = font(opts.size || 26, opts.weight || 600); ctx.fillStyle = opts.color || IMG.text;
        ctx.fillText(fitText(ctx, text, inner - (opts.indent || 0)), pad + (opts.indent || 0), y + (opts.base || 32));
    });

    // When
    section(t("planWhen"));
    line(planDateText());
    gap(16);

    // Where: the starting point (S) and each place (1, 2, …), with its link written out.
    section(t("planWhere"));
    const badge = (ctx, x, yc, text, origin) => {
        ctx.fillStyle = origin ? IMG.bar : IMG.soft;
        ctx.beginPath(); ctx.arc(x + 17, yc, 17, 0, Math.PI * 2); ctx.fill();
        ctx.font = font(18, 700); ctx.fillStyle = origin ? "#fff" : IMG.text; ctx.textAlign = "center";
        ctx.fillText(text, x + 17, yc + 6); ctx.textAlign = "left";
    };
    const placeRows = (p, label, origin) => {
        const name = p.name.trim() || (p.lat !== null ? `${p.lat}, ${p.lng}` : "");
        if (!name) return;
        add(52, (ctx, y) => {
            badge(ctx, pad, y + 26, label, origin);
            ctx.font = font(26, 600); ctx.fillStyle = IMG.text;
            let x = pad + 50;
            if (origin) {
                ctx.font = font(24, 500); ctx.fillStyle = IMG.muted;
                ctx.fillText(t("planFromLabel"), x, y + 35);
                x += ctx.measureText(t("planFromLabel")).width + 10;
                ctx.font = font(26, 600); ctx.fillStyle = IMG.text;
            }
            ctx.fillText(fitText(ctx, name, pad + inner - x), x, y + 35);
        }, { keep: isWebLink(p.link) });
        if (isWebLink(p.link)) line(p.link.trim(), { h: 34, size: 19, weight: 500, color: IMG.muted, indent: 50, base: 22 });
        gap(6);
    };
    placeRows(plan.origin, t("planStartBadge"), true);
    plan.places.forEach((p, i) => placeRows(p, String(i + 1), false));
    gap(16);

    // Who: the head count, then the names as coloured pills wrapped onto lines.
    section(t("planWho"));
    line(plan.count === 1 ? t("planOnePerson") : t("planPeopleN", { n: plan.count }));
    const names = plan.names.slice(0, plan.count).map(n => (n || "").trim()).filter(Boolean);
    const lines = [[]];
    let lineW = 0;
    names.forEach((n, i) => {
        measure.font = font(22);
        const w = Math.min(measure.measureText(n).width, 300) + 28;
        if (lineW && lineW + w > inner) { lines.push([]); lineW = 0; }
        lines[lines.length - 1].push({ n, w, color: COLORS[i % COLORS.length] });
        lineW += w + 10;
    });
    if (names.length) lines.forEach(l => add(48, (ctx, y) => {
        let x = pad;
        l.forEach(({ n, w, color }) => {
            ctx.fillStyle = color; roundRect(ctx, x, y + 6, w, 36, 18); ctx.fill();
            ctx.font = font(22); ctx.fillStyle = IMG.text; ctx.fillText(fitText(ctx, n, 300), x + 14, y + 32);
            x += w + 10;
        });
    }));
    gap(20);

    // Budget
    section(t("planStepBudget"));
    const costs = plan.budget.filter(it => it.label.trim() || toCents(it.amount));
    if (!costs.length) {
        line(t("planNoBudget"), { color: IMG.muted, weight: 500 });
    } else {
        table([{ w: 0.7 }, { w: 0.3, right: true }], [t("thItem"), t("thAmount")],
            costs.map(it => [
                `${it.label.trim() || t("defaultItem")}${it.mode === "person" ? `  (${moneyText(toCents(it.amount))} × ${plan.count})` : ""}`,
                moneyText(costTotal(it)),
            ]),
            [t("planBudgetTotal"), moneyText(total)]);
    }
    return rows;
}

// Paints one canvas: page background, card, header band, the given rows and a footer.
function paintReport(rows, height, { first, page, pages, scale }) {
    const { w, margin, pad } = REP;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    const font = (size, weight = 600) => `${weight} ${size}px ${IMG.font}`;
    const bandH = first ? REP.band : REP.bandSmall;
    const inner = w - pad * 2;
    const { title, label } = reportDoc();

    ctx.fillStyle = IMG.page; ctx.fillRect(0, 0, w, height);
    ctx.save();
    roundRect(ctx, margin, margin, w - margin * 2, height - margin * 2, 36);
    ctx.fillStyle = IMG.card; ctx.fill();
    ctx.clip();
    ctx.fillStyle = IMG.bar; ctx.fillRect(margin, margin, w - margin * 2, bandH);
    ctx.restore();
    ctx.textAlign = "left";
    if (first) {
        ctx.fillStyle = "rgba(255,255,255,0.75)"; ctx.font = font(24);
        ctx.fillText(`${t("appName")} · ${label}`, pad, margin + 52);
        ctx.fillStyle = "#fff"; ctx.font = font(44, 700);
        ctx.fillText(fitText(ctx, title, inner), pad, margin + 112);
    } else {
        ctx.fillStyle = "#fff"; ctx.font = font(24, 700);
        ctx.fillText(fitText(ctx, `${title} · ${label}`, inner), pad, margin + 46);
    }
    let y = margin + bandH + 24;
    rows.forEach(row => { row.draw(ctx, y); y += row.h; });

    ctx.font = font(20, 500); ctx.fillStyle = IMG.muted;
    const locale = window.I18n.getLang() === "ms" ? "ms-MY" : "en-GB";
    ctx.fillText(new Date().toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }), pad, height - margin - 30);
    if (pages > 1) {
        ctx.textAlign = "right";
        ctx.fillText(t("reportPage", { n: page, total: pages }), w - pad, height - margin - 30);
        ctx.textAlign = "left";
    }
    return canvas;
}

function reportLong(rows) {
    const body = rows.reduce((a, row) => a + row.h, 0);
    const h = REP.margin * 2 + REP.band + 24 + body + REP.footer;
    return paintReport(rows, h, { first: true, page: 1, pages: 1, scale: Math.min(2, 30000 / h) });
}

// Splits rows into A4 pages; a row marked keep stays on the same page as the row after it.
function reportPages(rows) {
    const cap = first => REP.pageH - REP.margin * 2 - (first ? REP.band : REP.bandSmall) - 24 - REP.footer;
    const pages = [[]];
    let used = 0;
    rows.forEach((row, i) => {
        const page = pages[pages.length - 1];
        if (!page.length && row.spacer) return;
        let need = row.h;
        for (let j = i; rows[j].keep && j + 1 < rows.length; j++) need += rows[j + 1].h;
        if (page.length && used + need > cap(pages.length === 1)) {
            pages.push([]);
            used = 0;
            if (row.spacer) return;
        }
        pages[pages.length - 1].push(row);
        used += row.h;
    });
    return pages.map((p, k) => paintReport(p, REP.pageH, { first: k === 0, page: k + 1, pages: pages.length, scale: 2 }));
}

// Minimal PDF: one A4 page per JPEG image.
function buildPdf(images) {
    const enc = new TextEncoder();
    const parts = [], offsets = [];
    let len = 0;
    const push = x => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (id, body) => { offsets[id] = len; push(`${id} 0 obj\n${body}\nendobj\n`); };
    const W = 595.28, H = 841.89;
    push("%PDF-1.4\n");
    push(new Uint8Array([37, 226, 227, 207, 211, 10]));
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, `<< /Type /Pages /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] /Count ${images.length} >>`);
    images.forEach((im, i) => {
        const p = 3 + i * 3;
        obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
        const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
        obj(p + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
        offsets[p + 2] = len;
        push(`${p + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
        push(im.bytes);
        push("\nendstream\nendobj\n");
    });
    const count = 3 + images.length * 3;
    const xref = len;
    let tail = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let i = 1; i < count; i++) tail += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    push(`${tail}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: "application/pdf" });
}

const canvasBlob = (canvas, type, quality) => new Promise(res => canvas.toBlob(res, type, quality));

function saveBlob(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function showReportPreview() {
    if (!reportCache) return;
    const box = $("reportPages");
    box.replaceChildren(...(reportFormat === "pdf" ? reportCache.pages() : [reportCache.long()]));
}

// What the viewer is showing: the trip's full report, or the tentative plan.
let reportKind = "trip";
function reportDoc() {
    return reportKind === "plan"
        ? { title: plan.name || t("defaultTrip"), label: t("planTentativeTitle"), desc: t("planDownloadDesc"), file: plan.name, suffix: "tentative" }
        : { title: state.title || t("defaultTrip"), label: t("reportTitle"), desc: t("reportDesc"), file: state.title, suffix: "report" };
}

async function openReport(kind = reportKind) {
    reportKind = kind;
    const doc = reportDoc();
    $("reportTitle").textContent = doc.label;
    $("reportDialog").querySelector(".report-head p").textContent = doc.desc;
    if (!$("reportDialog").open) $("reportDialog").showModal();
    $("reportLoading").classList.remove("hidden");
    $("reportPages").replaceChildren();
    try { await document.fonts.load(`600 30px ${IMG.font}`); } catch (_) { /* fall back to the system font */ }
    const rows = kind === "plan" ? buildPlanRows() : buildReportRows();
    // Paint lazily: only the version being looked at or saved is drawn.
    let long = null, pages = null;
    reportCache = { long: () => long || (long = reportLong(rows)), pages: () => pages || (pages = reportPages(rows)) };
    $("reportLoading").classList.add("hidden");
    showReportPreview();
}

async function downloadReport() {
    if (!reportCache) return;
    const btn = $("reportDownloadBtn");
    btn.disabled = true;
    try {
        const doc = reportDoc();
        const slug = `${(doc.file || "splitbill").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "splitbill"}-${doc.suffix}`;
        if (reportFormat === "pdf") {
            const images = [];
            for (const c of reportCache.pages()) {
                const blob = await canvasBlob(c, "image/jpeg", 0.88);
                images.push({ bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height });
            }
            saveBlob(buildPdf(images), `${slug}.pdf`);
        } else {
            const blob = await canvasBlob(reportCache.long(), `image/${reportFormat}`, 0.92);
            if (blob) saveBlob(blob, `${slug}.${reportFormat === "jpeg" ? "jpg" : "png"}`);
        }
    } finally {
        btn.disabled = false;
    }
}

$("reportBtn").addEventListener("click", () => openReport("trip"));
$("reportBtnSummary").addEventListener("click", () => openReport("trip"));
$("reportCloseBtn").addEventListener("click", () => $("reportDialog").close());
$("reportDialog").addEventListener("close", () => { reportCache = null; $("reportPages").replaceChildren(); });
$("reportDownloadBtn").addEventListener("click", downloadReport);
$("reportFormat").addEventListener("click", e => {
    const b = e.target.closest("[data-format]");
    if (!b) return;
    reportFormat = b.dataset.format;
    $("reportFormat").querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b));
    showReportPreview();
});

// ================= Init =================
applyLanguage();
showTab(currentTab());
render();
renderPlan();
