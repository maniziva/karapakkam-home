(() => {
  "use strict";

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
  const DEVICE_PIN_KEY = "homemate-device-pin-v1";
  const seedState = () => ({
    version: 1,
    householdName: "Chennai Home",
    houseDetails: {
      address: "3/125, Veerapandiya Kattabomman Street, Karapakkam, Chennai - 600097",
      mapLink: "https://maps.app.goo.gl/JXA6Vo6QSeEC7jZk9",
      ownerName: "Karthi",
      ownerPhone: "8098606357",
      ownerPhoto: "",
      monthlyRent: 19000,
      advanceAmount: 35000,
      ebConsumerNumber: "061831101",
      ebBillingDetails: "Every 2 months",
      billDetails: ""
    },
    currentUserId: "member-1",
    members: names.map((name, index) => ({
      id: `member-${index + 1}`, name, role: index < 2 ? "Admin" : "Member",
      active: true, color: palette[index % palette.length], createdAt: dateInputValue()
    })),
    expenses: [],
    settlements: [],
    cleaning: []
  });
  let state = seedState();
  state.houseDetails = { ...seedState().houseDetails, ...(state.houseDetails || {}) };
  let lastSavedState = JSON.stringify(state);
  let signedIn = false;
  let devicePinMode = null;
  let supabaseUserId = null;
  const recoveryRedirect = window.location.hash.includes("type=recovery") ||
    window.location.search.includes("type=recovery");
  let recoveryMode = recoveryRedirect;
  let supabaseHouseholdId = null;
  const supabaseConfig = window.HOMEMATE_SUPABASE_CONFIG;
  const supabaseClient = supabaseConfig?.url && supabaseConfig?.publishableKey
    ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.publishableKey)
    : null;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const currency = amount => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(amount) || 0);
  const preciseCurrency = amount => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(amount) || 0);
  const resizeImage = file => new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith("image/")) return resolve("");
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected photo."));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("The selected photo could not be opened."));
      image.onload = () => {
        const maxSize = 360;
        const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  const toPaise = amount => Math.round(Number(amount) * 100);
  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const bytesToHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const hexToBytes = hex => Uint8Array.from(hex.match(/.{2}/g) || [], pair => Number.parseInt(pair, 16));
  const deriveDevicePinHash = async (pin, salt) => {
    if (!globalThis.crypto?.subtle) throw new Error("This browser cannot securely set a device PIN.");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, key, 256);
    return bytesToHex(new Uint8Array(bits));
  };
  const readDevicePinVerifier = userId => {
    if (!userId) return null;
    const saved = localStorage.getItem(`${DEVICE_PIN_KEY}:${userId}`);
    if (!saved) return null;
    const verifier = JSON.parse(saved);
    if (!/^[a-f0-9]{32}$/.test(verifier?.salt || "") || !/^[a-f0-9]{64}$/.test(verifier?.hash || "")) {
      throw new Error("The saved device PIN is invalid. Sign in with email and password to set it again.");
    }
    return verifier;
  };
  const memberById = id => state.members.find(member => member.id === id);
  const activeMembers = () => state.members.filter(member => member.active);
  const currentUser = () => memberById(state.currentUserId);
  const isAdmin = () => signedIn && currentUser()?.active === true && currentUser()?.role === "Admin";
  const initials = name => String(name || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
  const memberAvatar = member => member.photo
    ? `<span class="avatar photo-avatar"><img src="${escapeHTML(member.photo)}" alt="${escapeHTML(member.name)}"></span>`
    : `<span class="avatar" style="background:${escapeHTML(member.color || palette[0])};color:#41634a">${escapeHTML(initials(member.name))}</span>`;
  const dateLabel = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const dateDay = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short" }) : "—";
  const monthRecords = value => state.expenses.filter(expense => expense.date?.slice(0, 7) === value);

  async function loadSupabaseState() {
    if (!supabaseClient) throw new Error("Supabase is not configured.");
    const { data: household, error: householdError } = await supabaseClient
      .from("households")
      .select("*")
      .limit(1)
      .maybeSingle();
    if (householdError) throw householdError;
    if (!household) throw new Error("No household is available for this account.");
    supabaseHouseholdId = household.id;

    const [{ data: members, error: membersError }, { data: expenses, error: expensesError },
      { data: shares, error: sharesError }, { data: settlements, error: settlementsError },
      { data: cleaning, error: cleaningError }] = await Promise.all([
      supabaseClient.from("members").select("*").eq("household_id", household.id).order("created_at"),
      supabaseClient.from("expenses").select("*").eq("household_id", household.id).order("expense_date", { ascending: false }),
      supabaseClient.from("expense_shares").select("*"),
      supabaseClient.from("settlements").select("*").eq("household_id", household.id).order("payment_date", { ascending: false }),
      supabaseClient.from("cleaning_tasks").select("*").eq("household_id", household.id).order("scheduled_on")
    ]);
    if (membersError) throw membersError;
    if (expensesError) throw expensesError;
    if (sharesError) throw sharesError;
    if (settlementsError) throw settlementsError;
    if (cleaningError) throw cleaningError;

    const mappedMembers = (members || []).map((member, index) => ({
      id: member.id,
      name: member.name,
      role: member.role === "admin" ? "Admin" : "Member",
      active: member.active,
      color: member.color || palette[index % palette.length],
      photo: member.photo || "",
      userId: member.user_id || "",
      createdAt: member.created_at?.slice(0, 10) || dateInputValue()
    }));
    const shareRows = shares || [];
    const expenseRows = (expenses || []).map(expense => ({
      id: expense.id,
      paidById: expense.paid_by_member_id,
      title: expense.title,
      category: expense.category,
      amount: Number(expense.amount),
      date: expense.expense_date,
      method: expense.payment_method,
      receiptPath: expense.receipt_path,
      shares: shareRows.filter(share => share.expense_id === expense.id).map(share => ({
        memberId: share.member_id,
        name: share.member_name,
        amount: Number(share.amount)
      }))
    }));

    state = {
      version: 1,
      householdName: household.name || "Chennai Home",
      houseDetails: {
        address: household.address || "",
        mapLink: household.map_link || "",
        ownerName: household.owner_name || "",
        ownerPhone: household.owner_phone || "",
        ownerPhoto: household.owner_photo || "",
        monthlyRent: Number(household.monthly_rent || 0),
        advanceAmount: Number(household.advance_amount || 0),
        ebConsumerNumber: household.eb_consumer_number || "",
        ebBillingDetails: household.eb_billing_details || "",
        billDetails: household.bill_details || ""
      },
      currentUserId: "",
      members: mappedMembers,
      expenses: expenseRows,
      settlements: (settlements || []).map(payment => ({
        id: payment.id,
        fromId: payment.from_member_id,
        toId: payment.to_member_id,
        amount: Number(payment.amount),
        date: payment.payment_date,
        method: payment.payment_method,
        note: payment.note || ""
      })),
      cleaning: (cleaning || []).map(task => ({
        id: task.id,
        repeatId: task.series_id,
        title: task.title,
        note: task.note || "",
        date: task.scheduled_on,
        memberId: task.assigned_member_id,
        repeatWeekly: task.repeat_weekly,
        done: Boolean(task.completed_at)
      }))
    };
    const { data: authData } = await supabaseClient.auth.getUser();
    supabaseUserId = authData.user?.id || null;
    $("#login-email").value = authData.user?.email || "";
    const currentMember = mappedMembers.find(member => member.userId === authData.user?.id);
    state.currentUserId = currentMember?.id || mappedMembers[0]?.id || "";
  }

  async function saveState() {
    if (!supabaseClient || !supabaseHouseholdId) {
      showToast("Sign in to save household data.");
      return false;
    }
    try {
      const previous = JSON.parse(lastSavedState);
      const details = state.houseDetails;

      const { error: householdError } = await supabaseClient
        .from("households")
        .update({
          name: state.householdName,
          address: details.address,
          map_link: details.mapLink,
          owner_name: details.ownerName,
          owner_phone: details.ownerPhone,
          owner_photo: details.ownerPhoto,
          monthly_rent: details.monthlyRent,
          advance_amount: details.advanceAmount,
          eb_consumer_number: details.ebConsumerNumber,
          eb_billing_details: details.ebBillingDetails,
          bill_details: details.billDetails
        })
        .eq("id", supabaseHouseholdId);
      if (householdError) throw householdError;

      for (const member of state.members) {
        const payload = { name: member.name, role: member.role.toLowerCase(), active: member.active, photo: member.photo || null, color: member.color || null };
        const oldMember = previous.members.find(item => item.id === member.id);
        if (oldMember) {
          const { error } = await supabaseClient.from("members").update(payload).eq("id", member.id);
          if (error) throw error;
        } else {
          const { error } = await supabaseClient.from("members").insert({
            id: member.id,
            household_id: supabaseHouseholdId,
            user_id: null,
            ...payload
          });
          if (error) throw error;
        }
      }
      const removedMemberIds = previous.members.filter(item => !state.members.some(member => member.id === item.id)).map(item => item.id);
      if (removedMemberIds.length) {
        const { error } = await supabaseClient.from("members").delete().in("id", removedMemberIds);
        if (error) throw error;
      }

      for (const expense of state.expenses) {
        if (previous.expenses.some(item => item.id === expense.id)) continue;
        const { error } = await supabaseClient.rpc("create_shared_expense", {
          p_household_id: supabaseHouseholdId,
          p_paid_by_member_id: expense.paidById,
          p_title: expense.title,
          p_category: expense.category,
          p_amount: expense.amount,
          p_expense_date: expense.date,
          p_payment_method: expense.method,
          p_receipt_path: null,
          p_expense_id: expense.id
        });
        if (error) throw error;
      }

      for (const payment of state.settlements) {
        if (previous.settlements.some(item => item.id === payment.id)) continue;
        const { data: authData } = await supabaseClient.auth.getUser();
        const { error } = await supabaseClient.from("settlements").insert({
          id: payment.id,
          household_id: supabaseHouseholdId,
          from_member_id: payment.fromId,
          to_member_id: payment.toId,
          amount: payment.amount,
          payment_date: payment.date,
          payment_method: payment.method,
          note: payment.note || null,
          recorded_by: authData.user.id
        });
        if (error) throw error;
      }

      for (const task of state.cleaning) {
        const oldTask = previous.cleaning.find(item => item.id === task.id);
        const payload = {
          household_id: supabaseHouseholdId,
          title: task.title,
          note: task.note || null,
          scheduled_on: task.date,
          assigned_member_id: task.memberId,
          repeat_weekly: Boolean(task.repeatWeekly),
          completed_at: task.done ? new Date().toISOString() : null
        };
        if (!oldTask) {
          const { data: authData } = await supabaseClient.auth.getUser();
          const { error } = await supabaseClient.from("cleaning_tasks").insert({
            id: task.id,
            series_id: task.repeatId || task.id,
            created_by: authData.user.id,
            ...payload
          });
          if (error) throw error;
        } else if (JSON.stringify(oldTask) !== JSON.stringify(task)) {
          if (task.done && !oldTask.done) {
            const { error } = await supabaseClient.rpc("mark_cleaning_task_done", { p_task_id: task.id });
            if (error) throw error;
          } else {
            const { error } = await supabaseClient.from("cleaning_tasks").update(payload).eq("id", task.id);
            if (error) throw error;
          }
        }
      }
      const removedTaskIds = previous.cleaning.filter(item => !state.cleaning.some(task => task.id === item.id)).map(item => item.id);
      if (removedTaskIds.length) {
        const { error } = await supabaseClient.from("cleaning_tasks").delete().in("id", removedTaskIds);
        if (error) throw error;
      }

      await loadSupabaseState();
      lastSavedState = JSON.stringify(state);
      return true;
    } catch (error) {
      console.error("Could not save HomeMate household data.", error);
      state = JSON.parse(lastSavedState);
      showToast(error.message || "Couldn't save to Supabase.");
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
    const balancesPaise = Object.fromEntries(state.members.map(member => [member.id, 0]));
    state.expenses.forEach(expense => {
      const shares = Array.isArray(expense.shares) ? expense.shares : [];
      const totalPaise = toPaise(expense.amount);
      const baseSharePaise = shares.length ? Math.floor(totalPaise / shares.length) : 0;
      const extraSharePaise = shares.length ? totalPaise % shares.length : 0;
      shares.forEach((person, index) => {
        const sharePaise = baseSharePaise + (index < extraSharePaise ? 1 : 0);
        balancesPaise[person.memberId] = (balancesPaise[person.memberId] || 0) - sharePaise;
      });
      if (expense.paidById) balancesPaise[expense.paidById] = (balancesPaise[expense.paidById] || 0) + totalPaise;
    });
    state.settlements.forEach(payment => {
      balancesPaise[payment.fromId] = (balancesPaise[payment.fromId] || 0) + toPaise(payment.amount);
      balancesPaise[payment.toId] = (balancesPaise[payment.toId] || 0) - toPaise(payment.amount);
    });
    return Object.fromEntries(Object.entries(balancesPaise).map(([memberId, amount]) => [memberId, amount / 100]));
  }

  function suggestedSettlements(balances) {
    const debtors = activeMembers()
      .map(member => ({ member, remainingPaise: -toPaise(balances[member.id] || 0) }))
      .filter(item => item.remainingPaise > 50)
      .sort((a, b) => b.remainingPaise - a.remainingPaise);
    const creditors = activeMembers()
      .map(member => ({ member, remainingPaise: toPaise(balances[member.id] || 0) }))
      .filter(item => item.remainingPaise > 50)
      .sort((a, b) => b.remainingPaise - a.remainingPaise);
    const suggestions = [];
    let debtorIndex = 0;
    let creditorIndex = 0;

    while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
      const debtor = debtors[debtorIndex];
      const creditor = creditors[creditorIndex];
      const amountPaise = Math.min(debtor.remainingPaise, creditor.remainingPaise);
      if (amountPaise > 0) {
        suggestions.push({ fromId: debtor.member.id, toId: creditor.member.id, amountPaise });
      }
      debtor.remainingPaise -= amountPaise;
      creditor.remainingPaise -= amountPaise;
      if (!debtor.remainingPaise) debtorIndex += 1;
      if (!creditor.remainingPaise) creditorIndex += 1;
    }
    return suggestions;
  }

  function render() {
    renderDashboard();
    renderExpenses();
    renderCleaning();
    renderReports();
    renderMembers();
    renderHouseDetails();
    renderAccess();
    $("#expense-nav-count").textContent = state.expenses.length;
    $("#member-nav-count").textContent = activeMembers().length;
    $("#home-member-count").textContent = `${activeMembers().length} members`;
    const householdName = state.householdName || "Chennai Home";
    $("#household-name").textContent = householdName;
    $("#breadcrumb-household").textContent = householdName;
    $("#today-label").textContent = new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
    $("#welcome-date").textContent = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }).toUpperCase();
    $("#footer-year").textContent = new Date().getFullYear();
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
    const settlementPlan = $("#settlement-plan-panel");
    const youOwe = currentBalance < -0.5;
    const youAreOwed = currentBalance > 0.5;
    $("#settlement-plan-title").textContent = youOwe ? "Who to pay" : "Who owes you";
    $("#settlement-plan-description").textContent = youOwe
      ? "Suggested payments based on household balances"
      : "Members who should pay you based on household balances";
    const relevantPayments = suggestedSettlements(balances).filter(payment =>
      youOwe ? payment.fromId === state.currentUserId : payment.toId === state.currentUserId
    );
    settlementPlan.hidden = !youOwe && !youAreOwed;
    $("#balance-payees").innerHTML = relevantPayments.length
      ? relevantPayments.map(payment => {
        const otherMemberId = youOwe ? payment.toId : payment.fromId;
        const otherMember = memberById(otherMemberId);
        const amount = preciseCurrency(payment.amountPaise / 100);
        const direction = youOwe
          ? `Pay <strong>${escapeHTML(otherMember?.name || "Household member")}</strong> <strong>${amount}</strong>`
          : `<strong>${escapeHTML(otherMember?.name || "Household member")}</strong> owes you <strong>${amount}</strong>`;
        return `<div class="settlement-suggestion"><span>${direction}</span><button class="button button-secondary" data-action="record-suggested-settlement" data-from-id="${escapeHTML(payment.fromId)}" data-to-id="${escapeHTML(payment.toId)}" data-amount="${payment.amountPaise / 100}">${youOwe ? "Record payment" : "Record received"}</button></div>`;
      }).join("")
      : `<p class="settlement-plan-empty">No active member could be matched to this balance. Check member balances for inactive profiles.</p>`;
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
      return `<div class="schedule-row"><span class="schedule-date">${d.toLocaleDateString("en-IN", { month: "short" })}<strong>${d.getDate()}</strong></span><span class="schedule-task"><strong>${escapeHTML(task.title)}</strong><small>${dateDay(task.date)}${task.repeatWeekly ? " · Weekly" : ""}${task.note ? ` · ${escapeHTML(task.note)}` : ""}</small></span><span class="schedule-assignee">${member ? memberAvatar(member) : `<span class="avatar">?</span>`}<span><strong>${escapeHTML(member?.name || "Former member")}</strong><small>${escapeHTML(member?.role || "")}</small></span></span><span class="schedule-actions"><button class="task-status ${task.done ? "done" : ""}" ${task.done && task.repeatWeekly ? "disabled" : ""} data-action="toggle-cleaning" data-id="${escapeHTML(task.id)}">${task.done ? "Done ✓" : "Mark done"}</button><button class="icon-action admin-only" data-action="edit-cleaning" data-id="${escapeHTML(task.id)}" aria-label="Edit ${escapeHTML(task.title)}">✎</button><button class="icon-action whatsapp" data-action="whatsapp" data-id="${escapeHTML(task.id)}" aria-label="Share WhatsApp reminder">WA</button><button class="icon-action admin-only" data-action="delete-cleaning" data-id="${escapeHTML(task.id)}" aria-label="Delete cleaning task">×</button></span></div>`;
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

  function renderHouseDetails() {
    const details = state.houseDetails;
    $("#house-details-address").textContent = details.address;
    $("#house-details-map-link").href = details.mapLink;
    $("#house-details-owner").textContent = details.ownerName;
    $("#house-details-owner-phone").textContent = details.ownerPhone;
    $("#house-details-owner-phone").href = `tel:${details.ownerPhone}`;
    const ownerPhoto = $("#house-details-owner-photo");
    const ownerPhotoEmpty = $("#house-details-owner-photo-empty");
    ownerPhoto.hidden = !details.ownerPhoto;
    ownerPhotoEmpty.hidden = Boolean(details.ownerPhoto);
    if (details.ownerPhoto) ownerPhoto.src = details.ownerPhoto;
    const ownerPhotoInput = $("#house-details-owner-photo-input");
    ownerPhotoInput.onchange = async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        details.ownerPhoto = await resizeImage(file);
        if (await saveState()) { render(); showToast("House owner photo updated."); }
        else details.ownerPhoto = "";
      } catch (error) {
        showToast(error.message);
      } finally {
        event.target.value = "";
      }
    };
    $("#house-details-rent").textContent = currency(details.monthlyRent);
    $("#house-details-advance").textContent = currency(details.advanceAmount);
    $("#house-details-eb-number").textContent = details.ebConsumerNumber;
    $("#house-details-eb-billing").textContent = details.ebBillingDetails || "Not provided";
    $("#house-details-bills").textContent = details.billDetails || "Not provided";
  }

  const pageNames = { dashboard: "Overview", expenses: "Expenses", cleaning: "Cleaning schedule", reports: "Monthly reports", "house-details": "Chennai Home details", members: "Members" };
  function navigate(page) {
    if (!pageNames[page]) return;
    $$(".page").forEach(element => element.classList.toggle("active", element.id === `page-${page}`));
    $$(".nav-item[data-page]").forEach(element => element.classList.toggle("active", element.dataset.page === page));
    $("#breadcrumb-page").textContent = pageNames[page];
    $("#sidebar").classList.remove("open");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showModal(title, eyebrow, fields, onSubmit, { persist = true, successMessage = "All set. Your household has been updated." } = {}) {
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
        if (!persist || await saveState()) {
          closeModal();
          render();
          showToast(successMessage);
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
      const totalPaise = toPaise(amount);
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

  function addSettlement(prefill = {}) {
    const members = activeMembers();
    if (members.length < 2) return showToast("You need at least two active members to record a repayment.");
    const fromId = members.some(member => member.id === prefill.fromId) ? prefill.fromId : state.currentUserId;
    const toId = members.some(member => member.id === prefill.toId && member.id !== fromId)
      ? prefill.toId
      : members.find(member => member.id !== fromId)?.id || "";
    showModal("Record a repayment", "CASH OR UPI · MANUAL ENTRY", `<div class="form-grid">
      <div class="form-field"><label for="settlement-from">Paid by</label><select id="settlement-from" name="fromId" required>${optionsForMembers(fromId)}</select></div>
      <div class="form-field"><label for="settlement-to">Paid to</label><select id="settlement-to" name="toId" required>${optionsForMembers(toId)}</select></div>
      <div class="form-field"><label for="settlement-amount">Amount (₹)</label><input id="settlement-amount" name="amount" type="number" min="0.01" max="10000000" step="0.01" required placeholder="0" value="${escapeHTML(prefill.amount ?? "")}"></div>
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

  function addCleaning(existing = null) {
    if (!isAdmin()) return showToast(existing ? "Only admins can update cleaning tasks." : "Only admins can add cleaning tasks.");
    if (!activeMembers().length) return showToast("Add an active household member before assigning a task.");
    const assignedMember = existing ? memberById(existing.memberId) : null;
    const memberOptions = assignedMember && !assignedMember.active
      ? `<option value="${escapeHTML(assignedMember.id)}" selected>${escapeHTML(assignedMember.name)} (inactive)</option>${optionsForMembers()}`
      : optionsForMembers(existing?.memberId || state.currentUserId);
    showModal(existing ? "Update cleaning task" : "Add a cleaning task", "WEEKLY HOUSEHOLD PLAN", `<div class="form-grid">
      <div class="form-field full"><label for="cleaning-task-title">Task</label><input id="cleaning-task-title" name="title" maxlength="70" required placeholder="e.g. Clean the kitchen" value="${escapeHTML(existing?.title || "")}"></div>
      <div class="form-field"><label for="cleaning-date">Scheduled date</label><input id="cleaning-date" name="date" type="date" value="${escapeHTML(existing?.date || dateInputValue())}" required></div>
      <div class="form-field"><label for="cleaning-member">Assigned to</label><select id="cleaning-member" name="memberId" required>${memberOptions}</select></div>
      <div class="form-field full"><label for="cleaning-note">Note (optional)</label><input id="cleaning-note" name="note" maxlength="70" placeholder="e.g. Include the balcony" value="${escapeHTML(existing?.note || "")}"></div>
      <label class="form-field full checkbox-field"><span><input name="repeatWeekly" type="checkbox" ${existing?.repeatWeekly ? "checked" : ""}> Repeat every week</span><small>Marking a task done will add its next weekly occurrence.</small></label>
      ${existing?.repeatWeekly ? `<div class="form-field full"><p class="form-hint">Changes apply to this scheduled occurrence only; other queued weekly tasks are unchanged.</p></div>` : ""}
    </div>`, data => {
      const member = memberById(data.get("memberId"));
      if (!member || (!member.active && member.id !== existing?.memberId)) throw new Error("Choose an active household member.");
      const title = String(data.get("title")).trim();
      if (!title) throw new Error("Enter a task name.");
      const updates = { title, date: String(data.get("date")), memberId: member.id, note: String(data.get("note")).trim(), repeatWeekly: data.get("repeatWeekly") === "on" };
      if (existing) Object.assign(existing, updates);
      else {
        const id = crypto.randomUUID();
        state.cleaning.push({ id, repeatId: id, ...updates, done: false });
      }
    });
  }

  function addMember(existing) {
    if (!isAdmin()) return showToast("Only admins can manage household members.");
    const editing = Boolean(existing);
    showModal(editing ? "Update member" : "Add a member", "YOUR HOUSEHOLD", `<div class="form-grid">
      <div class="form-field full"><label for="member-name">Name</label><input id="member-name" name="name" maxlength="50" required value="${escapeHTML(existing?.name || "")}" placeholder="Enter their name"></div>
      <div class="form-field"><label for="member-role">Role</label><select id="member-role" name="role"><option ${existing?.role === "Admin" ? "selected" : ""}>Admin</option><option ${existing?.role === "Member" || !existing ? "selected" : ""}>Member</option></select></div>
      <div class="form-field full"><label for="member-photo">Photo</label><input id="member-photo" name="photo" type="file" accept="image/*"><small class="form-hint">${editing && existing.photo ? "Choose a new photo to replace the current one." : "Optional portrait photo."}</small></div>
      ${editing && !existing.active ? `<div class="form-field"><label for="member-active">Household access</label><select id="member-active" name="active"><option value="true">Active</option><option value="false" selected>Inactive</option></select></div>` : ""}
    </div>${editing ? `<div class="form-field"><button class="button cancel-button" type="button" id="remove-member">${existing.active ? "Remove from household" : "Delete member permanently"}</button><p class="form-hint">Past expense and repayment records stay in your history.</p></div>` : ""}`, async data => {
      const name = String(data.get("name")).trim();
      if (!name) throw new Error("Enter the member's name.");
      const photo = await resizeImage(data.get("photo"));
      const role = String(data.get("role"));
      if (!["Admin", "Member"].includes(role)) throw new Error("Choose a valid household role.");
      const active = data.has("active") ? data.get("active") === "true" : true;
      if (editing) {
        if (existing.role === "Admin" && existing.active && (role !== "Admin" || !active) && state.members.filter(item => item.active && item.role === "Admin" && item.id !== existing.id).length === 0) throw new Error("Keep at least one active admin in the household.");
        existing.name = name;
        existing.role = role;
        existing.active = active;
        if (photo) existing.photo = photo;
      } else {
        state.members.push({ id: crypto.randomUUID(), name, role, active: true, color: palette[state.members.length % palette.length], photo: photo || "", createdAt: dateInputValue() });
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
    const text = `Hi${member ? ` ${member.name}` : ""}! Friendly HomeMate reminder: ${task.title} is scheduled for ${dateLabel(task.date)}. Thanks for helping out at ${state.householdName || "Chennai Home"}!`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }

  function changePassword() {
    if (!signedIn || !supabaseClient) {
      showToast("Sign in to change your password.");
      return;
    }
    showModal("Change password", "SECURE ACCOUNT", `<div class="form-grid">
      <div class="form-field full"><label for="new-password">New password</label><input id="new-password" name="password" type="password" autocomplete="new-password" minlength="8" required></div>
      <div class="form-field full"><label for="confirm-new-password">Confirm new password</label><input id="confirm-new-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" required></div>
      <p class="form-hint full">Choose at least 8 characters. Your password is managed securely by Supabase.</p>
    </div>`, async data => {
      const password = String(data.get("password"));
      if (password.length < 8) throw new Error("Use a password with at least 8 characters.");
      if (password !== data.get("confirmPassword")) throw new Error("The passwords do not match.");
      const { error } = await supabaseClient.auth.updateUser({ password });
      if (error) throw error;
    }, { persist: false, successMessage: "Password updated." });
  }

  function enterDevicePinMode(mode) {
    devicePinMode = mode;
    signedIn = false;
    $("#login-screen").hidden = false;
    $("#app-shell").classList.add("app-hidden");
    $("#app-shell").setAttribute("aria-hidden", "true");
    $("#login-email-label").hidden = true;
    $("#login-email").disabled = true;
    $("#login-email").required = false;
    $("#login-password-label").hidden = true;
    $("#login-password").disabled = true;
    $("#login-password").required = false;
    $("#password-confirm-wrap").hidden = true;
    $("#login-password-confirm").disabled = true;
    $("#device-pin-unlock").hidden = mode !== "unlock";
    $("#device-pin").disabled = mode !== "unlock";
    $("#device-pin").required = mode === "unlock";
    $("#device-pin-setup").hidden = mode !== "setup";
    $("#device-pin-new").disabled = mode !== "setup";
    $("#device-pin-new").required = mode === "setup";
    $("#device-pin-confirm").disabled = mode !== "setup";
    $("#device-pin-confirm").required = mode === "setup";
    $("#device-pin").value = "";
    $("#device-pin-new").value = "";
    $("#device-pin-confirm").value = "";
    $("#forgot-password").hidden = true;
    $("#use-email-login").hidden = false;
    $("#username-login-button").textContent = mode === "setup" ? "Save PIN" : "Unlock";
    $("#login-description").textContent = mode === "setup"
      ? "Create a six-digit PIN for quick access on this device."
      : "Enter your device PIN to unlock your signed-in account.";
    setLoginError("");
    (mode === "setup" ? $("#device-pin-new") : $("#device-pin")).focus();
  }

  function exitDevicePinMode() {
    devicePinMode = null;
    $("#login-email-label").hidden = false;
    $("#login-email").disabled = false;
    $("#login-email").required = true;
    $("#login-password-label").hidden = false;
    $("#login-password").disabled = false;
    $("#login-password").required = true;
    $("#device-pin-unlock").hidden = true;
    $("#device-pin").disabled = true;
    $("#device-pin").required = false;
    $("#device-pin-setup").hidden = true;
    $("#device-pin-new").disabled = true;
    $("#device-pin-new").required = false;
    $("#device-pin-confirm").disabled = true;
    $("#device-pin-confirm").required = false;
    $("#use-email-login").hidden = true;
    $("#forgot-password").hidden = false;
    $("#username-login-button").textContent = "Sign in";
    $("#login-description").textContent = "Sign in with the email and password created for your household account.";
  }

  $("#username-login-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#username-login-button");
    button.disabled = true;
    try {
      setLoginError("");
      if (!supabaseClient) throw new Error("Supabase is not configured.");
      if (devicePinMode) {
        if (devicePinMode === "setup") {
          const pin = $("#device-pin-new").value;
          if (!/^\d{6}$/.test(pin)) throw new Error("Enter a six-digit PIN.");
          if (pin !== $("#device-pin-confirm").value) throw new Error("The PIN entries do not match.");
          if (!supabaseUserId) throw new Error("Sign in again before setting a device PIN.");
          const salt = crypto.getRandomValues(new Uint8Array(16));
          const verifier = { salt: bytesToHex(salt), hash: await deriveDevicePinHash(pin, salt) };
          localStorage.setItem(`${DEVICE_PIN_KEY}:${supabaseUserId}`, JSON.stringify(verifier));
        } else {
          const verifier = readDevicePinVerifier(supabaseUserId);
          if (!verifier) throw new Error("No device PIN is set. Use email and password to sign in.");
          const actual = await deriveDevicePinHash($("#device-pin").value, hexToBytes(verifier.salt));
          if (actual !== verifier.hash) throw new Error("Incorrect device PIN.");
        }
        exitDevicePinMode();
        signedIn = true;
        $("#device-pin").value = "";
        $("#device-pin-new").value = "";
        $("#device-pin-confirm").value = "";
        render();
        return;
      }
      const email = $("#login-email").value.trim();
      const password = $("#login-password").value;
      if (recoveryMode) {
        const confirmation = $("#login-password-confirm").value;
        if (password.length < 6) throw new Error("Use a password with at least 6 characters.");
        if (password !== confirmation) throw new Error("The passwords do not match.");
        const { error } = await supabaseClient.auth.updateUser({ password });
        if (error) throw error;
        await supabaseClient.auth.signOut();
        recoveryMode = false;
        $("#password-confirm-wrap").hidden = true;
        $("#login-password-confirm").disabled = true;
        $("#login-email").disabled = false;
        $("#login-email").required = true;
        $("#login-email").value = email;
        $("#login-password").value = "";
        $("#login-password-confirm").value = "";
        $("#login-password").autocomplete = "current-password";
        $("#username-login-button").textContent = "Sign in";
        $("#forgot-password").hidden = false;
        $("#login-description").textContent = "Choose your account to continue.";
        window.history.replaceState({}, document.title, window.location.pathname);
        showToast("Password updated. Sign in with the new password.");
        return;
      }
      const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await loadSupabaseState();
      const verifier = readDevicePinVerifier(supabaseUserId);
      if (!verifier) {
        $("#login-email").value = email;
        enterDevicePinMode("setup");
        return;
      }
      signedIn = true;
      render();
      $("#login-password").value = "";
    } catch (error) {
      setLoginError(error.message || "Could not sign in.");
    } finally {
      if (!signedIn) button.disabled = false;
    }
  });
  $("#forgot-password").addEventListener("click", async () => {
    const email = $("#login-email").value.trim();
    if (!email) {
      setLoginError("Enter your email address first.");
      $("#login-email").focus();
      return;
    }
    if (!supabaseClient) {
      setLoginError("Supabase is not configured.");
      return;
    }
    const redirectTo = window.location.protocol === "file:"
      ? "http://localhost:3000/index.html"
      : `${window.location.origin}${window.location.pathname}`;
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) setLoginError(error.message);
    else {
      setLoginError("");
      showToast("Password reset email sent. Check your inbox.");
    }
  });

  function enterRecoveryMode() {
    recoveryMode = true;
    signedIn = false;
    $("#login-screen").hidden = false;
    $("#app-shell").classList.add("app-hidden");
    $("#app-shell").setAttribute("aria-hidden", "true");
    $("#login-email").disabled = true;
    $("#login-email").required = false;
    $("#login-password").value = "";
    $("#login-password").autocomplete = "new-password";
    $("#password-confirm-wrap").hidden = false;
    $("#login-password-confirm").disabled = false;
    $("#login-password-confirm").required = true;
    $("#forgot-password").hidden = true;
    $("#username-login-button").textContent = "Update password";
    $("#login-description").textContent = "Enter and confirm your new password.";
  }

  if (supabaseClient) {
    supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) {
        if (devicePinMode) exitDevicePinMode();
        enterRecoveryMode();
      }
    });
  }
  $("#use-email-login").addEventListener("click", async () => {
    if (supabaseClient) await supabaseClient.auth.signOut();
    signedIn = false;
    exitDevicePinMode();
    render();
    $("#login-email").focus();
  });
  $("#switch-account").addEventListener("click", async () => {
    $("#switch-account").blur();
    if (supabaseClient) await supabaseClient.auth.signOut();
    signedIn = false;
    render();
    $("#login-email").focus();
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
      case "record-suggested-settlement": addSettlement({ fromId: target.dataset.fromId, toId: target.dataset.toId, amount: target.dataset.amount }); break;
      case "new-cleaning": addCleaning(); break;
      case "edit-cleaning": {
        const task = state.cleaning.find(item => item.id === target.dataset.id);
        if (task) addCleaning(task);
        else showToast("This cleaning task is no longer available.");
        break;
      }
      case "new-member": addMember(); break;
      case "edit-member": addMember(memberById(target.dataset.id)); break;
      case "change-password": changePassword(); break;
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
  (async () => {
    if (supabaseClient) {
      const { data: sessionData } = await supabaseClient.auth.getSession();
      if (recoveryRedirect) {
        enterRecoveryMode();
      } else if (sessionData.session && !recoveryMode) {
        try {
          await loadSupabaseState();
          lastSavedState = JSON.stringify(state);
          enterDevicePinMode(readDevicePinVerifier(supabaseUserId) ? "unlock" : "setup");
        } catch (error) {
          console.error("Could not load household from Supabase.", error);
          setLoginError(error.message || "Could not load the household.");
        }
      }
    }
    render();
  })();
})();
