(() => {
  "use strict";

  const STORAGE_KEY = "homemate-household-v1";
  const ADMIN_PIN_KEY = "homemate-admin-pin-v1";
  const ADMIN_PIN_ITERATIONS = 150000;
  const palette = ["#e6f1e6", "#f4eae2", "#e9eafa", "#f5efdc", "#e2f0ef", "#f3e8ef", "#e9eee1"];
  const names = ["Manikandan", "Ramkumar", "Dhinesh", "Ramesh", "Shahul", "Sanjay", "Lokesh"];
  const expenseCategories = [
    { value: "rent", label: "Rent", adminOnly: true },
    { value: "electricity", label: "Electricity (EB)", adminOnly: true },
    { value: "internet", label: "Internet", adminOnly: true },
    { value: "groceries", label: "Groceries" },
    { value: "cleaning", label: "Cleaning" },
    { value: "repairs", label: "Repairs" },
    { value: "household_supplies", label: "Household supplies" },
    { value: "other", label: "Other" }
  ];
  const monthNow = new Date();
  const dateInputValue = (date = new Date()) => {
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  };
  const monthInputValue = (date = new Date()) => dateInputValue(date).slice(0, 7);
  const seedState = () => ({
    version: 1,
    currentUserId: "member-1",
    members: names.map((name, index) => ({
      id: `member-${index + 1}`, name, role: index < 2 ? "Admin" : "Member",
      active: true, color: palette[index % palette.length], createdAt: dateInputValue()
    })),
    expenses: [],
    settlements: [],
    cleaning: []
  });
  let state;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    state = saved ? JSON.parse(saved) : seedState();
    if (!state || state.version !== 1 || !Array.isArray(state.members) ||
        !Array.isArray(state.expenses) || !Array.isArray(state.settlements) || !Array.isArray(state.cleaning)) {
      throw new Error("Saved household data has an unsupported format.");
    }
  } catch (error) {
    console.error("Could not load HomeMate household data.", error);
    state = seedState();
    window.setTimeout(() => showToast("Saved data could not be read. A new household has been started."), 0);
  }
  let lastSavedState = JSON.stringify(state);
  let signedIn = false;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const currency = amount => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(amount) || 0);
  const preciseCurrency = amount => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(amount) || 0);
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const bytesToHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const hexToBytes = hex => Uint8Array.from(hex.match(/.{2}/g) || [], pair => Number.parseInt(pair, 16));
  const memberById = id => state.members.find(member => member.id === id);
  const activeMembers = () => state.members.filter(member => member.active);
  const currentUser = () => memberById(state.currentUserId);
  const isAdmin = () => signedIn && currentUser()?.active === true && currentUser()?.role === "Admin";
  const initials = name => String(name || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
  const memberAvatar = member => `<span class="avatar" style="background:${escapeHTML(member.color || palette[0])};color:#41634a">${escapeHTML(initials(member.name))}</span>`;
  const dateLabel = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const dateDay = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short" }) : "—";
  const monthRecords = value => state.expenses.filter(expense => expense.date?.slice(0, 7) === value);

  function readAdminPinVerifier() {
    const saved = localStorage.getItem(ADMIN_PIN_KEY);
    if (!saved) return null;

    let verifier;
    try {
      verifier = JSON.parse(saved);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error("Saved Admin PIN data is invalid. Clear the HomeMate PIN entry in this browser to set a new PIN.");
      }
      throw error;
    }
    if (!/^[a-f0-9]{32}$/.test(verifier?.salt || "") || !/^[a-f0-9]{64}$/.test(verifier?.hash || "")) {
      throw new Error("Saved Admin PIN data is invalid. Clear the HomeMate PIN entry in this browser to set a new PIN.");
    }
    return verifier;
  }

  async function deriveAdminPinHash(pin, salt) {
    if (!globalThis.crypto?.subtle) throw new Error("This browser does not support local Admin PIN setup.");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2",
      salt,
      iterations: ADMIN_PIN_ITERATIONS,
      hash: "SHA-256"
    }, key, 256);
    return bytesToHex(new Uint8Array(bits));
  }

  async function saveAdminPin(pin) {
    if (!globalThis.crypto?.getRandomValues) throw new Error("This browser cannot generate a secure local PIN salt.");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const verifier = { salt: bytesToHex(salt), hash: await deriveAdminPinHash(pin, salt) };
    localStorage.setItem(ADMIN_PIN_KEY, JSON.stringify(verifier));
  }

  async function verifyAdminPin(pin, verifier) {
    const actual = hexToBytes(await deriveAdminPinHash(pin, hexToBytes(verifier.salt)));
    const expected = hexToBytes(verifier.hash);
    let mismatch = 0;
    for (let index = 0; index < expected.length; index += 1) mismatch |= actual[index] ^ expected[index];
    return mismatch === 0;
  }

  async function saveState() {
    try {
      const serialized = JSON.stringify(state);
      localStorage.setItem(STORAGE_KEY, serialized);
      lastSavedState = serialized;
      return true;
    } catch (error) {
      console.error("Could not save HomeMate household data.", error);
      state = JSON.parse(lastSavedState);
      showToast("Couldn't save. Remove a large receipt or free browser storage and try again.");
      return false;
    }
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function calculateBalances() {
    const balances = Object.fromEntries(state.members.map(member => [member.id, 0]));
    state.expenses.forEach(expense => {
      const shares = Array.isArray(expense.shares) ? expense.shares : [];
      const share = shares.length ? Number(expense.amount) / shares.length : 0;
      shares.forEach(person => {
        balances[person.memberId] = (balances[person.memberId] || 0) - Number(person.amount ?? share);
      });
      if (expense.paidById) balances[expense.paidById] = (balances[expense.paidById] || 0) + Number(expense.amount);
    });
    state.settlements.forEach(payment => {
      balances[payment.fromId] = (balances[payment.fromId] || 0) + Number(payment.amount);
      balances[payment.toId] = (balances[payment.toId] || 0) - Number(payment.amount);
    });
    return balances;
  }

  function render() {
    renderDashboard();
    renderExpenses();
    renderCleaning();
    renderReports();
    renderMembers();
    renderAccess();
    $("#expense-nav-count").textContent = state.expenses.length;
    $("#member-nav-count").textContent = activeMembers().length;
    $("#home-member-count").textContent = `${activeMembers().length} members`;
    const householdName = state.householdName || "Maple House";
    $("#household-name").textContent = householdName;
    $("#breadcrumb-household").textContent = householdName;
    $("#today-label").textContent = new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
    $("#welcome-date").textContent = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }).toUpperCase();
    $("#footer-year").textContent = new Date().getFullYear();
  }

  function renderLoginProfiles() {
    const select = $("#login-username");
    const previousSelection = select.value;
    const members = activeMembers();
    select.innerHTML = `<option value="">Choose a username</option>${members.map(member => `<option value="${escapeHTML(member.id)}">${escapeHTML(member.name)}</option>`).join("")}`;
    select.value = members.some(member => member.id === previousSelection) ? previousSelection : "";
    renderAdminPinFields();
  }

  function renderAdminPinFields() {
    const selected = memberById($("#login-username").value);
    const adminSelected = selected?.active && selected.role === "Admin";
    const pinFields = $("#admin-pin-fields");
    const pinInput = $("#admin-pin");
    const confirmFields = $("#admin-pin-confirm-fields");
    const confirmInput = $("#admin-pin-confirm");
    const button = $("#username-login-button");

    button.disabled = !selected?.active;
    pinFields.hidden = !adminSelected;
    if (!adminSelected) {
      pinInput.disabled = true;
      pinInput.required = false;
      pinInput.value = "";
      confirmFields.hidden = true;
      confirmInput.disabled = true;
      confirmInput.required = false;
      confirmInput.value = "";
      button.textContent = "Continue";
      setLoginError("");
      return;
    }

    let verifier;
    try {
      verifier = readAdminPinVerifier();
    } catch (error) {
      button.disabled = true;
      setLoginError(error.message);
      return;
    }

    const settingPin = !verifier;
    pinInput.disabled = false;
    pinInput.required = true;
    confirmFields.hidden = !settingPin;
    confirmInput.disabled = !settingPin;
    confirmInput.required = settingPin;
    if (!settingPin) confirmInput.value = "";
    $("#admin-pin-hint").textContent = settingPin
      ? "Set a shared 4-digit PIN for both admin profiles on this browser."
      : "Enter the 4-digit Admin PIN saved in this browser.";
    button.textContent = settingPin ? "Set PIN and continue" : "Continue as admin";
    setLoginError("");
  }

  function setLoginError(message) {
    const element = $("#login-error");
    element.textContent = message || "";
    element.classList.toggle("visible", Boolean(message));
  }

  function renderAccess() {
    const user = currentUser();
    if (signedIn && !user?.active) signedIn = false;
    $("#login-screen").hidden = signedIn;
    $("#app-shell").classList.toggle("app-hidden", !signedIn);
    $("#app-shell").setAttribute("aria-hidden", String(!signedIn));
    $$(".admin-only").forEach(element => element.classList.toggle("role-hidden", !isAdmin()));
    if (user) {
      $("#profile-name").textContent = user.name;
      $("#profile-role").textContent = user.role === "Admin" ? "Administrator" : "Household member";
      $("#profile-avatar").textContent = initials(user.name);
      $("#top-avatar").textContent = initials(user.name);
      $("#top-avatar").setAttribute("aria-label", `Signed in as ${user.name}`);
    }
    renderLoginProfiles();
  }

  function renderDashboard() {
    const thisMonth = monthRecords(monthInputValue());
    const total = thisMonth.reduce((sum, expense) => sum + Number(expense.amount), 0);
    const balances = calculateBalances();
    const currentBalance = balances[state.currentUserId] || 0;
    $("#month-total").textContent = currency(total);
    $("#your-balance").textContent = currency(Math.abs(currentBalance));
    $("#your-balance").style.color = currentBalance < -0.5 ? "#c17a62" : currentBalance > 0.5 ? "#4b8c5b" : "";
    $("#balance-note").textContent = currentBalance < -0.5 ? "You owe the household" : currentBalance > 0.5 ? "The household owes you" : "All settled up";
    $("#active-members").innerHTML = `${activeMembers().length} <small>members</small>`;
    const upcoming = state.cleaning.filter(task => !task.done && task.date >= dateInputValue()).sort((a, b) => a.date.localeCompare(b.date))[0];
    $("#next-cleaning").textContent = upcoming ? dateLabel(upcoming.date).replace(/, \d{4}$/, "") : "Set up a schedule";
    $("#next-cleaning-note").textContent = upcoming ? `${upcoming.title} · ${memberById(upcoming.memberId)?.name || "Member"}` : "A little teamwork goes a long way";
    const recent = [...state.expenses.map(item => ({ ...item, kind: "expense" })), ...state.settlements.map(item => ({ ...item, kind: "settlement" }))]
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
    $("#recent-activity").innerHTML = recent.length ? recent.map(item => {
      if (item.kind === "expense") return `<div class="activity-item"><span class="activity-icon">↗</span><div class="activity-copy"><strong>${escapeHTML(item.title)}</strong><small>${escapeHTML(item.paidByName)} · ${dateLabel(item.date)}</small></div><span class="activity-amount">${currency(item.amount)}</span></div>`;
      return `<div class="activity-item"><span class="activity-icon">⇄</span><div class="activity-copy"><strong>${escapeHTML(item.fromName)} paid ${escapeHTML(item.toName)}</strong><small>${escapeHTML(item.method)} · ${dateLabel(item.date)}</small></div><span class="activity-amount">${currency(item.amount)}</span></div>`;
    }).join("") : `<div class="empty-activity">Your household activity will show up here.</div>`;
    const weekTasks = state.cleaning.filter(task => !task.done && task.date >= dateInputValue()).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
    $("#dashboard-cleaning").innerHTML = weekTasks.length ? weekTasks.map(task => {
      const d = new Date(`${task.date}T12:00:00`);
      return `<div class="mini-task"><span class="day-chip"><strong>${d.getDate()}</strong>${d.toLocaleDateString("en-IN", { month: "short" })}</span><span class="task-copy"><strong>${escapeHTML(task.title)}</strong><small>${escapeHTML(memberById(task.memberId)?.name || "Former member")} · ${dateDay(task.date)}</small></span><button class="task-status" data-action="toggle-cleaning" data-id="${escapeHTML(task.id)}">Done</button></div>`;
    }).join("") : `<div class="cleaning-empty-mini">Nothing scheduled yet. Enjoy the breather!</div>`;
    $("#week-badge").textContent = `WEEK OF ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short" }).toUpperCase()}`;
    $("#member-avatars").innerHTML = activeMembers().map(member => `<span class="member-chip">${memberAvatar(member)}${escapeHTML(member.name)}</span>`).join("");
  }

  function renderExpenses() {
    const selected = $("#expense-filter").value || monthInputValue();
    const expenses = monthRecords(selected).sort((a, b) => b.date.localeCompare(a.date));
    const balances = calculateBalances();
    const thisMonth = monthRecords(monthInputValue()).reduce((sum, item) => sum + Number(item.amount), 0);
    $("#expense-month-total").textContent = currency(thisMonth);
    $("#expense-count-label").textContent = `${expenses.length} ${expenses.length === 1 ? "expense" : "expenses"} in ${new Date(`${selected}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}`;
    $("#expense-rows").innerHTML = expenses.map(item => {
      const ownShare = (item.shares || []).find(person => person.memberId === state.currentUserId)?.amount ?? 0;
      const receipt = item.receipt ? `<a class="receipt-link" href="${escapeHTML(item.receipt.data)}" download="${escapeHTML(item.receipt.name)}" target="_blank" rel="noopener">Receipt ↗</a>` : "";
      const participants = (item.shares || []).map(person => person.name || memberById(person.memberId)?.name).filter(Boolean);
      const splitDetails = participants.length ? `<small class="expense-split-details">Split among: ${participants.map(escapeHTML).join(", ")}</small>` : "";
      return `<tr><td>${escapeHTML(item.title)} <span class="category-pill">${escapeHTML(item.category)}</span>${receipt}${splitDetails}</td><td>${escapeHTML(item.paidByName)}</td><td>${dateLabel(item.date)}</td><td>${escapeHTML(item.method)}</td><td>${preciseCurrency(ownShare)}</td><td><strong>${currency(item.amount)}</strong></td></tr>`;
    }).join("");
    $("#expenses-empty").hidden = expenses.length > 0;
    $("#expense-rows").closest(".table-wrap").hidden = expenses.length === 0;
    const repayments = state.settlements.filter(item => item.date?.slice(0, 7) === selected).sort((a, b) => b.date.localeCompare(a.date));
    $("#settlement-rows").innerHTML = repayments.map(item => `<tr><td>${escapeHTML(item.fromName)}</td><td>${escapeHTML(item.toName)}</td><td>${dateLabel(item.date)}</td><td>${escapeHTML(item.method)}</td><td>${escapeHTML(item.note || "—")}</td><td><strong>${currency(item.amount)}</strong></td></tr>`).join("");
    $("#settlements-empty").hidden = repayments.length > 0;
    $("#settlement-rows").closest(".table-wrap").hidden = repayments.length === 0;
  }

  function renderCleaning() {
    const all = [...state.cleaning].sort((a, b) => a.date.localeCompare(b.date));
    const future = all.filter(task => task.date >= dateInputValue() && !task.done);
    $("#schedule-week-badge").textContent = `${future.length} UPCOMING ${future.length === 1 ? "TASK" : "TASKS"}`;
    $("#cleaning-list").innerHTML = all.map(task => {
      const d = new Date(`${task.date}T12:00:00`);
      const member = memberById(task.memberId);
      return `<div class="schedule-row"><span class="schedule-date">${d.toLocaleDateString("en-IN", { month: "short" })}<strong>${d.getDate()}</strong></span><span class="schedule-task"><strong>${escapeHTML(task.title)}</strong><small>${dateDay(task.date)}${task.repeatWeekly ? " · Weekly" : ""}${task.note ? ` · ${escapeHTML(task.note)}` : ""}</small></span><span class="schedule-assignee">${member ? memberAvatar(member) : `<span class="avatar">?</span>`}<span><strong>${escapeHTML(member?.name || "Former member")}</strong><small>${escapeHTML(member?.role || "")}</small></span></span><span class="schedule-actions"><button class="task-status ${task.done ? "done" : ""}" ${task.done && task.repeatWeekly ? "disabled" : ""} data-action="toggle-cleaning" data-id="${escapeHTML(task.id)}">${task.done ? "Done ✓" : "Mark done"}</button><button class="icon-action whatsapp" data-action="whatsapp" data-id="${escapeHTML(task.id)}" aria-label="Share WhatsApp reminder">WA</button><button class="icon-action admin-only" data-action="delete-cleaning" data-id="${escapeHTML(task.id)}" aria-label="Delete cleaning task">×</button></span></div>`;
    }).join("");
    $("#cleaning-empty").hidden = all.length > 0;
  }

  function renderReports() {
    const selected = $("#report-month").value || monthInputValue();
    const records = monthRecords(selected);
    const total = records.reduce((sum, item) => sum + Number(item.amount), 0);
    const shares = records.flatMap(item => Array.isArray(item.shares) ? item.shares : []);
    $("#report-total").textContent = currency(total);
    $("#report-share").textContent = preciseCurrency(shares.length ? shares.reduce((sum, item) => sum + Number(item.amount), 0) / shares.length : 0);
    $("#report-count").textContent = records.length;
    const byCategory = records.reduce((result, item) => {
      result[item.category] = (result[item.category] || 0) + Number(item.amount);
      return result;
    }, {});
    const categories = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);
    $("#category-report").innerHTML = categories.length ? categories.map(([category, amount]) => `<div class="category-line"><span>${escapeHTML(category)}</span><span class="category-track"><span class="category-bar" style="display:block;width:${Math.max(3, amount / total * 100)}%"></span></span><span class="category-amount">${currency(amount)}</span></div>`).join("") : `<div class="report-empty">Add expenses to see your monthly breakdown.</div>`;
    const balances = calculateBalances();
    const people = state.members.filter(member => member.active || Math.abs(balances[member.id] || 0) > .5);
    $("#balance-report").innerHTML = people.length ? people.map(member => {
      const amount = balances[member.id] || 0;
      const status = amount > .5 ? "owed" : amount < -.5 ? "owes" : "settled";
      return `<div class="balance-row">${memberAvatar(member)}<span class="balance-name">${escapeHTML(member.name)}</span><span class="balance-value ${status === "owed" ? "positive" : status === "owes" ? "negative" : "neutral"}">${status === "owed" ? "+" : status === "owes" ? "−" : ""}${currency(Math.abs(amount))}${status === "settled" ? " · settled" : ""}</span></div>`;
    }).join("") : `<div class="report-empty">Member balances will appear here.</div>`;
  }

  function renderMembers() {
    const balances = calculateBalances();
    const ordered = [...state.members].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    $("#member-total-label").textContent = `${activeMembers().length} active ${activeMembers().length === 1 ? "member" : "members"}`;
    const adminCount = state.members.filter(item => item.active && item.role === "Admin").length;
    $("#admin-count-label").textContent = `· ${adminCount} active ${adminCount === 1 ? "admin" : "admins"} keep things running`;
    $("#members-grid").innerHTML = ordered.map(member => {
      const balance = balances[member.id] || 0;
      const current = member.id === state.currentUserId;
      return `<article class="member-card"><div class="member-card-top">${memberAvatar(member)}<button class="member-menu admin-only" data-action="edit-member" data-id="${escapeHTML(member.id)}" aria-label="Edit ${escapeHTML(member.name)}">···</button></div><h3>${escapeHTML(member.name)}${current ? " (you)" : ""}</h3><span class="role-badge ${member.role === "Member" ? "member-role" : ""}">${member.role === "Admin" ? "✦" : "●"} ${escapeHTML(member.role)}</span>${!member.active ? `<span class="inactive-label">Inactive</span>` : ""}<div class="member-card-footer"><span>Household balance</span><span class="member-balance ${balance > .5 ? "positive" : balance < -.5 ? "negative" : "neutral"}">${balance > .5 ? "+" : balance < -.5 ? "−" : ""}${currency(Math.abs(balance))}</span></div></article>`;
    }).join("");
  }

  const pageNames = { dashboard: "Overview", expenses: "Expenses", cleaning: "Cleaning schedule", reports: "Monthly reports", members: "Members" };
  function navigate(page) {
    if (!pageNames[page]) return;
    $$(".page").forEach(element => element.classList.toggle("active", element.id === `page-${page}`));
    $$(".nav-item[data-page]").forEach(element => element.classList.toggle("active", element.dataset.page === page));
    $("#breadcrumb-page").textContent = pageNames[page];
    $("#sidebar").classList.remove("open");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showModal(title, eyebrow, fields, onSubmit) {
    $("#modal-title").textContent = title;
    $("#modal-eyebrow").textContent = eyebrow;
    const form = $("#modal-form");
    form.innerHTML = `${fields}<div class="form-error" id="form-error"></div><div class="form-actions"><button type="button" class="button cancel-button" id="cancel-modal">Cancel</button><button type="submit" class="button button-primary">Save</button></div>`;
    $("#modal-backdrop").hidden = false;
    document.body.style.overflow = "hidden";
    $("#cancel-modal").addEventListener("click", closeModal);
    form.onsubmit = async event => {
      event.preventDefault();
      const errorElement = $("#form-error");
      errorElement.classList.remove("visible");
      try {
        const result = await onSubmit(new FormData(form));
        if (result === false) return;
        if (await saveState()) {
          closeModal();
          render();
          showToast("All set. Your household has been updated.");
        } else {
          errorElement.textContent = "Your changes were not saved. Check the message and try again.";
          errorElement.classList.add("visible");
        }
      } catch (error) {
        console.error("Could not complete the HomeMate form.", error);
        errorElement.textContent = error.message || "Something went wrong. Please try again.";
        errorElement.classList.add("visible");
      }
    };
    const first = $("input:not([type=file]), select", form);
    if (first) first.focus();
  }

  function closeModal() {
    $("#modal-backdrop").hidden = true;
    document.body.style.overflow = "";
  }

  function optionsForMembers(selected = "") {
    return activeMembers().map(member => `<option value="${escapeHTML(member.id)}" ${member.id === selected ? "selected" : ""}>${escapeHTML(member.name)}</option>`).join("");
  }

  function addExpense() {
    const members = activeMembers();
    if (!members.length) return showToast("Add an active household member before logging an expense.");
    const memberChoices = members.map(member => `<label class="expense-member-choice"><input name="splitMemberIds" type="checkbox" value="${escapeHTML(member.id)}" checked><span>${escapeHTML(member.name)}</span></label>`).join("");
    showModal("Add an expense", "SHARED HOUSEHOLD COST", `<div class="form-grid">
      <div class="form-field full"><label for="expense-title">What was it for?</label><input id="expense-title" name="title" required maxlength="70" placeholder="e.g. Monthly groceries"></div>
      <div class="form-field"><label for="expense-amount">Amount (₹)</label><input id="expense-amount" name="amount" required type="number" min="1" max="10000000" step="0.01" placeholder="0"></div>
      <div class="form-field"><label for="expense-date">Date</label><input id="expense-date" name="date" type="date" required value="${dateInputValue()}"></div>
      <div class="form-field"><label for="expense-category">Category</label><select id="expense-category" name="category">${expenseCategories.filter(category => isAdmin() || !category.adminOnly).map(category => `<option value="${category.value}">${category.label}</option>`).join("")}</select></div>
      <div class="form-field"><label for="expense-method">Paid using</label><select id="expense-method" name="method"><option>UPI</option><option>Cash</option></select></div>
      <div class="form-field full"><label for="expense-payer">Paid by</label><select id="expense-payer" name="paidById" required>${optionsForMembers(state.currentUserId)}</select></div>
      <fieldset class="expense-split-field full"><legend>Split with</legend><div class="expense-split-list">${memberChoices}</div><p class="form-hint" id="expense-split-preview" aria-live="polite"></p></fieldset>
      <div class="form-field full"><label for="expense-receipt">Receipt (optional)</label><input id="expense-receipt" name="receipt" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/heic,application/pdf"><p class="form-hint">Images or PDFs, up to 1 MB. Stored in this browser only.</p></div>
    </div>`, async data => {
      const amount = Number(data.get("amount"));
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter an expense amount greater than zero.");
      const title = String(data.get("title")).trim();
      if (!title) throw new Error("Enter a description for the expense.");
      const category = expenseCategories.find(item => item.value === data.get("category"));
      if (!category || (category.adminOnly && !isAdmin())) throw new Error("Only admins can add rent, electricity, or internet expenses.");
      const payer = memberById(data.get("paidById"));
      if (!payer?.active) throw new Error("Choose an active household member who paid.");
      const participantIds = data.getAll("splitMemberIds").map(String);
      if (!participantIds.length) throw new Error("Select at least one member to share this expense.");
      if (new Set(participantIds).size !== participantIds.length) throw new Error("A member can only be selected once.");
      const participants = participantIds.map(memberById);
      if (participants.some(member => !member?.active)) throw new Error("Choose only active household members for the split.");
      let receipt = null;
      const file = data.get("receipt");
      if (file instanceof File && file.size) {
        if (file.size > 1024 * 1024) throw new Error("Receipts must be 1 MB or smaller.");
        const allowedReceiptTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "application/pdf"];
        if (!allowedReceiptTypes.includes(file.type)) throw new Error("Upload a JPEG, PNG, WebP, GIF, HEIC, or PDF receipt.");
        receipt = { name: file.name, data: await readFile(file) };
      }
      const totalPaise = Math.round(amount * 100);
      const baseSharePaise = Math.floor(totalPaise / participants.length);
      const remainingPaise = totalPaise % participants.length;
      const shares = participants.map((member, index) => ({
        memberId: member.id, name: member.name,
        amount: (baseSharePaise + (index < remainingPaise ? 1 : 0)) / 100
      }));
      state.expenses.push({
        id: crypto.randomUUID(), title, amount, date: String(data.get("date")),
        category: category.label, method: String(data.get("method")), paidById: payer.id,
        paidByName: payer.name, shares, receipt
      });
    });
    const amountInput = $("#expense-amount");
    const participantInputs = $$('input[name="splitMemberIds"]');
    const preview = $("#expense-split-preview");
    const updateSplitPreview = () => {
      const selectedCount = participantInputs.filter(input => input.checked).length;
      const amount = Number(amountInput.value);
      preview.textContent = selectedCount
        ? `Split equally among ${selectedCount} selected ${selectedCount === 1 ? "member" : "members"}${amount > 0 ? ` · about ${preciseCurrency(amount / selectedCount)} each` : ""}.`
        : "Select at least one member to share this expense.";
    };
    participantInputs.forEach(input => input.addEventListener("change", updateSplitPreview));
    amountInput.addEventListener("input", updateSplitPreview);
    updateSplitPreview();
  }

  function readFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the receipt file."));
      reader.onerror = () => reject(new Error("Could not read the receipt file."));
      reader.readAsDataURL(file);
    });
  }

  function addSettlement() {
    const members = activeMembers();
    if (members.length < 2) return showToast("You need at least two active members to record a repayment.");
    showModal("Record a repayment", "CASH OR UPI · MANUAL ENTRY", `<div class="form-grid">
      <div class="form-field"><label for="settlement-from">Paid by</label><select id="settlement-from" name="fromId" required>${optionsForMembers()}</select></div>
      <div class="form-field"><label for="settlement-to">Paid to</label><select id="settlement-to" name="toId" required>${optionsForMembers(members[1]?.id || "")}</select></div>
      <div class="form-field"><label for="settlement-amount">Amount (₹)</label><input id="settlement-amount" name="amount" type="number" min="1" max="10000000" step="0.01" required placeholder="0"></div>
      <div class="form-field"><label for="settlement-date">Date</label><input id="settlement-date" name="date" type="date" value="${dateInputValue()}" required></div>
      <div class="form-field"><label for="settlement-method">Paid using</label><select id="settlement-method" name="method"><option>UPI</option><option>Cash</option></select></div>
      <div class="form-field"><label for="settlement-note">Note (optional)</label><input id="settlement-note" name="note" maxlength="60" placeholder="e.g. Electricity bill share"></div>
    </div>`, data => {
      const amount = Number(data.get("amount"));
      const from = memberById(data.get("fromId"));
      const to = memberById(data.get("toId"));
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter a repayment amount greater than zero.");
      if (!from?.active || !to?.active || from.id === to.id) throw new Error("Choose two different active household members.");
      state.settlements.push({
        id: crypto.randomUUID(), fromId: from.id, fromName: from.name, toId: to.id, toName: to.name,
        amount, date: String(data.get("date")), method: String(data.get("method")), note: String(data.get("note")).trim()
      });
    });
  }

  function addCleaning() {
    if (!isAdmin()) return showToast("Only admins can add cleaning tasks.");
    if (!activeMembers().length) return showToast("Add an active household member before assigning a task.");
    showModal("Add a cleaning task", "WEEKLY HOUSEHOLD PLAN", `<div class="form-grid">
      <div class="form-field full"><label for="cleaning-task-title">Task</label><input id="cleaning-task-title" name="title" maxlength="70" required placeholder="e.g. Clean the kitchen"></div>
      <div class="form-field"><label for="cleaning-date">Scheduled date</label><input id="cleaning-date" name="date" type="date" value="${dateInputValue()}" required></div>
      <div class="form-field"><label for="cleaning-member">Assigned to</label><select id="cleaning-member" name="memberId" required>${optionsForMembers(state.currentUserId)}</select></div>
      <div class="form-field full"><label for="cleaning-note">Note (optional)</label><input id="cleaning-note" name="note" maxlength="70" placeholder="e.g. Include the balcony"></div>
      <label class="form-field full checkbox-field"><span><input name="repeatWeekly" type="checkbox"> Repeat every week</span><small>Marking a task done will add its next weekly occurrence.</small></label>
    </div>`, data => {
      const member = memberById(data.get("memberId"));
      if (!member?.active) throw new Error("Choose an active household member.");
      const title = String(data.get("title")).trim();
      if (!title) throw new Error("Enter a task name.");
      const id = crypto.randomUUID();
      state.cleaning.push({ id, repeatId: id, title, date: String(data.get("date")), memberId: member.id, note: String(data.get("note")).trim(), repeatWeekly: data.get("repeatWeekly") === "on", done: false });
    });
  }

  function addMember(existing) {
    if (!isAdmin()) return showToast("Only admins can manage household members.");
    const editing = Boolean(existing);
    showModal(editing ? "Update member" : "Add a member", "YOUR HOUSEHOLD", `<div class="form-grid">
      <div class="form-field full"><label for="member-name">Name</label><input id="member-name" name="name" maxlength="50" required value="${escapeHTML(existing?.name || "")}" placeholder="Enter their name"></div>
      <div class="form-field"><label for="member-role">Role</label><select id="member-role" name="role"><option ${existing?.role === "Admin" ? "selected" : ""}>Admin</option><option ${existing?.role === "Member" || !existing ? "selected" : ""}>Member</option></select></div>
      ${editing && !existing.active ? `<div class="form-field"><label for="member-active">Household access</label><select id="member-active" name="active"><option value="true">Active</option><option value="false" selected>Inactive</option></select></div>` : ""}
    </div>${editing ? `<div class="form-field"><button class="button cancel-button" type="button" id="remove-member">${existing.active ? "Remove from household" : "Delete member permanently"}</button><p class="form-hint">Past expense and repayment records stay in your history.</p></div>` : ""}`, data => {
      const name = String(data.get("name")).trim();
      if (!name) throw new Error("Enter the member's name.");
      const role = String(data.get("role"));
      if (!["Admin", "Member"].includes(role)) throw new Error("Choose a valid household role.");
      const active = data.has("active") ? data.get("active") === "true" : true;
      if (editing) {
        if (existing.role === "Admin" && existing.active && (role !== "Admin" || !active) && state.members.filter(item => item.active && item.role === "Admin" && item.id !== existing.id).length === 0) throw new Error("Keep at least one active admin in the household.");
        existing.name = name;
        existing.role = role;
        existing.active = active;
      } else {
        state.members.push({ id: crypto.randomUUID(), name, role, active: true, color: palette[state.members.length % palette.length], createdAt: dateInputValue() });
      }
    });
    if (editing && existing.active) {
      $("#remove-member").addEventListener("click", async () => {
        if (existing.role === "Admin" && state.members.filter(item => item.active && item.role === "Admin").length <= 1) {
          $("#form-error").textContent = "Keep at least one active admin in the household.";
          $("#form-error").classList.add("visible");
          return;
        }
        if (!window.confirm(`Remove ${existing.name} from the active household? Their past records will be kept.`)) return;
        existing.active = false;
        if (await saveState()) { closeModal(); render(); showToast("Member moved to inactive household history."); }
      });
    } else if (editing) {
      $("#remove-member").addEventListener("click", async () => {
        if (!window.confirm(`Permanently delete ${existing.name} and their references from this browser?`)) return;
        state.members = state.members.filter(member => member.id !== existing.id);
        state.expenses.forEach(expense => { expense.shares = expense.shares.filter(share => share.memberId !== existing.id); });
        state.settlements = state.settlements.filter(item => item.fromId !== existing.id && item.toId !== existing.id);
        state.cleaning = state.cleaning.filter(item => item.memberId !== existing.id);
        if (await saveState()) { closeModal(); render(); showToast("Member and their linked records were deleted."); }
      });
    }
  }

  function shareWhatsApp(id) {
    const task = state.cleaning.find(item => item.id === id);
    if (!task) return;
    const member = memberById(task.memberId);
    const text = `Hi${member ? ` ${member.name}` : ""}! Friendly HomeMate reminder: ${task.title} is scheduled for ${dateLabel(task.date)}. Thanks for helping out at ${state.householdName || "Maple House"}!`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }

  $("#login-username").addEventListener("change", () => {
    setLoginError("");
    $("#admin-pin").value = "";
    $("#admin-pin-confirm").value = "";
    renderAdminPinFields();
  });
  $("#username-login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#username-login-button");
    button.disabled = true;
    const selected = memberById($("#login-username").value);
    try {
      if (!selected?.active) {
        showToast("Choose an active username.");
        return;
      }

      setLoginError("");
      if (selected.role === "Admin") {
        const pin = $("#admin-pin").value;
        if (!/^\d{4}$/.test(pin)) {
          setLoginError("Enter a 4-digit Admin PIN.");
          return;
        }
        try {
          const verifier = readAdminPinVerifier();
          if (verifier) {
            if (!(await verifyAdminPin(pin, verifier))) {
              $("#admin-pin").value = "";
              setLoginError("Incorrect Admin PIN.");
              $("#admin-pin").focus();
              return;
            }
          } else {
            if (pin !== $("#admin-pin-confirm").value) {
              $("#admin-pin").value = "";
              $("#admin-pin-confirm").value = "";
              setLoginError("The PIN entries do not match.");
              $("#admin-pin").focus();
              return;
            }
            await saveAdminPin(pin);
          }
        } catch (error) {
          console.error("Could not verify the local Admin PIN.", error);
          $("#admin-pin").value = "";
          $("#admin-pin-confirm").value = "";
          setLoginError(error.message || "Could not verify the Admin PIN.");
          return;
        }
      }
      $("#admin-pin").value = "";
      $("#admin-pin-confirm").value = "";
      state.currentUserId = selected.id;
      signedIn = true;
      render();
    } finally {
      if (!signedIn) button.disabled = false;
    }
  });
  $("#switch-account").addEventListener("click", async () => {
    $("#switch-account").blur();
    signedIn = false;
    $("#admin-pin").value = "";
    $("#admin-pin-confirm").value = "";
    render();
    $("#login-username").focus();
  });

  document.addEventListener("click", async event => {
    const target = event.target.closest("[data-page], [data-action]");
    if (!target) return;
    if (target.dataset.page) {
      event.preventDefault();
      navigate(target.dataset.page);
      return;
    }
    switch (target.dataset.action) {
      case "new-expense": addExpense(); break;
      case "new-settlement": addSettlement(); break;
      case "new-cleaning": addCleaning(); break;
      case "new-member": addMember(); break;
      case "edit-member": addMember(memberById(target.dataset.id)); break;
      case "toggle-cleaning": {
        const task = state.cleaning.find(item => item.id === target.dataset.id);
        if (task && !(task.done && task.repeatWeekly)) {
          task.done = !task.done;
          if (task.done && task.repeatWeekly) {
            const repeatId = task.repeatId || task.id;
            const hasNext = state.cleaning.some(item => (item.repeatId || item.id) === repeatId && item.date > task.date);
            if (!hasNext) {
              const nextDate = new Date(`${task.date}T12:00:00`);
              do { nextDate.setDate(nextDate.getDate() + 7); } while (dateInputValue(nextDate) <= dateInputValue());
              state.cleaning.push({ ...task, id: crypto.randomUUID(), repeatId, date: dateInputValue(nextDate), done: false });
            }
          }
          if (await saveState()) render();
        }
        break;
      }
      case "delete-cleaning": {
        if (!isAdmin()) { showToast("Only admins can remove cleaning tasks."); break; }
        const task = state.cleaning.find(item => item.id === target.dataset.id);
        if (task && window.confirm(`Delete the cleaning task “${task.title}”?`)) {
          state.cleaning = state.cleaning.filter(item => item.id !== task.id);
          if (await saveState()) { render(); showToast("Cleaning task deleted."); }
        }
        break;
      }
      case "whatsapp": shareWhatsApp(target.dataset.id); break;
    }
  });

  $("#close-modal").addEventListener("click", closeModal);
  $("#modal-backdrop").addEventListener("click", event => { if (event.target.id === "modal-backdrop") closeModal(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && !$("#modal-backdrop").hidden) closeModal(); });
  $("#expense-filter").value = monthInputValue(monthNow);
  $("#report-month").value = monthInputValue(monthNow);
  $("#expense-filter").addEventListener("change", renderExpenses);
  $("#report-month").addEventListener("change", renderReports);
  $("#mobile-menu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
  render();
})();
