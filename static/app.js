(async () => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const content = $("#page-content");
  const languageCodes = { English: "en", Kannada: "kn", Hindi: "hi", Tamil: "ta", Telugu: "te", Malayalam: "ml" };
  const languageLocales = { English: "en-IN", Kannada: "kn-IN", Hindi: "hi-IN", Tamil: "ta-IN", Telugu: "te-IN", Malayalam: "ml-IN" };
  let currentLanguage = "English";
  let translations = {};
  let translationPatterns = [];
  const translatedTextNodes = new WeakMap();
  const translatedAttributes = new WeakMap();

  function translateText(value) {
    const text = String(value ?? "");
    const trimmed = text.trim();
    const leading = text.slice(0, text.indexOf(trimmed));
    const trailing = text.slice(text.indexOf(trimmed) + trimmed.length);
    if (Object.prototype.hasOwnProperty.call(translations, trimmed)) {
      return leading + translations[trimmed] + trailing;
    }

    for (const pattern of translationPatterns) {
      const match = pattern.regex.exec(trimmed);
      if (!match) continue;
      const values = new Map();
      pattern.placeholders.forEach((name, index) => {
        if (!values.has(name)) values.set(name, match[index + 1]);
      });
      let nextValue = 0;
      const translated = pattern.value.replace(/\{([^{}]+)\}/g, (placeholder, name) => {
        const value = values.has(name) ? values.get(name) : match[nextValue + 1];
        nextValue += 1;
        return value ?? placeholder;
      });
      return leading + translated + trailing;
    }
    return text;
  }

  function applyTranslationToNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      let state = translatedTextNodes.get(node);
      if (!state || node.nodeValue !== state.rendered) {
        state = { source: node.nodeValue, rendered: node.nodeValue };
        translatedTextNodes.set(node, state);
      }
      const translated = translateText(state.source);
      if (node.nodeValue !== translated) node.nodeValue = translated;
      state.rendered = translated;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const attributes = translatedAttributes.get(node) || new Map();
    translatedAttributes.set(node, attributes);
    for (const name of ["aria-label", "aria-description", "alt", "placeholder", "title"]) {
      if (!node.hasAttribute(name)) continue;
      const value = node.getAttribute(name);
      let state = attributes.get(name);
      if (!state || value !== state.rendered) {
        state = { source: value, rendered: value };
        attributes.set(name, state);
      }
      const translated = translateText(state.source);
      if (value !== translated) node.setAttribute(name, translated);
      state.rendered = translated;
    }
    for (const child of node.childNodes) applyTranslationToNode(child);
  }

  function applyTranslations() {
    applyTranslationToNode(document.documentElement);
  }

  const translationObserver = new MutationObserver(records => {
    records.forEach(record => {
      if (record.type === "childList") record.addedNodes.forEach(applyTranslationToNode);
      else applyTranslationToNode(record.target);
    });
  });
  translationObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["aria-label", "aria-description", "alt", "placeholder", "title"],
    characterData: true,
    childList: true,
    subtree: true
  });

  function compileTranslationPatterns() {
    const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    translationPatterns = Object.entries(translations)
      .filter(([source]) => /\{[^{}]+\}/.test(source))
      .map(([source, value]) => {
        const placeholders = [];
        const parts = source.split(/(\{[^{}]+\})/g);
        const expression = parts.map(part => {
          if (/^\{[^{}]+\}$/.test(part)) {
            placeholders.push(part.slice(1, -1));
            return "([\\s\\S]+?)";
          }
          return escape(part);
        }).join("");
        return { regex: new RegExp(`^${expression}$`), placeholders, value };
      });
  }

  async function setLanguage(language, persist = true, rerender = true) {
    const code = languageCodes[language];
    if (!code) throw new Error("Please choose a supported language.");

    const dictionary = await api(`/api/translations/${code}`);
    if (persist) {
      await api("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ language })
      });
    }

    currentLanguage = language;
    translations = dictionary;
    compileTranslationPatterns();
    document.documentElement.lang = languageLocales[language];
    $("#language-selector").value = language;
    $$('select[name="language"]').forEach(select => { select.value = language; });
    $("#today-label").textContent = new Date().toLocaleDateString(languageLocales[language], { weekday: "short", day: "numeric", month: "short" });
    applyTranslations();
    if (rerender) render();
  }

  const routes = {
    dashboard: "Dashboard", talk: "Talk to SAKHI", analytics: "Business Analytics",
    transactions: "Income & Expenses", inventory: "Inventory", pricing: "Smart Pricing",
    customers: "Customers", store: "My Digital Store", schemes: "Schemes & Finance",
    community: "Community", learn: "Learn & Grow", reports: "Reports", settings: "Settings"
  };
  const loadPendingDraft = () => {
    try { return JSON.parse(sessionStorage.getItem("sakhi-pending-draft") || "null"); } catch { return null; }
  };
  const state = {
    page: "dashboard", overview: null, products: [], transactions: [], analytics: null,
    period: "monthly", reportPeriod: "monthly", pendingDraft: loadPendingDraft(),
    recognition: null, mediaRecorder: null, recordingChunks: [], recordingStream: null,
    audioCtx: null, currentAudio: null, silenceTimer: null
  };
  function setPendingDraft(draft) {
    state.pendingDraft = draft || null;
    if (state.pendingDraft) sessionStorage.setItem("sakhi-pending-draft", JSON.stringify(state.pendingDraft));
    else sessionStorage.removeItem("sakhi-pending-draft");
  }
  const noDataMessage = "No real business data available. Connect your account.";
  const money = n => new Intl.NumberFormat(languageLocales[currentLanguage], { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(n || 0));
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const dateLabel = value => value ? new Date(value).toLocaleDateString(languageLocales[currentLanguage], { day: "numeric", month: "short" }) : "—";
  const fullDate = value => value ? new Date(value).toLocaleDateString(languageLocales[currentLanguage], { day: "numeric", month: "short", year: "numeric" }) : "—";
  const icon = (name, cls = "") => `<i data-lucide="${name}"${cls ? ` class="${cls}"` : ""}></i>`;

  async function api(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const type = response.headers.get("content-type") || "";
    if (!response.ok) {
      const body = type.includes("application/json") ? await response.json() : {};
      throw new Error(translateText(body.error) || `Request failed (${response.status}).`);
    }
    return type.includes("application/json") ? response.json() : response;
  }
  function toast(message, error = false) {
    const el = document.createElement("div");
    el.className = `toast${error ? " error" : ""}`;
    el.textContent = message;
    $("#toast-region").append(el);
    setTimeout(() => el.remove(), 3500);
  }
  function refreshIcons() { if (window.lucide) window.lucide.createIcons(); }
  function setPage(page) {
    if (!routes[page]) return;
    state.page = page;
    $$(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.page === page));
    $("#crumb").textContent = routes[page];
    $("#sidebar").classList.remove("open");
    $(".mobile-overlay")?.classList.remove("show");
    render();
  }
  function heading(title, description, actions = "") {
    return `<div class="page-heading"><div><div class="eyebrow">YOUR BUSINESS, IN YOUR HANDS</div><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
  }
  function stat(label, value, iconName, color, foot = "") {
    return `<article class="card stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon ${color}">${icon(iconName)}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></article>`;
  }
  function empty(iconName, message) { return `<div class="empty-state">${icon(iconName)}${message}</div>`; }
  function transactionRows(rows, allowDelete = false) {
    if (!rows.length) return `<tr><td colspan="${allowDelete ? 6 : 5}">${empty("receipt-text", "No transactions yet. Your next sale starts a beautiful story.")}</td></tr>`;
    return rows.map(t => `<tr><td>${esc(t.item || t.category)}${t.type === "sale" && t.quantity > 1 ? ` · ${t.quantity} units` : ""}</td><td><span class="pill ${t.type === "sale" ? "pill-green" : "pill-amber"}">${t.type === "sale" ? "Sale" : "Expense"}</span></td><td>${esc(t.customer || t.note || "—")}</td><td>${dateLabel(t.created_at)}</td><td class="${t.type === "sale" ? "amount-positive" : "amount-negative"}">${t.type === "sale" ? "+" : "−"}${money(t.amount)}</td>${allowDelete ? `<td><button class="button button-danger" data-action="delete-transaction" data-id="${t.id}" aria-label="Delete" title="Delete">${icon("trash-2")} Delete</button></td>` : ""}</tr>`).join("");
  }
  function table(rows, allowDelete = false) {
    const headings = ["Description", "Type", "Details", "Date", "Amount (₹)", ...(allowDelete ? ["Actions"] : [])];
    return `<div class="table-wrap"><table class="data-table"><thead><tr>${headings.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${transactionRows(rows, allowDelete)}</tbody></table></div>`;
  }
  function render() {
    content.innerHTML = `<div class="loading-state"><span class="spinner"></span>Loading your ${routes[state.page]}…</div>`;
    const renderer = {
      dashboard: renderDashboard, talk: renderTalk, analytics: renderAnalytics,
      transactions: renderTransactions, inventory: renderInventory, pricing: renderPricing,
      customers: renderCustomers, store: renderStore, schemes: renderSchemes,
      community: renderCommunity, learn: renderLearn, reports: renderReports, settings: renderSettings
    }[state.page];
    Promise.resolve(renderer()).then(async () => {
      const status = await api("/api/data-status");
      if (!status.available && !content.textContent.includes(noDataMessage) && !content.textContent.includes(translateText(noDataMessage))) {
        content.insertAdjacentHTML("afterbegin", `<div class="risk-note section-gap">${esc(status.message || noDataMessage)} <button class="button button-light" data-page="settings">Connect your account</button></div>`);
        refreshIcons();
      }
    }).catch(showError);
  }
  function showError(err) {
    content.innerHTML = `<div class="card">${empty("circle-alert", `We couldn't load this page. ${esc(err.message)} Please try again.`)}<div style="text-align:center"><button class="button button-light" data-action="reload">Try again</button></div></div>`;
    toast(err.message, true);
    refreshIcons();
  }
  async function getOverview() {
    const [overview, products] = await Promise.all([api("/api/overview"), api("/api/products")]);
    state.overview = overview; state.products = products;
    return overview;
  }
  async function renderDashboard() {
    const data = await getOverview();
    const settings = await api("/api/settings");
    $("#sidebar-owner").textContent = settings.owner_name || "Business owner";
    const ownerInitial=(settings.owner_name||"S").trim().charAt(0).toUpperCase();
    $(".profile-mini .avatar").textContent=ownerInitial;
    $(".top-avatar").textContent=ownerInitial;
    if (!data.has_real_data) {
      content.innerHTML = `${heading("Your business snapshot", "Connect a source to see your real business records.", `<button class="button button-primary" data-page="settings">${icon("plug")} Connect your account</button>`)}
        <section class="card">${empty("database", "No real business data available. Connect your account.")}</section>`;
      refreshIcons();
      return;
    }
    const suggestions = [];
    if (data.low_stock.length) suggestions.push(["alert-circle", "A little stock check", `${data.low_stock.length} product(s) are running low. Refill before your next busy day.`]);
    if (data.profit > 0) suggestions.push(["sparkles", "Keep your momentum", `You're in the green this month. Set aside a little of your ₹${Math.round(data.profit).toLocaleString(languageLocales[currentLanguage])} profit for growth.`]);
    if (!data.transactions.length) suggestions.push(["plug", "Connect sales records", "Your inventory is available, but no sales or expense transactions have been imported yet."]);
    if (!suggestions.length) suggestions.push(["database", "Records are up to date", "Dashboard totals are calculated from the business records stored in SAKHI."]);
    content.innerHTML = `
      ${heading(`${settings.owner_name ? `A lovely day, ${esc(settings.owner_name)}` : "Your business snapshot"} <span style="color:#7960ca">✳</span>`, "Here's how your business is doing this month.", `<span class="pill pill-purple">Stored business records</span><button class="button button-light" data-page="reports">${icon("download")} Reports</button><button class="button button-primary" data-action="add-transaction">${icon("plus")} Add a transaction</button>`)}
      <div class="grid stats-grid">
        ${stat("Total revenue", money(data.revenue), "trending-up", "purple", `<span class="positive">This month</span> · ${money(data.all_time_revenue)} all time`)}
        ${stat("Expenses", money(data.expenses), "wallet", "amber", "Recorded business spending this month")}
        ${stat("Profit", money(data.profit), "sparkles", "teal", "Revenue minus recorded expenses")}
        ${stat("Average sale", data.average_order_value === null ? "—" : money(data.average_order_value), "receipt", "rose", "From recorded sales")}
      </div>
      <div class="grid main-grid">
        <section class="card chart-card"><div class="card-title-row"><div><h2>Your sales at a glance</h2><div class="tiny muted" style="margin-top:5px">Revenue and expenses · last 30 days</div></div><div class="chart-legend"><span class="legend-item"><i class="legend-dot"></i>Revenue</span><span class="legend-item"><i class="legend-dot teal"></i>Expenses</span></div></div><div class="chart-wrap"><canvas id="sales-chart" aria-label="Sales and expense chart"></canvas></div></section>
        <section class="card health-card"><div class="card-title-row"><h2>Inventory status</h2><span class="pill ${data.low_stock.length ? "pill-amber" : "pill-green"}">${data.low_stock.length ? "Needs review" : "Based on current records"}</span></div><div class="health-number">${data.low_stock.length}<small> low-stock products</small></div><div class="health-caption">Low-stock count is calculated from imported or recorded quantities and reorder thresholds.</div><div class="health-breakdown"><div><span>Products in inventory</span><b>${state.products.length}</b></div><div><span>Profit this month</span><b>${money(data.profit)}</b></div></div></section>
      </div>
      <div class="grid main-grid">
        <section class="card"><div class="card-title-row"><h2>Recent transactions</h2><button class="button button-light" data-page="transactions">View all ${icon("arrow-right")}</button></div>${table(data.transactions)}</section>
        <section class="card"><div class="card-title-row"><h2>A little nudge from SAKHI</h2>${icon("sparkles")}</div>${suggestions.slice(0,3).map(s => `<div class="suggestion"><span class="suggestion-icon">${icon(s[0])}</span><div><strong>${s[1]}</strong><p>${s[2]}</p></div></div>`).join("")}</section>
      </div>
      <div class="grid dashboard-bottom">
        <section class="card"><div class="card-title-row"><h2>Needs a little restock</h2><button class="button button-light" data-page="inventory">Inventory ${icon("arrow-right")}</button></div>${data.low_stock.length ? data.low_stock.slice(0,4).map(p => `<div class="stock-row"><div class="product-mini"><span class="product-glyph">${icon("package")}</span><span><strong>${esc(p.name)}</strong><small>${`Reorder point: ${p.low_stock} units`}</small></span></div><span class="stock-count"><strong>${`${p.quantity} left`}</strong><small>Running low</small></span></div>`).join("") : empty("package-check", "Everything is in good stock.")}</section>
        <section class="card"><div class="card-title-row"><h2>Quick hello</h2>${icon("audio-lines")}</div><p class="subheading" style="margin-bottom:15px">Have a sale to note or a question on your mind? Just say the word.</p><button class="button button-primary" data-page="talk" style="width:100%">Talk to SAKHI ${icon("arrow-up-right")}</button><div class="tiny muted" style="margin-top:12px">Kannada · हिन्दी · English · தமிழ் · తెలుగు</div></section>
      </div>`;
    refreshIcons(); drawDashboardChart();
  }
  async function drawDashboardChart() {
    if (!window.Chart) return;
    const data = await api("/api/analytics?period=monthly");
    const byDate = new Map(data.days.map(d => [d.date, d]));
    const labels = [], rev = [], exp = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0,10), row = byDate.get(key);
      labels.push(d.toLocaleDateString(languageLocales[currentLanguage], {day:"numeric",month:"short"}));
      rev.push(row?.revenue || 0); exp.push(row?.expenses || 0);
    }
    new Chart($("#sales-chart"), { type: "line", data: { labels, datasets: [
      { label: translateText("Revenue"), data: rev, borderColor: "#8062d5", backgroundColor: "#8062d51b", fill: true, tension: .38, pointRadius: 2, pointHoverRadius: 4, borderWidth: 2 },
      { label: translateText("Expenses"), data: exp, borderColor: "#59b5a4", backgroundColor: "transparent", tension: .38, pointRadius: 1, borderWidth: 2 }
    ] }, options: { maintainAspectRatio: false, responsive: true, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${money(c.raw)}` } } }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7, color: "#aaa5b3", font: { size: 9 } }, border: { display: false } }, y: { beginAtZero: true, grid: { color: "#f2f0f6" }, border: { display: false }, ticks: { color: "#aaa5b3", font: { size: 9 }, callback: v => v >= 1000 ? `₹${v/1000}k` : `₹${v}` } } } } });
  }
  const voiceHistory = () => {
    try { return JSON.parse(sessionStorage.getItem("sakhi-chat") || "[]"); } catch { return []; }
  };
  function setVoiceHistory(history) {
    sessionStorage.setItem("sakhi-chat", JSON.stringify(history.slice(-30)));
  }
  function saveChat(entry) {
    const history = [...voiceHistory(), entry].slice(-30);
    setVoiceHistory(history);
    return history;
  }
  function getLastActionId() {
    const hist = voiceHistory();
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i]?.actionId) return hist[i].actionId;
    }
    return null;
  }
  function clearActionId(actionId) {
    if (!actionId) return;
    const hist = voiceHistory().map(m => (m && m.actionId === actionId ? { ...m, actionId: null } : m));
    setVoiceHistory(hist);
  }
  function popLastExchange() {
    const hist = voiceHistory();
    if (hist.length && hist[hist.length - 1].role === "user") hist.pop();
    if (hist.length && hist[hist.length - 1].role === "assistant") hist.pop();
    if (hist.length && hist[hist.length - 1].role === "user") hist.pop();
    setVoiceHistory(hist);
  }
  function chatBubbles(history) {
    return history.length ? history.map(m => `<div class="chat-bubble ${m.role === "user" ? "user" : ""}">${esc(m.text)}<small>${esc(m.time || "Just now")}</small></div>`).join("") : `<div class="chat-bubble">Hello. Ask about your recorded sales, expenses, product demand, or current inventory.</div>`;
  }
  function draftSummaryHtml(draft) {
    if (!draft || !["sale", "expense", "purchase", "inventory_add", "inventory_update", "customer_payment"].includes(draft.intent)) return "";
    const titles = {
      sale: "Confirm Sale",
      expense: "Confirm Expense",
      purchase: "Confirm Purchase & Stock Update",
      inventory_add: "Confirm Inventory Addition",
      inventory_update: "Confirm Inventory Update",
      customer_payment: "Confirm Customer Payment",
    };
    const parts = [];
    if (draft.item) parts.push(`Item: ${esc(draft.item)}`);
    if (draft.quantity != null && draft.intent !== "expense") parts.push(`Quantity: ${esc(draft.quantity)}`);
    if (draft.unit_price != null) parts.push(`Unit price: ${money(draft.unit_price)}`);
    if (draft.amount != null) parts.push(`Total: ${money(draft.amount)}`);
    if (draft.customer) parts.push(`Customer: ${esc(draft.customer)}`);
    if (draft.category && draft.intent === "expense") parts.push(`Category: ${esc(draft.category)}`);
    const canEditModal = draft.intent === "sale" || draft.intent === "expense";
    return `<div class="chat-draft" id="chat-draft">
      <h4>${titles[draft.intent] || "Confirm Action"}</h4>
      <p>${parts.join(" · ") || "Ready to save"}</p>
      <p class="tiny muted">Say "Yes" to confirm, "No" to cancel, or click a button below.</p>
      <div class="chat-draft-actions">
        <button class="button button-primary" type="button" data-action="confirm-draft">${icon("check")} Confirm &amp; Save</button>
        ${canEditModal ? `<button class="button button-light" type="button" data-action="edit-draft">${icon("pencil")} Edit</button>` : ""}
        <button class="button button-light" type="button" data-action="cancel-draft">Cancel</button>
      </div>
    </div>`;
  }
  function refreshChatUI() {
    const historyEl = $("#chat-history");
    if (historyEl) {
      historyEl.innerHTML = chatBubbles(voiceHistory());
      historyEl.scrollTop = historyEl.scrollHeight;
    }
    const slot = $("#chat-draft-slot");
    if (slot) slot.innerHTML = draftSummaryHtml(state.pendingDraft);
    refreshIcons();
  }
  async function confirmPendingDraft(speakResponse = false) {
    if (!state.pendingDraft) return;
    const lang = $("#voice-language")?.value || "en-IN";
    const draftToSave = state.pendingDraft;
    const btn = $('[data-action="confirm-draft"]');
    if (btn) btn.disabled = true;
    try {
      const res = await api("/api/assistant/confirm", {
        method: "POST",
        body: JSON.stringify({
          draft: draftToSave,
          language: lang,
          idempotency_key: draftToSave.request_id || `confirm-${Date.now()}`
        })
      });
      setPendingDraft(null);
      state.overview = null;
      state.products = [];
      saveChat({ role: "assistant", text: res.reply || res.summary, time: "Just now", actionId: res.action_id });
      refreshChatUI();
      toast(res.summary || "Saved!");
      window.__sakhiLastReply = res.reply || res.summary;
      if (speakResponse && window.__sakhiLastReply) speakReply(window.__sakhiLastReply, lang);
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function renderTalk() {
    const settings = await api("/api/settings");
    content.innerHTML = `${heading("Talk to SAKHI", "Talk, type, or just think out loud. I'm listening in your language.", `<span class="pill pill-green">${icon("shield-check")} You're always in control</span>`)}
      <div class="grid voice-layout">
        <section class="card voice-card"><div class="voice-orbit" id="voice-orbit"><button class="mic-button" id="mic-button" aria-label="Start voice recording">${icon("mic")}</button></div><div class="voice-status" id="voice-status">I'm all ears</div><div class="voice-hint" id="voice-hint">Tap the mic and tell me about a sale, purchase, expense, payment, or question.</div>        <div class="voice-controls"><select class="select-control" id="voice-language" aria-label="Choose voice language"><option value="kn-IN" ${settings.language === "Kannada" ? "selected" : ""}>ಕನ್ನಡ · Kannada</option><option value="hi-IN" ${settings.language === "Hindi" ? "selected" : ""}>हिन्दी · Hindi</option><option value="en-IN" ${settings.language === "English" ? "selected" : ""}>English</option><option value="ta-IN" ${settings.language === "Tamil" ? "selected" : ""}>தமிழ் · Tamil</option><option value="te-IN" ${settings.language === "Telugu" ? "selected" : ""}>తెలుగు · Telugu</option><option value="ml-IN" ${settings.language === "Malayalam" ? "selected" : ""}>മലയാളം · Malayalam</option></select><button class="button button-light" id="speak-last">${icon("volume-2")} Speak reply</button></div><div class="tiny muted" style="margin-top:15px;text-align:center">Powered by Sarvam AI voice &amp; conversation.</div></section>
        <section class="card chat-card"><div class="chat-head"><span class="sakhi-avatar">s</span><span><strong>Your SAKHI</strong><span class="online-label">Answers from your business records</span></span><button class="small-icon" style="margin-left:auto" data-action="clear-chat" title="Clear conversation">${icon("rotate-ccw")}</button></div><div class="chat-history" id="chat-history">${chatBubbles(voiceHistory())}</div><div id="chat-draft-slot">${draftSummaryHtml(state.pendingDraft)}</div><form class="chat-input-row" id="chat-form"><input id="chat-input" maxlength="1000" placeholder="Ask about sales, inventory, payments or say 'Undo that'…" required aria-label="Message"><button class="chat-send" aria-label="Send message">${icon("send")}</button></form></section>
      </div><div class="grid three-col section-gap"><div class="feature-card"><span class="feature-icon">${icon("shield-check")}</span><div><h3>You're in charge</h3><p>SAKHI asks for confirmation and lets you say "Undo that" anytime.</p></div></div><div class="feature-card"><span class="feature-icon">${icon("languages")}</span><div><h3>Speak your way</h3><p>Choose Kannada, Hindi, English, Tamil or Telugu.</p></div></div><div class="feature-card"><span class="feature-icon">${icon("lock-keyhole")}</span><div><h3>Your business stays yours</h3><p>Your conversations are kept in this browser session.</p></div></div></div>`;
    refreshIcons();
  }
  async function sendMessage(text, speakResponse = false) {
    if (!text.trim()) return;
    const lang = $("#voice-language")?.value || "en-IN";
    const historyForRequest = voiceHistory()
      .filter(message => message && ["user", "assistant"].includes(message.role) && typeof message.text === "string")
      .slice(-12)
      .map(message => ({ role: message.role, content: message.text }));
    const lastActionId = getLastActionId();
    const pendingBefore = state.pendingDraft;
    saveChat({ role: "user", text, time: "Just now" });
    refreshChatUI();
    const input = $("#chat-input"); if (input) input.value = "";
    const send = $(".chat-send"); if (send) { send.disabled = true; send.innerHTML = '<span class="spinner" style="width:14px;height:14px;border-width:2px;margin:0;border-color:#ffffff55;border-top-color:white"></span>'; }
    try {
      const result = await api("/api/assistant/interpret", {
        method: "POST",
        body: JSON.stringify({
          text,
          language: lang,
          history: historyForRequest,
          pending_draft: pendingBefore,
          last_action_id: lastActionId,
          idempotency_key: pendingBefore?.request_id || `turn-${Date.now()}`
        })
      });
      if (result.control === "delete_last_message") {
        popLastExchange();
        setPendingDraft(null);
        if (result.undone_action_id) clearActionId(result.undone_action_id);
        if (result.refresh) { state.overview = null; state.products = []; }
        refreshChatUI();
        toast(result.reply);
      } else {
        if (result.control === "discard_draft" || result.control === "undo_action") {
          setPendingDraft(null);
        }
        if (result.undone_action_id) {
          clearActionId(result.undone_action_id);
        }
        if (result.refresh) {
          state.overview = null;
          state.products = [];
        }
        if (result.action_executed) {
          setPendingDraft(null);
          saveChat({ role: "assistant", text: result.reply, time: "Just now", actionId: result.action_id });
          toast(result.reply);
        } else {
          const validDraft = result.draft && ["sale", "expense", "purchase", "inventory_add", "inventory_update", "customer_payment"].includes(result.draft.intent);
          if (validDraft) {
            setPendingDraft({ ...result.draft, request_id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` });
          }
          saveChat({ role: "assistant", text: result.reply, time: "Just now" });
        }
        refreshChatUI();
      }
      if (result.reply) {
        window.__sakhiLastReply = result.reply;
        if (speakResponse) speakReply(result.reply, lang);
      }
    } catch (err) { toast(err.message, true); }
    finally { if ($(".chat-send")) { $(".chat-send").disabled = false; $(".chat-send").innerHTML = icon("send"); refreshIcons(); } }
  }
  function openModal(title, subtitle, body) {
    $("#modal-card").innerHTML = `<div class="modal-head"><div><h2>${title}</h2><p>${subtitle}</p></div><button class="modal-close" data-action="close-modal" aria-label="Close">${icon("x")}</button></div>${body}`;
    $("#modal-backdrop").hidden = false; refreshIcons();
    setTimeout(() => $("#modal-card input, #modal-card select, #modal-card textarea")?.focus(), 40);
  }
  function closeModal() { $("#modal-backdrop").hidden = true; $("#modal-card").innerHTML = ""; }
  function openTransactionModal(initial = {}) {
    const kind = initial.type || "sale";
    const reqId = initial.request_id || `tx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    openModal(initial.type ? "Review transaction" : "Add Transaction", initial.type ? "Check the details before saving this transaction." : "Record a sale or business expense.", `
      <form class="form-grid" id="transaction-form">
        <input type="hidden" name="request_id" value="${esc(reqId)}">
        <div class="field"><label for="tx-type">Type</label><select class="input-control" id="tx-type" name="type"><option value="sale" ${kind === "sale" ? "selected" : ""}>Sale / income</option><option value="expense" ${kind === "expense" ? "selected" : ""}>Business expense</option></select></div>
        <div class="field"><label for="tx-amount">Amount (₹)</label><input class="input-control" id="tx-amount" name="amount" type="number" min="0.01" step="0.01" value="${esc(initial.amount ?? "")}" required></div>
        <div class="field"><label for="tx-category">Category</label><input class="input-control" id="tx-category" name="category" maxlength="80" value="${esc(initial.category || (kind === "sale" ? "Product sales" : "Miscellaneous"))}" required></div>
        <div class="field"><label for="tx-item">Product / item</label><input class="input-control" id="tx-item" name="item" list="product-options" maxlength="120" value="${esc(initial.item || "")}" placeholder="Product name" ${kind==="sale"?"required":""}><datalist id="product-options">${state.products.map(p => `<option value="${esc(p.name)}">`).join("")}</datalist></div>
        <div class="field"><label for="tx-quantity">Units sold</label><input class="input-control" id="tx-quantity" name="quantity" type="number" min="1" max="1000000" step="1" value="${esc(initial.quantity ?? "")}" ${kind==="sale"?"required":""}><span class="field-help">Required for sales so product demand and stock changes use the recorded quantity.</span></div>
        <div class="field"><label for="tx-customer">Customer (optional)</label><input class="input-control" id="tx-customer" name="customer" maxlength="120" value="${esc(initial.customer || "")}" placeholder="Customer name"></div>
        <div class="field"><label for="tx-date">Date</label><input class="input-control" id="tx-date" name="date" type="date" value="${esc(initial.date || new Date().toISOString().slice(0,10))}" required></div>
        <div class="field full"><label for="tx-note">Notes</label><input class="input-control" id="tx-note" name="note" maxlength="300" value="${esc(initial.note || "")}" placeholder="Add a short note"></div>
        <div class="field full">${initial.type ? `<div class="risk-note">SAKHI prepared this draft from your message. Please review it before saving.</div>` : ""}</div>
        <div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary" type="submit">${icon("check")} ${initial.type ? "Confirm and save" : "Save transaction"}</button></div>
      </form>`);
  }
  function openDraftModal(draft) {
    const type = draft.intent === "expense" ? "expense" : "sale";
    const product = state.products.find(p => p.name.toLowerCase() === String(draft.item || "").toLowerCase());
    const item = draft.item || "";
    const amount = draft.amount || (type === "sale" && product ? product.price : "");
    openTransactionModal({ type, amount, item, quantity: draft.quantity ?? "", category: draft.category || (type === "sale" ? "Product sales" : "Miscellaneous"), customer: draft.customer || "", request_id: draft.request_id });
  }
  async function renderTransactions() {
    const [rows, insights] = await Promise.all([api("/api/transactions"), api("/api/expense-insights")]);
    state.transactions = rows;
    const dataStatus = await api("/api/data-status");
    const sales = rows.filter(t => t.type === "sale").reduce((n,t) => n + t.amount, 0);
    const expenses = rows.filter(t => t.type === "expense").reduce((n,t) => n + t.amount, 0);
    const categories = [...new Set(rows.filter(t => t.type === "expense").map(t => t.category))];
    content.innerHTML = `${heading("Income & Expenses", "Track all your business transactions in one place.", `<button class="button button-light" data-page="talk">${icon("audio-lines")} Talk to SAKHI</button><button class="button button-primary" data-action="add-transaction">${icon("plus")} Add Transaction</button>`)}
      <div class="grid stats-grid">${stat("Sale / income",money(sales),"trending-up","teal","All recorded sales")}${stat("Business expense",money(expenses),"wallet","amber","All recorded expenses")}${stat("Estimated net",money(sales-expenses),"scale","purple","Income minus expenses")}${stat("Expense categories",categories.length,"list-filter","rose",categories.slice(0,2).map(esc).join(" · ") || "No expenses have been recorded yet.")}</div>
      ${dataStatus.available ? "" : `<section class="card section-gap">${empty("database", "No real business data available. Connect your account.")}<div style="text-align:center"><button class="button button-light" data-page="settings">Connect your account</button></div></section>`}
      <section class="card section-gap"><div class="card-title-row"><div><h2>Spending worth a closer look</h2><div class="tiny muted" style="margin-top:5px">These expenses are unusually high compared with your previous spending in the same category.</div></div>${icon("scan-search")}</div>${insights.unusual_expenses.length?insights.unusual_expenses.map(x=>`<div class="stock-row"><div><strong class="tiny">${esc(x.category)} · ${money(x.amount)}</strong><div class="tiny muted">${esc(x.note||"Expense")} · ${dateLabel(x.created_at)}</div></div><span class="pill pill-amber">above the past median ${money(x.baseline)}</span></div>`).join(""):empty("circle-check","No unusual expenses found in the selected period.")}</section>
      <section class="card"><div class="card-title-row"><div><h2>Transaction history</h2><div class="tiny muted" style="margin-top:5px">${rows.length} Recorded entries</div></div><select class="select-control" id="tx-filter"><option value="all">All activity</option><option value="sale">Income only</option><option value="expense">Expenses only</option></select></div><div id="transaction-table">${table(rows, true)}</div></section>
      <div class="risk-note section-gap">${icon("lightbulb")} Profit is calculated as recorded revenue minus recorded expenses.</div>`;
    refreshIcons();
    $("#tx-filter").addEventListener("change", e => {
      const filtered = e.target.value === "all" ? rows : rows.filter(t => t.type === e.target.value);
      $("#transaction-table").innerHTML = table(filtered, true);
      refreshIcons();
    });
  }
  async function renderInventory() {
    const [products, dataStatus] = await Promise.all([api("/api/products"), api("/api/data-status")]); state.products = products;
    const low = products.filter(p => p.low_stock > 0 && p.quantity <= p.low_stock).length;
    content.innerHTML = `${heading("Inventory", "Manage your products and stock levels.", `<button class="button button-primary" data-action="add-product">${icon("plus")} Add Product</button>`)}
      ${!dataStatus.available ? `<section class="card section-gap">${empty("database", "No real business data available. Connect your account.")}<div style="text-align:center"><button class="button button-light" data-page="settings">Connect your account</button></div></section>` : ""}
      <div class="grid stats-grid">${stat("Total Products",products.length,"package","purple","Current recorded products")}${stat("Stock on hand",products.reduce((a,p)=>a+p.quantity,0),"boxes","teal","Total units")}${stat("Running low",low,"alert-circle","amber","Products with a low-stock threshold")}${stat("Known stock value",money(products.reduce((a,p)=>a+(p.cost_known?p.cost*p.quantity:0),0)),"warehouse","rose","Excludes products with no recorded cost")}</div>
      <section class="card"><div class="card-title-row"><div><h2>Your products</h2><div class="tiny muted" style="margin-top:5px">Stock updates</div></div><span class="pill pill-purple">${products.length} products</span></div><div class="inventory-list">${products.length ? products.map(p => `<article class="inventory-item"><div><h3>${esc(p.name)} ${p.low_stock>0&&p.quantity<=p.low_stock?`<span class="pill pill-amber">Restock soon</span>`:""}</h3><p>${p.cost_known?`Cost ${money(p.cost)}`:"Cost not provided"} · Updated ${dateLabel(p.updated_at)}</p></div><div class="inventory-price">${money(p.price)}<small>${p.quantity} In Stock · ${p.low_stock>0?`Alert at ${p.low_stock}`:"No reorder point set"}</small></div><div class="item-actions"><button class="small-icon" data-action="edit-product" data-id="${p.id}" aria-label="Edit ${esc(p.name)}">${icon("pencil")}</button><button class="small-icon" data-action="delete-product" data-id="${p.id}" aria-label="Delete ${esc(p.name)}">${icon("trash-2")}</button></div></article>`).join("") : empty("package-open","No products yet. Add a product to start tracking your inventory.")}</div></section>
      <div class="grid two-col section-gap"><div class="feature-card"><span class="feature-icon">${icon("refresh-cw")}</span><div><h3>Stock updates with every recorded sale</h3><p>Confirm a sale to update product quantities automatically.</p></div></div><div class="feature-card"><span class="feature-icon">${icon("clock-3")}</span><div><h3>Slow-moving products</h3><p>Products with fewer recorded sales may need a closer look.</p></div></div></div>
      <section class="card section-gap"><div class="card-title-row"><h2>Slow-moving products</h2><span class="tiny muted">No recorded sales in the last 30 days</span></div>${await slowMoving(products)}</section>`;
    refreshIcons();
  }
  async function slowMoving(products) {
    const rows = await api("/api/transactions");
    const recent = new Set(rows.filter(t => t.type === "sale" && new Date(t.created_at) >= new Date(Date.now()-30*86400000)).map(t => (t.item||"").toLowerCase()));
    const slow = products.filter(p => !recent.has(p.name.toLowerCase()));
    return slow.length ? `<div class="inventory-list">${slow.map(p=>`<div class="stock-row"><div class="product-mini"><span class="product-glyph">${icon("hourglass")}</span><span><strong>${esc(p.name)}</strong><small>${p.quantity} units on hand</small></span></div><span class="pill pill-purple">Review stock</span></div>`).join("")}</div>` : empty("package-check","All products have recorded sales.");
  }
  function openProductModal(product = {}) {
    openModal(product.id ? "Edit product" : "Add Product", "Keep product costs and stock quantities up to date.", `
      <form id="product-form" class="form-grid">
        <input type="hidden" name="id" value="${product.id || ""}">
        <div class="field full"><label>Product name</label><input class="input-control" name="name" maxlength="120" required value="${esc(product.name || "")}" placeholder="Product name"></div>
        <div class="field"><label>Purchase cost</label><input class="input-control" name="cost" type="number" min="0" step=".01" required value="${product.cost_known === 0 ? "" : product.cost ?? ""}"></div>
        <div class="field"><label>Selling price</label><input class="input-control" name="price" type="number" min=".01" step=".01" required value="${product.price ?? ""}"></div>
        <div class="field"><label>Quantity in stock</label><input class="input-control" name="quantity" type="number" min="0" step="1" required value="${product.quantity ?? 0}"></div>
        <div class="field"><label>Low-stock alert</label><input class="input-control" name="low_stock" type="number" min="0" step="1" required value="${product.low_stock ?? 0}"></div>
        <div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">${icon("check")} Save product</button></div>
      </form>`);
  }
  async function renderAnalytics() {
    const data = await api(`/api/analytics?period=${state.period}`);
    state.analytics = data;
    if (!data.has_real_data) {
      content.innerHTML = `${heading("Business Analytics", "See how your business is performing based on your recorded transactions.", `<button class="button button-primary" data-page="settings">${icon("plug")} Connect your account</button>`)}
        <section class="card">${empty("database", "No real business data available. Connect your account.")}</section>`;
      refreshIcons();
      return;
    }
    const d = data.days;
    const totalRev = d.reduce((a,x)=>a+x.revenue,0), totalExp = d.reduce((a,x)=>a+x.expenses,0);
    content.innerHTML = `${heading("The story behind your numbers", "A few simple insights into your business", `<select class="select-control" id="analytics-period"><option value="daily" ${state.period==="daily"?"selected":""}>Last 7 days</option><option value="weekly" ${state.period==="weekly"?"selected":""}>Last 4 weeks</option><option value="monthly" ${state.period==="monthly"?"selected":""}>Last 6 months</option></select>`)}
      <div class="grid stats-grid">${stat("Revenue",money(totalRev),"trending-up","purple","In the selected period")}${stat("Expenses",money(totalExp),"wallet","amber","In the selected period")}${stat("Profit",money(totalRev-totalExp),"sparkles","teal","Revenue minus expenses")}${stat("Days with sales",d.filter(x=>x.revenue>0).length,"calendar-check","rose",`${d.filter(x=>x.revenue>0).length} Days with sales`)}</div>
      <section class="card chart-card"><div class="card-title-row"><div><h2>Revenue and expenses</h2><div class="tiny muted" style="margin-top:5px">Calculated from recorded transactions</div></div><div class="chart-legend"><span class="legend-item"><i class="legend-dot"></i>Revenue</span><span class="legend-item"><i class="legend-dot teal"></i>Expenses</span></div></div><div class="chart-wrap"><canvas id="analytics-chart"></canvas></div></section>
      <section class="card section-gap"><div class="card-title-row"><h2>Product demand</h2>${icon("award")}</div>${data.best_sellers.length ? data.best_sellers.map((p,i)=>`<div class="stock-row"><div class="product-mini"><span class="product-glyph">${icon(i===0?"trophy":"package")}</span><span><strong>${esc(p.item)}</strong><small>${p.units} Units Sold · ${p.orders} recorded sales</small></span></div><strong>${money(p.revenue)}</strong></div>`).join("") : empty("chart-no-axes-column-increasing","No product sales have been recorded yet.")}</section>`;
    refreshIcons(); $("#analytics-period").addEventListener("change", e => { state.period=e.target.value; renderAnalytics().catch(showError); });
    drawAnalytics(data);
  }
  function drawAnalytics(data) {
    if (!window.Chart || !$("#analytics-chart")) return;
    new Chart($("#analytics-chart"), { type:"bar", data:{labels:data.days.map(d=>dateLabel(d.date)),datasets:[
      {label:translateText("Revenue"),data:data.days.map(d=>d.revenue),backgroundColor:"#8062d5",borderRadius:5,maxBarThickness:16},
      {label:translateText("Expenses"),data:data.days.map(d=>d.expenses),backgroundColor:"#67b9aa",borderRadius:5,maxBarThickness:16}
    ]},options:{maintainAspectRatio:false,responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`${c.dataset.label}: ${money(c.raw)}`}}},scales:{x:{grid:{display:false},ticks:{maxTicksLimit:10,color:"#aaa5b3",font:{size:9}},border:{display:false}},y:{beginAtZero:true,grid:{color:"#f2f0f6"},border:{display:false},ticks:{color:"#aaa5b3",font:{size:9}}}}}});
  }
  async function renderPricing() {
    const products = await api("/api/products"); state.products = products;
    content.innerHTML = `${heading("Smart Pricing", "Get intelligent pricing suggestions based on your data.", `<span class="pill pill-purple">${icon("calculator")} Your pricing choice</span>`)}
      <div class="grid two-col"><section class="card"><div class="card-title-row"><h2>Build your product cost</h2>${icon("badge-indian-rupee")}</div><form id="pricing-form" class="form-grid">
        <div class="field full"><label>Start with a product</label><select class="input-control" id="pricing-product"><option value="">Choose a product</option>${products.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></div>
        <div class="field"><label>Raw materials</label><input class="input-control price-input" id="price-raw" type="number" min="0" step=".01" placeholder="Enter actual cost"></div>
        <div class="field"><label>Your labour</label><input class="input-control price-input" id="price-labour" type="number" min="0" step=".01" placeholder="Enter actual cost"></div>
        <div class="field"><label>Packaging</label><input class="input-control price-input" id="price-pack" type="number" min="0" step=".01" placeholder="Enter actual cost"></div>
        <div class="field"><label>Transport and other costs</label><input class="input-control price-input" id="price-transport" type="number" min="0" step=".01" placeholder="Enter actual cost"></div>
        <div class="field full"><label>Desired profit margin <strong id="margin-label"></strong></label><input id="price-margin" class="price-input input-control" type="number" min="1" max="99" step="1" placeholder="Enter your target margin"></div>
      </form><div class="price-result" id="price-result"></div></section>
      <section class="card"><div class="card-title-row"><h2>Try a what-if price</h2>${icon("sliders-horizontal")}</div><p class="subheading">See how a different selling price affects your estimated profit.</p><div class="field" style="margin:18px 0"><label>Try a selling price</label><input class="input-control" id="whatif-price" type="number" min="0" step=".01" placeholder="Enter a price"></div><div class="price-breakdown" id="whatif-result"></div><div class="risk-note">Estimates are based on the costs and prices you enter.</div><button class="button button-light" data-page="inventory">${icon("package")} Update a product price</button></section></div>
      <section class="card section-gap"><div class="card-title-row"><h2>Your saved product prices</h2><span class="tiny muted">Based on saved product costs</span></div>${products.length?`<div class="inventory-list">${products.map(p=>`<div class="stock-row"><div class="product-mini"><span class="product-glyph">${icon("tag")}</span><span><strong>${esc(p.name)}</strong><small>${p.cost_known?`Cost ${money(p.cost)} · ${Math.round((p.price-p.cost)/p.price*100)}% gross margin`:"Cost not provided"}</small></span></div><strong>${money(p.price)}</strong></div>`).join("")}</div>`:empty("tag","No saved product prices yet.")}</section>`;
    refreshIcons(); updatePrice();
    $$(".price-input").forEach(el=>el.addEventListener("input",updatePrice));
    $("#pricing-product").addEventListener("change",e=>{const p=products.find(x=>x.id===Number(e.target.value)); if(p){if(p.cost_known)$("#price-raw").value=p.cost; $("#whatif-price").value=p.price; updatePrice();}});
    $("#whatif-price").addEventListener("input",updateWhatIf);
  }
  function updatePrice() {
    const rawValues=["price-raw","price-labour","price-pack","price-transport"].map(id=>$("#"+id)?.value);
    const rawMargin=$("#price-margin")?.value;
    if(rawValues.some(value=>value==="")||rawMargin===""){ $("#price-result").innerHTML=empty("calculator","Enter your costs and desired margin to see a suggested price."); updateWhatIf(); return; }
    const vals=rawValues.map(Number), margin=Number(rawMargin), cost=vals.reduce((a,b)=>a+b,0), price=cost/(1-margin/100), profit=price-cost;
    $("#margin-label").textContent=`${margin}%`;
    $("#price-result").innerHTML=`<div class="result-label">Suggested minimum price</div><strong>${money(price)}</strong><small>Total cost ${money(cost)} · Estimated profit ${money(profit)} per item</small>`;
    updateWhatIf();
  }
  function updateWhatIf() {
    const price=Number($("#whatif-price")?.value||0), rawCosts=["price-raw","price-labour","price-pack","price-transport"].map(id=>$("#"+id)?.value);
    if (!$("#whatif-result")) return;
    if(rawCosts.some(value=>value==="")){$("#whatif-result").innerHTML=empty("calculator","Enter your costs before comparing prices.");return;}
    const cost=rawCosts.reduce((sum,value)=>sum+Number(value),0);
    if(!price){$("#whatif-result").innerHTML=empty("calculator","Enter a selling price to explore the result."); return;}
    const profit=price-cost, margin=price?profit/price*100:0;
    $("#whatif-result").innerHTML=`<div class="price-line"><span>Selling price</span><b>${money(price)}</b></div><div class="price-line"><span>Estimated cost</span><b>${money(cost)}</b></div><div class="price-line"><span>Profit per item</span><b class="${profit>=0?"amount-positive":"amount-negative"}">${money(profit)}</b></div><div class="price-line"><span>Estimated profit margin</span><b class="${margin>=0?"amount-positive":"amount-negative"}">${margin.toFixed(1)}%</b></div>`;
  }
  async function renderCustomers() {
    const [customers, rows, payments] = await Promise.all([api("/api/customers"), api("/api/transactions"), api("/api/customer-payments")]);
    state.customers = customers;
    const repeat=customers.filter(c=>c.visits>1).length;
    const knownBalances=customers.filter(c=>c.outstanding_known);
    const outstanding=knownBalances.reduce((sum,c)=>sum+Number(c.outstanding||0),0);
    const totalReceived=payments.reduce((sum,p)=>sum+Number(p.amount||0),0);
    content.innerHTML=`${heading("Customers", "Manage your customer relationships and history.", `<button class="button button-primary" data-action="add-customer">${icon("user-round-plus")} Add Customer</button>`)}
      <div class="grid stats-grid">${stat("People you serve",customers.length,"users-round","purple","Customer profiles saved")}${stat("Repeat customers",repeat,"heart","teal","Customers with more than one purchase")}${stat("Customer sales",money(customers.reduce((a,c)=>a+c.purchases,0)),"shopping-bag","amber", totalReceived>0?`${money(totalReceived)} payments received`:"Purchases linked to customer records")}${stat("Outstanding payments",money(outstanding),"hand-coins","rose",`${knownBalances.length} recorded balances`)}</div>
      <div class="grid two-col">${customers.length?customers.map(c=>{const buys=rows.filter(t=>t.type==="sale"&&t.customer.toLowerCase()===c.name.toLowerCase());return `<section class="card"><div class="customer-card"><span class="avatar">${esc(c.name[0]||"S")}</span><div><h3>${esc(c.name)}</h3><p>${esc(c.phone||"No phone number")} · ${buys.length>1?`<span class="pill pill-green">Repeat customer</span>`:"Getting to know you"}</p></div><div class="customer-stat"><strong>${money(c.purchases)}</strong><small>${buys.length} purchase${buys.length===1?"":"s"}</small></div></div>${c.notes?`<p class="tiny muted" style="margin:14px 0 4px">${esc(c.notes)}</p>`:""}<div class="stock-row"><span class="tiny muted">Outstanding</span><strong class="${c.outstanding>0?"amount-negative":""}">${c.outstanding_known?money(c.outstanding):"Not provided"}</strong><button class="button button-light" data-action="edit-customer-balance" data-id="${c.id}">Update Balance</button></div>${c.payments_received>0?`<div class="stock-row"><span class="tiny muted">Payments received</span><strong class="amount-positive">${money(c.payments_received)}</strong></div>`:""}<div class="section-gap">${buys.length?buys.slice(0,3).map(t=>`<div class="stock-row"><span class="tiny">${esc(t.item||t.category)}</span><span class="tiny muted">${dateLabel(t.created_at)} · ${money(t.amount)}</span></div>`).join(""):empty("shopping-bag","No purchases are linked to this customer yet.")}</div><div class="stock-row" style="justify-content:flex-end;padding-top:12px"><button class="button button-danger" data-action="delete-customer" data-id="${c.id}">${icon("trash-2")} Delete</button></div></section>`}).join(""):empty("users-round","No customers yet. Add a customer to keep track of their purchases.")}</div>
      <div class="feature-card section-gap"><span class="feature-icon">${icon("sparkles")}</span><div><h3>Thoughtful customer relationships</h3><p>${repeat?`${repeat} customers have returned`:"When a customer returns, SAKHI will help you see their purchase history."}</p></div></div>`;
    refreshIcons();
  }
  function openCustomerModal() {
    openModal("Add Customer", "Add a customer profile to keep track of their purchases and balance.", `<form id="customer-form" class="form-grid"><div class="field full"><label>Customer name</label><input class="input-control" name="name" maxlength="120" required></div><div class="field full"><label>Phone (optional)</label><input class="input-control" name="phone" maxlength="32" placeholder="Phone number"></div><div class="field full"><label>Outstanding balance</label><input class="input-control" name="outstanding" type="number" min="0" step=".01"></div><div class="field full"><label>Notes (optional)</label><textarea name="notes" maxlength="300" placeholder="Preferences or other details"></textarea></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Save customer</button></div></form>`);
  }
  function openCustomerBalanceModal(customer) {
    openModal("Update outstanding balance", `Update the outstanding balance for ${esc(customer.name)}.`, `<form id="balance-form" class="form-grid"><div class="field full"><label>Outstanding balance</label><input class="input-control" name="outstanding" type="number" min="0" step=".01" required value="${customer.outstanding_known?Number(customer.outstanding):""}"></div><div class="field full"><span class="field-help">Enter the amount the customer currently owes your business.</span></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Save balance</button></div></form>`);
    $("#balance-form").dataset.customerId=customer.id;
  }
  async function renderStore() {
    const [listings, services, orders, bookings] = await Promise.all([api("/api/listings"), api("/api/services"), api("/api/orders"), api("/api/bookings")]);
    content.innerHTML = `${heading("My Digital Store", "Share your products and services with customers.", `<button class="button button-light" data-action="copy-store">${icon("copy")} Copy store link</button><button class="button button-light" data-action="add-service">${icon("plus")} Add Service</button><button class="button button-primary" data-action="add-listing">${icon("plus")} Add Listing</button>`)}
      <div class="grid two-col">
        <section class="card"><div class="card-title-row"><h2>Store listings</h2><span class="pill pill-purple">${listings.length} items</span></div><div class="inventory-list">${listings.length?listings.map(l=>`<article class="inventory-item"><div><h3>${esc(l.name)}</h3><p>${esc(l.description||"Listed in your store")}</p></div><div class="inventory-price">${money(l.price)}<small>${l.available?"Available":"Paused"}</small></div><div class="item-actions"><button class="small-icon" data-action="edit-listing" data-id="${l.id}" aria-label="Edit">${icon("pencil")}</button><button class="small-icon" data-action="delete-listing" data-id="${l.id}" aria-label="Delete">${icon("trash-2")}</button></div></article>`).join(""):empty("store","No listings yet. Add a product listing to showcase in your store.")}</div></section>
        <section class="card"><div class="card-title-row"><h2>Store QR &amp; Services</h2><a class="button button-light" href="/store" target="_blank" rel="noopener">Open store ${icon("external-link")}</a></div><div style="text-align:center;margin-bottom:14px"><img src="/api/catalogue/qr" alt="Store QR code" style="width:130px;height:130px;border-radius:12px;border:1px solid #efedf4"></div><div class="inventory-list">${services.length?services.map(s=>`<article class="inventory-item"><div><h3>${esc(s.name)}</h3><p>${esc(s.available_slots||s.description||"Service")}</p></div><div class="inventory-price">${money(s.price)}<small>${s.duration} min</small></div><div class="item-actions"><button class="small-icon" data-action="edit-service" data-id="${s.id}" aria-label="Edit">${icon("pencil")}</button><button class="small-icon" data-action="delete-service" data-id="${s.id}" aria-label="Delete">${icon("trash-2")}</button></div></article>`).join(""):empty("sparkles","No services added yet.")}</div></section>
      </div>
      <div class="grid two-col section-gap">
        <section class="card"><div class="card-title-row"><h2>Customer orders</h2><span class="pill pill-teal">${orders.length}</span></div>${orders.length?orders.map(o=>`<div class="stock-row"><span><strong>${esc(o.customer_name)}</strong><small class="tiny muted"> · ${money(o.total_amount)} · ${esc(o.status)}</small></span><button class="button button-light" data-action="update-order-status" data-id="${o.id}">Update</button></div>`).join(""):empty("shopping-bag","No store orders yet.")}</section>
        <section class="card"><div class="card-title-row"><h2>Service bookings</h2><span class="pill pill-amber">${bookings.length}</span></div>${bookings.length?bookings.map(b=>`<div class="stock-row"><span><strong>${esc(b.customer_name)}</strong><small class="tiny muted"> · ${esc(b.service_name||"Service")} · ${esc(b.status)}</small></span><button class="button button-light" data-action="update-booking-status" data-id="${b.id}">Update</button></div>`).join(""):empty("calendar","No bookings yet.")}</section>
      </div>`;
    refreshIcons();
  }
  function openListingModal(listing = {}) {
    openModal(listing.edit ? "Edit listing" : "Add Listing", "Publish an item to your digital store.", `<form id="listing-form" class="form-grid" ${listing.edit?`data-id="${listing.id}"`:""}><div class="field full"><label>Title</label><input class="input-control" name="name" maxlength="120" required value="${esc(listing.name||"")}"></div><div class="field"><label>Price (₹)</label><input class="input-control" name="price" type="number" min="0.01" step=".01" required value="${esc(listing.price??"")}"></div><div class="field"><label>Availability</label><select class="input-control" name="available"><option value="true" ${listing.available!==0?"selected":""}>Available</option><option value="false" ${listing.available===0?"selected":""}>Paused</option></select></div><div class="field full"><label>Description</label><textarea name="description" maxlength="500">${esc(listing.description||"")}</textarea></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Save listing</button></div></form>`);
  }
  function openServiceModal(svc = {}) {
    openModal(svc.edit ? "Edit service" : "Add Service", "Offer a service in your digital store.", `<form id="service-form" class="form-grid" ${svc.edit?`data-id="${svc.id}"`:""}><div class="field full"><label>Service name</label><input class="input-control" name="name" maxlength="120" required value="${esc(svc.name||"")}"></div><div class="field"><label>Price (₹)</label><input class="input-control" name="price" type="number" min="0.01" step=".01" required value="${esc(svc.price??"")}"></div><div class="field"><label>Duration (minutes)</label><input class="input-control" name="duration" type="number" min="5" step="5" required value="${esc(svc.duration??30)}"></div><div class="field full"><label>Available slots / notes</label><input class="input-control" name="available_slots" maxlength="300" value="${esc(svc.available_slots||"")}"></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Save service</button></div></form>`);
  }
  function openOrderStatusModal(orderId) {
    openModal("Update order status", "Choose the current status.", `<form id="order-status-form" class="form-grid" data-order-id="${orderId}"><div class="field full"><label>Status</label><select class="input-control" name="status"><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Save</button></div></form>`);
  }
  function openBookingStatusModal(bookingId) {
    openModal("Update booking status", "Choose the current status.", `<form id="booking-status-form" class="form-grid" data-booking-id="${bookingId}"><div class="field full"><label>Status</label><select class="input-control" name="status"><option value="pending">Pending</option><option value="confirmed">Confirmed</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Save</button></div></form>`);
  }
  async function renderSchemes() {
    const overview=await api("/api/overview"), transactions=await api("/api/transactions"), products=await api("/api/products");
    const recorded=transactions.length, hasSales=transactions.some(t=>t.type==="sale"), hasExpenses=transactions.some(t=>t.type==="expense");
    content.innerHTML=`${heading("Schemes & Finance", "Explore government schemes and financial assistance.", `<span class="pill pill-amber">${icon("info")} Always verify details on the official website.</span>`)}
      <div class="grid three-col">
        <article class="card scheme-card"><span class="feature-icon">${icon("landmark")}</span><h3>Pradhan Mantri MUDRA Yojana</h3><p>MUDRA offers loans to micro and small businesses through participating lenders. Check the official site for current details.</p><a class="button button-light" href="https://www.mudra.org.in/" target="_blank" rel="noopener">Official website ${icon("external-link")}</a></article>
        <article class="card scheme-card"><span class="feature-icon">${icon("store")}</span><h3>Stand-Up India</h3><p>Stand-Up India facilitates bank loans for eligible women and SC/ST entrepreneurs. Confirm current criteria with the official portal.</p><a class="button button-light" href="https://www.standupmitra.in/" target="_blank" rel="noopener">Official portal ${icon("external-link")}</a></article>
        <article class="card scheme-card"><span class="feature-icon">${icon("building-2")}</span><h3>Prime Minister's Employment Generation Programme</h3><p>The Prime Minister's Employment Generation Programme supports eligible new micro-enterprises. Check current guidelines before applying.</p><a class="button button-light" href="https://www.kviconline.gov.in/pmegpeportal/" target="_blank" rel="noopener">Official portal ${icon("external-link")}</a></article>
        <article class="card scheme-card"><span class="feature-icon">${icon("badge-check")}</span><h3>Udyam Registration</h3><p>Udyam registration is the government process for registering eligible micro, small, and medium enterprises. Use the official portal.</p><a class="button button-light" href="https://udyamregistration.gov.in/" target="_blank" rel="noopener">Official portal ${icon("external-link")}</a></article>
        <article class="card scheme-card"><span class="feature-icon">${icon("graduation-cap")}</span><h3>Women Entrepreneurship Platform</h3><p>The Women Entrepreneurship Platform shares resources and support for women entrepreneurs. Visit the official website to learn more.</p><a class="button button-light" href="https://wep.gov.in/" target="_blank" rel="noopener">Official website ${icon("external-link")}</a></article>
      </div>
      <section class="card section-gap"><div class="card-title-row"><div><h2>Credit readiness</h2><div class="tiny muted" style="margin-top:5px">Organized business records can help you prepare when exploring finance options.</div></div><span class="pill pill-purple">${icon("shield-check")} Your records stay private</span></div>
      <div class="grid three-col"><div class="feature-card"><span class="feature-icon">${icon(hasSales?"check":"circle")}</span><div><h3>Sales history</h3><p>${hasSales?"You have recorded sales in your business records.":"No sales have been recorded yet."}</p></div></div><div class="feature-card"><span class="feature-icon">${icon(hasExpenses?"check":"circle")}</span><div><h3>Expense records</h3><p>${hasExpenses?"You have recorded business expenses.":"No expenses have been recorded yet."}</p></div></div><div class="feature-card"><span class="feature-icon">${icon(recorded>=10?"check":"list-checks")}</span><div><h3>Consistent bookkeeping</h3><p>${recorded} transactions recorded · ${products.length} products in inventory. Keep receipts and check the latest eligibility requirements.</p></div></div></div>
      <p class="tiny muted" style="margin:14px 0 0">SAKHI does not determine eligibility or guarantee loan approval. Contact the official agency or lender for guidance.</p></section>`;
    refreshIcons();
  }
  async function renderCommunity() {
    const posts=await api("/api/community");
    content.innerHTML=`${heading("Community", "Connect with other business owners and share experiences.", `<button class="button button-primary" data-action="add-post">${icon("square-pen")} New Post</button>`)}
      <div class="grid two-col"><section>${posts.map(p=>`<article class="card post-card section-gap" style="margin-top:0;margin-bottom:13px"><div class="post-head"><span class="avatar">${esc(p.avatar)}</span><span><strong>${esc(p.author)}</strong><small>${fullDate(p.created_at)}</small></span></div><p class="post-body">${esc(p.body)}</p><div class="post-actions"><button data-action="like-post" data-id="${p.id}">${icon("heart")} ${p.likes} ${`${p.likes} kind hearts`}</button><button data-action="focus-comment" data-id="${p.id}">${icon("message-circle")} Comment</button></div><form class="comment-form" data-id="${p.id}" style="display:none;gap:6px;margin-top:10px"><input class="input-control" name="comment" maxlength="400" placeholder="Share your thoughts..." required style="flex:1"><button class="button button-light">Post</button></form><div class="comments" id="comments-${p.id}">${(p.comments||[]).map(c=>`<div class="stock-row"><span class="tiny"><b>${esc(c.author)}</b> · ${esc(c.body)}</span><span class="tiny muted">${dateLabel(c.created_at)}</span></div>`).join("")}</div></article>`).join("")}</section>
      <aside><div class="card"><div class="card-title-row"><h2>A little care goes a long way</h2>${icon("heart-handshake")}</div><p class="subheading">Share an experience</p><div class="risk-note">Never share private or financial information.</div><button class="button button-light" data-action="add-post">${icon("square-pen")} Share an experience</button></div><div class="feature-card section-gap"><span class="feature-icon">${icon("sparkles")}</span><div><h3>Something I learned</h3><p>A practical tip</p></div></div></aside></div>`;
    refreshIcons();
  }
  function openPostModal() {
    openModal("Share with the community", "Share a helpful tip, a lesson, or a moment from your business journey.", `<form id="post-form" class="form-grid"><div class="field full"><label>Your name</label><input name="author" maxlength="100" required value="${esc($("#sidebar-owner")?.textContent||"SAKHI entrepreneur")}"></div><div class="field full"><label>Your post</label><textarea name="body" maxlength="1000" required placeholder="What would you like to share?"></textarea></div><div class="field full form-actions"><button type="button" class="button button-light" data-action="close-modal">Cancel</button><button class="button button-primary">Share post</button></div></form>`);
  }
  async function renderLearn() {
    const progress=JSON.parse(localStorage.getItem("sakhi-lessons")||"{}");
    const lessons=[
      ["Keep a simple sales record","Record each sale with its amount, item, and quantity.","book-open-check"],
      ["Know where your money goes","Record business expenses to understand your costs.","wallet"],
      ["Price with your costs in mind","Include materials, labour, packaging, and other costs.","badge-indian-rupee"],
      ["Build customer relationships","Good service can encourage customers to return.","heart"],
    ];
    const done=Object.values(progress).filter(Boolean).length;
    const goal=localStorage.getItem("sakhi-daily-goal")||"Record today's business activity";
    content.innerHTML=`${heading("Learn & Grow", "Expand your business knowledge with courses and resources.", `<span class="pill pill-teal">${icon("sprout")} ${done} ${`${lessons.length} lessons complete`}</span>`)}
      <div class="grid two-col"><section class="card"><div class="card-title-row"><div><h2>Your learning path</h2><div class="tiny muted" style="margin-top:5px">A few practical steps for your business</div></div>${icon("graduation-cap")}</div><div class="lesson-progress"><span style="width:${done/lessons.length*100}%"></span></div>${lessons.map((l,i)=>`<div class="lesson-item"><span class="lesson-number">${progress[i]?"✓":String(i+1).padStart(2,"0")}</span><span><strong>${l[0]}</strong><small>${l[1]}</small></span><button class="button ${progress[i]?"button-teal":"button-light"}" data-action="lesson" data-id="${i}">${progress[i]?"Review":"Start"} ${icon(progress[i]?"check":"arrow-right")}</button></div>`).join("")}</section>
      <section class="card"><div class="card-title-row"><h2>Your goal for today</h2>${icon("target")}</div><p class="subheading">Small steps can help your business grow.</p><form id="goal-form" style="margin-top:16px"><div class="field"><label>My daily goal</label><input class="input-control" style="width:100%" name="goal" maxlength="120" value="${esc(goal)}"></div><button class="button button-primary section-gap">Save goal ${icon("check")}</button></form><div class="feature-card section-gap"><span class="feature-icon">${icon("lightbulb")}</span><div><h3>Try asking SAKHI</h3><p>Try asking about sales, expenses, inventory, or customers.</p></div></div><button class="button button-light section-gap" data-page="talk">${icon("audio-lines")} Ask SAKHI</button></section></div>`;
    refreshIcons();
  }
  function lessonContent(id) {
    const content=[
      ["Keep a simple sales record","Write down every sale, including the item, amount, and number of units. Regular records help you understand what sells and when."],
      ["Know where your money goes","Track business expenses as they happen. Grouping costs by category makes it easier to understand spending and plan ahead."],
      ["Price with your costs in mind","Before setting a price, add up the cost of materials, your labour, packaging, and transport. Then choose a margin that works for your business."],
      ["Build customer relationships","Remember what customers like, provide thoughtful service, and keep a record of purchases. Strong relationships can help customers feel welcome."]
    ];
    return content[Number(id)] || content[0];
  }
  async function renderReports() {
    const rows=await api("/api/transactions");
    state.transactions=rows;
    const period=state.reportPeriod, cut=new Date();
    cut.setDate(cut.getDate()-(period==="daily"?0:period==="weekly"?6:29));
    const selected=rows.filter(t=>period==="daily"?new Date(t.created_at).toDateString()===new Date().toDateString():new Date(t.created_at)>=new Date(cut.toDateString()));
    const rev=selected.filter(t=>t.type==="sale").reduce((a,t)=>a+t.amount,0), exp=selected.filter(t=>t.type==="expense").reduce((a,t)=>a+t.amount,0);
    content.innerHTML=`${heading("Reports", "Generate and download business reports.", `<button class="button button-light" data-action="download-pdf">${icon("file-down")} Download PDF</button><button class="button button-primary" data-action="download-csv">${icon("download")} Download CSV</button>`)}
      <div class="card"><div class="card-title-row"><div><h2>Business summary</h2><div class="tiny muted" style="margin-top:5px">Calculated from recorded transactions</div></div><div class="filter-tabs"><button data-report-period="daily" class="${period==="daily"?"active":""}">Today</button><button data-report-period="weekly" class="${period==="weekly"?"active":""}">7 days</button><button data-report-period="monthly" class="${period==="monthly"?"active":""}">30 days</button></div></div><div class="grid three-col">${stat("Sales",money(rev),"trending-up","teal",`${selected.filter(t=>t.type==="sale").length} entries`)}${stat("Expenses",money(exp),"wallet","amber",`${selected.filter(t=>t.type==="expense").length} entries`)}${stat("Estimated profit",money(rev-exp),"sparkles","purple","Sales minus expenses")}</div></div>
      <section class="card section-gap"><div class="card-title-row"><h2>Income and expenses for the selected period</h2><span class="tiny muted">Recorded business activity</span></div><div class="chart-wrap"><canvas id="report-chart"></canvas></div></section>
      <section class="card section-gap"><div class="card-title-row"><div><h2>Included transactions</h2><span class="tiny muted">${selected.length} records · ${period==="daily"?"Today":period==="weekly"?"Last 7 days":"Last 30 days"}</span></div><span class="pill pill-purple">INR · ₹</span></div>${table(selected)}</section>
      <div class="risk-note section-gap">Download a PDF or CSV report of your recorded business activity.</div>`;
    refreshIcons();
    $$("[data-report-period]").forEach(b=>b.addEventListener("click",()=>{state.reportPeriod=b.dataset.reportPeriod;renderReports().catch(showError)}));
    drawReportChart(selected);
  }
  function drawReportChart(rows) {
    if (!window.Chart || !$("#report-chart")) return;
    const grouped={};
    rows.forEach(t=>{const key=t.created_at.slice(0,10);grouped[key]||={revenue:0,expenses:0};grouped[key][t.type==="sale"?"revenue":"expenses"]+=t.amount;});
    const keys=Object.keys(grouped).sort();
    new Chart($("#report-chart"),{type:"bar",data:{labels:keys.map(dateLabel),datasets:[
      {label:translateText("Sales"),data:keys.map(k=>grouped[k].revenue),backgroundColor:"#8062d5",borderRadius:5,maxBarThickness:22},
      {label:translateText("Expenses"),data:keys.map(k=>grouped[k].expenses),backgroundColor:"#67b9aa",borderRadius:5,maxBarThickness:22}
    ]},options:{maintainAspectRatio:false,responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>`${c.dataset.label}: ${money(c.raw)}`}}},scales:{x:{grid:{display:false},ticks:{color:"#aaa5b3",font:{size:9}},border:{display:false}},y:{beginAtZero:true,grid:{color:"#f2f0f6"},border:{display:false},ticks:{color:"#aaa5b3",font:{size:9}}}}}});
  }
  async function renderSettings() {
    const [s, integrations]=await Promise.all([api("/api/settings"),api("/api/integrations")]);
    const providerCard=(provider,label)=>{
      const connection=integrations.providers[provider];
      return `<section class="card"><div class="card-title-row"><div><h3>${label}</h3><p class="subheading">${connection.connected?"Connected":"Not connected"}</p></div>${icon("plug")}</div>
        <div class="form-actions">${connection.oauth_ready?`<a class="button button-primary" href="/oauth/${provider}/start">${connection.connected?"Reconnect":"Connect"}</a>${connection.connected?`<button class="button button-light" data-action="sync-integration" data-provider="${provider}">${icon("refresh-cw")} Sync now</button>`:""}`:`<button class="button button-light" disabled>Connect</button><span class="pill">Server setup required</span>`}</div></section>`;
    };
    content.innerHTML=`${heading("Settings", "Make SAKHI feel a little more like home.", `<button class="button button-light" data-action="reload">${icon("rotate-ccw")} Refresh</button>`)}
      <div class="grid two-col"><section class="card"><div class="card-title-row"><h2>Business & Profile</h2>${icon("store")}</div><form id="settings-form" class="form-grid">
        <div class="field full"><label>Business name</label><input name="business_name" class="input-control" maxlength="120" required value="${esc(s.business_name||"")}"></div>
        <div class="field"><label>Your name</label><input name="owner_name" class="input-control" maxlength="100" required value="${esc(s.owner_name||"")}"></div>
        <div class="field"><label>Phone (for WhatsApp)</label><input name="owner_phone" class="input-control" maxlength="32" placeholder="+91 9876543210" value="${esc(s.owner_phone||"")}"></div>
        <div class="field"><label>Business type</label><input name="business_type" class="input-control" maxlength="120" required value="${esc(s.business_type||"")}"></div>
        <div class="field"><label>City / town</label><input name="city" class="input-control" maxlength="100" value="${esc(s.city||"")}"></div>
        <div class="field"><label>Preferred language</label><select name="language" class="input-control"><option value="English" ${s.language==="English"?"selected":""}>English</option><option value="Kannada" ${s.language==="Kannada"?"selected":""}>ಕನ್ನಡ · Kannada</option><option value="Hindi" ${s.language==="Hindi"?"selected":""}>हिन्दी · Hindi</option><option value="Tamil" ${s.language==="Tamil"?"selected":""}>தமிழ் · Tamil</option><option value="Telugu" ${s.language==="Telugu"?"selected":""}>తెలుగు · Telugu</option><option value="Malayalam" ${s.language==="Malayalam"?"selected":""}>മലയാളം · Malayalam</option></select></div>
        <div class="field"><label>Currency</label><input class="input-control" value="Indian Rupee (₹ INR)" readonly></div>
        <div class="field full form-actions"><button class="button button-primary">${icon("check")} Save changes</button></div>
      </form></section>
      <section class="card"><div class="card-title-row"><h2>Your preferences</h2>${icon("sliders-horizontal")}</div><form id="notification-form"><label class="feature-card" style="cursor:pointer"><input type="checkbox" name="notifications" ${s.notifications!=="false"?"checked":""}><span class="feature-icon">${icon("bell")}</span><span><h3 style="margin-top:3px">Helpful reminders</h3><p>Low-stock nudges and gentle business check-ins.</p></span></label><button class="button button-primary section-gap">Save preferences ${icon("check")}</button></form><div class="risk-note section-gap">Business records are stored in the local SQLite database. Keep the device secure and back up the database.</div></section>
      <section class="card section-gap"><div class="card-title-row"><h2>Account</h2>${icon("user")}</div><p class="subheading">Manage your account and session.</p><button class="button button-danger" data-action="logout">${icon("log-out")} Sign out</button></section></div>
      <section class="card section-gap"><div class="card-title-row"><div><h2>Connect your real business data</h2><p class="subheading">Connect a source to see your real business records.</p></div>${icon("plug")}</div>
        <div class="grid two-col section-gap">${providerCard("zoho_pos","Zoho POS")}${providerCard("zoho_books","Zoho Books")}</div>
        ${integrations.providers.zoho_pos.oauth_ready&&integrations.providers.zoho_books.oauth_ready?`<p class="field-help">OAuth tokens are encrypted and stored only by the backend. No credentials are sent to the browser.</p>`:`<div class="risk-note">Set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, and SAKHI_TOKEN_ENCRYPTION_KEY in the server .env file, then restart SAKHI.</div>`}</section>`;
    refreshIcons();
  }
  function stopAudioPlayback() {
    if (state.currentAudio) {
      try { state.currentAudio.pause(); } catch {}
      state.currentAudio = null;
    }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }
  function cleanupRecorder() {
    if (state.silenceTimer) { clearInterval(state.silenceTimer); state.silenceTimer = null; }
    if (state.audioCtx) { try { state.audioCtx.close(); } catch {} state.audioCtx = null; }
    if (state.recordingStream) {
      state.recordingStream.getTracks().forEach(t => t.stop());
      state.recordingStream = null;
    }
    state.mediaRecorder = null;
    $("#voice-orbit")?.classList.remove("listening");
  }
  function startBrowserSpeechFallback() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) { toast("Voice recognition isn't available in this browser. You can type to SAKHI instead.", true); return; }
    if (state.recognition) { state.recognition.stop(); return; }
    const recognition = new SpeechRecognition();
    recognition.lang = $("#voice-language")?.value || "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    state.recognition = recognition;
    $("#voice-orbit")?.classList.add("listening");
    $("#voice-status").textContent = "Listening...";
    $("#voice-hint").textContent = "Go ahead, I'm listening.";
    recognition.onresult = e => {
      const transcript = e.results[0][0].transcript;
      if ($("#voice-hint")) $("#voice-hint").textContent = `I heard: “${transcript}”`;
      sendMessage(transcript, true);
    };
    recognition.onerror = e => toast(e.error === "not-allowed" ? "Microphone permission was denied. You can type to SAKHI instead." : `Voice recognition stopped: ${e.error}.`, true);
    recognition.onend = () => {
      state.recognition = null;
      $("#voice-orbit")?.classList.remove("listening");
      if ($("#voice-status")) $("#voice-status").textContent = "I'm all ears";
    };
    try { recognition.start(); } catch { state.recognition = null; toast("Could not start voice recognition. Please try again.", true); }
  }
  async function startListening() {
    stopAudioPlayback();
    if (state.mediaRecorder && state.mediaRecorder.state === "recording") {
      try { state.mediaRecorder.stop(); } catch {}
      return;
    }
    if (state.recognition) {
      state.recognition.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      startBrowserSpeechFallback();
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
        toast("Microphone permission was denied. You can type to SAKHI instead.", true);
      } else {
        startBrowserSpeechFallback();
      }
      return;
    }
    const preferredTypes = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
    const mimeType = preferredTypes.find(t => MediaRecorder.isTypeSupported?.(t)) || "";
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    state.mediaRecorder = recorder;
    state.recordingStream = stream;
    state.recordingChunks = [];
    $("#voice-orbit")?.classList.add("listening");
    if ($("#voice-status")) $("#voice-status").textContent = "Listening... Tap to stop";
    if ($("#voice-hint")) $("#voice-hint").textContent = "Speak naturally in your language, then tap the mic when done.";

    recorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) state.recordingChunks.push(event.data);
    };
    recorder.onstop = async () => {
      const actualMime = recorder.mimeType || mimeType || "audio/webm";
      const chunks = state.recordingChunks.slice();
      cleanupRecorder();
      if (!chunks.length) {
        if ($("#voice-status")) $("#voice-status").textContent = "I'm all ears";
        return;
      }
      const blob = new Blob(chunks, { type: actualMime });
      const ext = actualMime.includes("mp4") ? "mp4" : actualMime.includes("ogg") ? "ogg" : "webm";
      if ($("#voice-status")) $("#voice-status").textContent = "Understanding...";
      const lang = $("#voice-language")?.value || "en-IN";
      const formData = new FormData();
      formData.append("audio", blob, `speech.${ext}`);
      formData.append("language", lang);
      try {
        const res = await fetch("/api/assistant/stt", { method: "POST", body: formData });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error || "Voice transcription failed.");
        const transcript = (payload.transcript || "").trim();
        if (transcript) {
          if ($("#voice-hint")) $("#voice-hint").textContent = `I heard: “${transcript}”`;
          await sendMessage(transcript, true);
        } else {
          toast("Could not hear speech clearly. Please try again.", true);
        }
      } catch (err) {
        toast(err.message, true);
      } finally {
        if ($("#voice-status")) $("#voice-status").textContent = "I'm all ears";
      }
    };

    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioContextCtor) {
        const ctx = new AudioContextCtor();
        state.audioCtx = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        let speechStarted = false;
        let lastSoundAt = Date.now();
        const startedAt = Date.now();
        state.silenceTimer = setInterval(() => {
          if (!state.mediaRecorder || state.mediaRecorder.state !== "recording") return;
          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
          const rms = Math.sqrt(sum / samples.length);
          const now = Date.now();
          if (rms > 0.022) {
            speechStarted = true;
            lastSoundAt = now;
          }
          if ((speechStarted && now - lastSoundAt > 2000) || (now - startedAt > 25000)) {
            try { state.mediaRecorder.stop(); } catch {}
          }
        }, 150);
      }
    } catch {}

    recorder.start(250);
  }
  function speakLast() {
    const text = window.__sakhiLastReply;
    if (!text) { toast("Ask SAKHI something first, then I can read the reply aloud."); return; }
    speakReply(text, $("#voice-language")?.value || "en-IN");
  }
  async function speakReply(text, language) {
    stopAudioPlayback();
    try {
      const res = await api("/api/assistant/tts", {
        method: "POST",
        body: JSON.stringify({ text, language })
      });
      if (res.audio_base64) {
        const audio = new Audio(`data:${res.mime_type || "audio/mpeg"};base64,${res.audio_base64}`);
        state.currentAudio = audio;
        await audio.play();
        return;
      }
    } catch {}
    if (!window.speechSynthesis) { return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }
  document.addEventListener("click", async e => {
    const page=e.target.closest("[data-page]");
    if(page){e.preventDefault();setPage(page.dataset.page);return;}
    const action=e.target.closest("[data-action]")?.dataset.action;
    if(!action)return;
    const button=e.target.closest("[data-action]");
    try {
      if(action==="confirm-draft"){await confirmPendingDraft(false);return;}
      if(action==="edit-draft"){if(state.pendingDraft)openDraftModal(state.pendingDraft);return;}
      if(action==="cancel-draft"){setPendingDraft(null);saveChat({role:"assistant",text:"Cancelled. Nothing was saved.",time:"Just now"});refreshChatUI();return;}
      if(action==="add-transaction")openTransactionModal();
      if(action==="add-product")openProductModal();
      if(action==="edit-product"){const p=state.products.find(x=>x.id===Number(button.dataset.id))|| (await api("/api/products")).find(x=>x.id===Number(button.dataset.id));if(p)openProductModal(p);}
      if(action==="delete-product"){const p=state.products.find(x=>x.id===Number(button.dataset.id));if(p&&confirm(`Are you sure you want to remove ${p.name}?`)){await api(`/api/products/${p.id}`,{method:"DELETE"});toast("Product removed.");render();}}
      if(action==="add-customer")openCustomerModal();
      if(action==="edit-customer-balance"){const customer=state.customers?.find(x=>x.id===Number(button.dataset.id));if(customer)openCustomerBalanceModal(customer);}
      if(action==="delete-customer"){const customer=state.customers?.find(x=>x.id===Number(button.dataset.id));if(customer&&confirm(translateText("Delete this customer profile, balance, and all transactions linked to this name? This cannot be undone."))){await api(`/api/customers/${customer.id}`,{method:"DELETE"});toast(translateText("Customer and linked transactions deleted."));render();}}
      if(action==="delete-transaction"){const transaction=state.transactions?.find(x=>x.id===Number(button.dataset.id));if(transaction&&confirm(translateText("Delete this transaction? It will be removed from history and business totals."))){await api(`/api/transactions/${transaction.id}`,{method:"DELETE"});toast(translateText("Transaction deleted."));render();}}
      if(action==="add-listing")openListingModal();
      if(action==="quick-listing"){const p=state.products.find(x=>x.id===Number(button.dataset.id));if(p)openListingModal({name:p.name,price:p.price,description:"",product_id:p.id});}
      if(action==="add-product-listing")openListingModal({type:"product"});
      if(action==="edit-listing"){const l=(await api("/api/listings")).find(x=>x.id===Number(button.dataset.id));if(l)openListingModal({...l,edit:true});}
      if(action==="delete-listing"){if(confirm("Are you sure you want to delete this listing?")){await api(`/api/listings/${button.dataset.id}`,{method:"DELETE"});toast("Listing deleted.");render();}}
      if(action==="add-service")openServiceModal();
      if(action==="edit-service"){const s=(await api("/api/services")).find(x=>x.id===Number(button.dataset.id));if(s)openServiceModal({...s,edit:true});}
      if(action==="delete-service"){if(confirm("Are you sure you want to delete this service?")){await api(`/api/services/${button.dataset.id}`,{method:"DELETE"});toast("Service deleted.");render();}}
      if(action==="update-order-status")openOrderStatusModal(button.dataset.id);
      if(action==="update-booking-status")openBookingStatusModal(button.dataset.id);
      if(button.classList.contains("tab-button")){$$(".tab-button").forEach(b=>b.classList.remove("active"));button.classList.add("active");$$(".tab-panel").forEach(p=>p.classList.remove("active"));$(`.tab-panel[data-panel="${button.dataset.tab}"]`).classList.add("active");return;}
      if(action==="add-post")openPostModal();
      if(action==="close-modal")closeModal();
      if(action==="reload")render();
      if(action==="sync-integration"){
        const provider=button.dataset.provider;
        if(!["zoho_pos","zoho_books"].includes(provider))throw new Error("Unknown connection provider.");
        button.disabled=true;
        try {
          await api(`/api/integrations/${provider}/sync`,{method:"POST",body:"{}"});
          toast(translateText("Sync complete: {details}.").replace("{details}",provider==="zoho_pos"?"Zoho POS":"Zoho Books"));
          await renderSettings();
        } finally {button.disabled=false;}
        return;
      }
      if(action==="download-csv")location.href=`/api/reports.csv?period=${state.reportPeriod}`;
      if(action==="download-pdf"){const response=await fetch(`/api/reports.pdf?period=${state.reportPeriod}`);if(!response.ok){const body=await response.json();throw new Error(body.error||"PDF export failed.");}const blob=await response.blob();const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`sakhi-business-report-${state.reportPeriod}.pdf`;a.click();URL.revokeObjectURL(a.href);}
      if(action==="copy-store"){await navigator.clipboard.writeText(`${location.origin}/store`);toast("Your store link is copied and ready to share.");}
      if(action==="logout"){await api("/api/auth/logout",{method:"POST"});toast("Signed out successfully");window.location.href="/login";return;}
      if(action==="like-post"){const result=await api(`/api/community/${button.dataset.id}/like`,{method:"POST",body:"{}"});button.innerHTML=`${icon("heart")} ${result.likes} ${`${result.likes} kind hearts`}`;refreshIcons();}
      if(action==="focus-comment"){const form=$(`.comment-form[data-id="${button.dataset.id}"]`);form.style.display=form.style.display==="none"?"flex":"none";form.querySelector("input").focus();}
      if(action==="lesson"){const [title,body]=lessonContent(button.dataset.id);openModal(title,"A little lesson",`<div class="risk-note">${esc(body)}</div><div class="form-actions"><button class="button button-light" data-action="close-modal">Close</button><button class="button button-primary" data-action="complete-lesson" data-id="${button.dataset.id}">Mark as learned ${icon("check")}</button></div>`);}
      if(action==="complete-lesson"){const progress=JSON.parse(localStorage.getItem("sakhi-lessons")||"{}");progress[button.dataset.id]=true;localStorage.setItem("sakhi-lessons",JSON.stringify(progress));closeModal();toast("Lovely work. One more step on your learning path.");render();}
      if(action==="clear-chat"){sessionStorage.removeItem("sakhi-chat");setPendingDraft(null);renderTalk();}
    } catch(err) { toast(err.message,true); }
  });
  document.addEventListener("submit", e => {
    if(e.target.id==="transaction-form"){
      e.preventDefault(); const data=Object.fromEntries(new FormData(e.target).entries());
      const submit=$("button[type=submit]",e.target);submit.disabled=true;submit.innerHTML='<span class="spinner" style="width:14px;height:14px;border-width:2px;margin:0"></span> '+"Saving"+'…';
      api("/api/transactions",{method:"POST",body:JSON.stringify(data)}).then(saved=>{if(state.pendingDraft&&state.pendingDraft.request_id===data.request_id){setPendingDraft(null);}closeModal();toast(saved.duplicate_prevented?"Already saved — duplicate prevented.":saved.stock_updated?"Transaction saved and stock updated.":data.type==="sale"&&data.item?"Transaction saved, but no matching inventory item was found.":"Transaction saved.");render();}).catch(err=>{toast(err.message,true);submit.disabled=false;submit.innerHTML=`${icon("check")} Confirm and save`;refreshIcons();});return;
    }
    if(e.target.id==="product-form"){
      e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());if(!data.id)delete data.id;
      api("/api/products",{method:"POST",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Product saved.");render();}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="customer-form"){
      e.preventDefault();api("/api/customers",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target).entries()))}).then(()=>{closeModal();toast("Customer added successfully.");render();}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="balance-form"){
      e.preventDefault();const outstanding=Number(new FormData(e.target).get("outstanding"));api(`/api/customers/${e.target.dataset.customerId}`,{method:"PUT",body:JSON.stringify({outstanding})}).then(()=>{closeModal();toast("Customer balance updated.");render();}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="listing-form"){
      e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());data.available=data.available==="true";data.type=data.type||"product";const formId=e.target.dataset.id;
      if(formId){api(`/api/listings/${formId}`,{method:"PUT",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Listing updated.");render();}).catch(err=>toast(err.message,true));}else{api("/api/listings",{method:"POST",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Your listing is live.");render();}).catch(err=>toast(err.message,true));}return;
    }
    if(e.target.id==="service-form"){
      e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());data.duration=Number(data.duration);const formId=e.target.dataset.id;
      if(formId){api(`/api/services/${formId}`,{method:"PUT",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Service updated.");render();}).catch(err=>toast(err.message,true));}else{api("/api/services",{method:"POST",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Service added.");render();}).catch(err=>toast(err.message,true));}return;
    }
    if(e.target.id==="order-status-form"){
      e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());api(`/api/orders/${e.target.dataset.orderId}/status`,{method:"PUT",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Order status updated.");render();}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="booking-status-form"){
      e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());api(`/api/bookings/${e.target.dataset.bookingId}/status`,{method:"PUT",body:JSON.stringify(data)}).then(()=>{closeModal();toast("Booking status updated.");render();}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="post-form"){
      e.preventDefault();api("/api/community",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target).entries()))}).then(()=>{closeModal();toast("Your post was shared.");render();}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="settings-form"){
      e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());api("/api/settings",{method:"PUT",body:JSON.stringify(data)}).then(async()=>{toast(translateText("Your profile changes are saved."));$("#sidebar-owner").textContent=data.owner_name;if(data.language!==currentLanguage)await setLanguage(data.language,false);}).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="notification-form"){
      e.preventDefault();api("/api/settings",{method:"PUT",body:JSON.stringify({notifications:new FormData(e.target).has("notifications")})}).then(()=>toast("Your preferences are saved.")).catch(err=>toast(err.message,true));return;
    }
    if(e.target.id==="goal-form"){
      e.preventDefault();const goal=new FormData(e.target).get("goal").trim();if(!goal){toast("Please enter a goal first.",true);return;}localStorage.setItem("sakhi-daily-goal",goal);toast("Your daily goal is saved.");return;
    }
    const comment=e.target.closest(".comment-form");
    if(comment){e.preventDefault();const body=new FormData(comment).get("comment").trim();if(body){api(`/api/community/${comment.dataset.id}/comments`,{method:"POST",body:JSON.stringify({author:$("#sidebar-owner")?.textContent||"A friend",body})}).then(()=>{toast("Your note was added.");renderCommunity();}).catch(err=>toast(err.message,true));}return;}
    if(e.target.id==="chat-form"){e.preventDefault();sendMessage($("#chat-input").value);}
  });
  $("#menu-button").addEventListener("click",()=>{let overlay=$(".mobile-overlay");if(!overlay){overlay=document.createElement("div");overlay.className="mobile-overlay";overlay.addEventListener("click",()=>{$("#sidebar").classList.remove("open");overlay.classList.remove("show");});document.body.append(overlay);}$("#sidebar").classList.toggle("open");overlay.classList.toggle("show");});
  $("#language-selector").addEventListener("change", async event => {
    const selector = event.currentTarget;
    selector.disabled = true;
    try {
      await setLanguage(selector.value);
      toast(translateText("Language updated."));
    } catch (error) {
      selector.value = currentLanguage;
      toast(error.message, true);
    } finally {
      selector.disabled = false;
    }
  });
  $("#modal-backdrop").addEventListener("click",e=>{if(e.target.id==="modal-backdrop")closeModal();});
  document.addEventListener("keydown",e=>{if(e.key==="Escape")closeModal();});
  document.addEventListener("click",e=>{
    if(e.target.closest("#mic-button"))startListening();
    if(e.target.closest("#speak-last"))speakLast();
  });
  $("#today-label").textContent=new Date().toLocaleDateString(languageLocales[currentLanguage],{weekday:"short",day:"numeric",month:"short"});
  if(window.lucide)refreshIcons();
  
  // Check authentication on app load
  async function checkAuth() {
    let response;
    try {
      response = await api("/api/auth/me");
    } catch (err) {
      window.location.href = "/login";
      return false;
    }
    if (!response.user) {
      window.location.href = "/login";
      return false;
    }

    const ownerName = $("#sidebar-owner");
    if (ownerName && response.user.full_name) ownerName.textContent = response.user.full_name;
    const settings = await api("/api/settings");
    await setLanguage(languageCodes[settings.language] ? settings.language : "English", false, false);
    $("#language-selector").hidden = false;
    return true;
  }
  
  const query=new URLSearchParams(location.search);
  if(query.has("connected")){
    const provider=query.get("connected");
    history.replaceState(null,"",location.pathname);
    if(await checkAuth()){
      state.page="settings";
      setPage("settings");
      toast(`${provider.replaceAll("_"," ")} ${translateText("Connected").toLowerCase()}.`);
    }
  } else {
    await checkAuth().then(isAuthenticated => {
      if (isAuthenticated) render();
    });
  }
})();
