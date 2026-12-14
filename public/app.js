let authMode = "login";
let authToken = false;
let demoMode = false;
let cashFlowChartInstance = null;

// Global Cache for What-If Real-time Modeling
let baseLiquidCash = 0;
let baseNetBurn = 0;
let baseMonthlyExpenses = 0;
let baseMonthlyIncome = 0;
let baseSafeToSpend = null;
let currentRecords = {
  accounts: [],
  obligations: [],
  debts: [],
  transactions: [],
};
let editingRecord = null;
let pendingCsvRows = null;
let statementParseId = 0;
let statementImportUsedOcr = false;
let convertedCsvUrl = null;
let dataModalSavedIds = { account: null, obligation: null, debt: null };
let chatHistoryEnabled = false;
let activeChatSessionId = null;
let activeChatHistory = [];
let chatHistorySessions = [];
let cashFlowCalendarData = null;
let cashFlowCalendarMonthOffset = 0;
let cashFlowCalendarSelectedDate = new Date().toISOString().slice(0, 10);
let activeRecordFilter = "all";
let simulatorInteracted = false;

let inactivityTimer = null;
const INACTIVITY_TIMEOUT_MS = 20 * 60 * 1000; // 20 Minutes in milliseconds

document.addEventListener("DOMContentLoaded", () => {
  clearLegacyLocalData();
  checkUserSession();

  // Activity events reset inactivity timer
  const activityEvents = [
    "mousemove",
    "keydown",
    "click",
    "scroll",
    "touchstart",
  ];
  activityEvents.forEach((event) => {
    window.addEventListener(event, resetInactivityTimer);
  });

  // Auth Submit
  document
    .getElementById("auth-form")
    ?.addEventListener("submit", handleAuthSubmit);

  // Onboarding Stage Submits
  document
    .getElementById("form-stage-1")
    ?.addEventListener("submit", handleStage1Submit);
  document
    .getElementById("form-stage-2")
    ?.addEventListener("submit", handleStage2Submit);
  document
    .getElementById("form-stage-3")
    ?.addEventListener("submit", handleStage3Submit);

  // Data Modal Form Submits
  document
    .getElementById("form-add-account")
    ?.addEventListener("submit", handleAddAccount);
  document
    .getElementById("form-add-obligation")
    ?.addEventListener("submit", handleAddObligation);
  document
    .getElementById("form-add-debt")
    ?.addEventListener("submit", handleAddDebt);
  document
    .getElementById("form-edit-transaction")
    ?.addEventListener("submit", handleEditTransaction);
  document
    .getElementById("csv-file-input")
    ?.addEventListener("change", handleStatementFileSelection);
  document
    .getElementById("csv-file-password")
    ?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        const selectedFile = document.getElementById("csv-file-input").files[0];
        const extension = selectedFile?.name.split(".").pop().toLowerCase();
        if (["pdf", "xls", "xlsx"].includes(extension)) {
          convertSelectedStatementToCsv();
        } else {
          previewLocalStatement();
        }
      }
    });
  [
    "csv-date-column",
    "csv-amount-column",
    "csv-description-column",
    "csv-direction",
    "csv-date-format",
  ].forEach((id) =>
    document.getElementById(id)?.addEventListener("change", renderCsvPreview),
  );

  // Chat Submit
  document
    .getElementById("chat-form")
    ?.addEventListener("submit", handleChatSubmit);

  updateExpectedDateRequirement("ob-ob-frequency", "ob-ob-expected-date");
  updateExpectedDateRequirement("ob-frequency", "ob-expected-date");
  window.addEventListener("resize", syncAssistantLayout);
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const privacyModal = document.getElementById("modal-privacy");
    if (!privacyModal.classList.contains("hidden")) {
      closePrivacyModal();
      return;
    }
    const chatPanel = document.getElementById("squeezed-chat-panel");
    if (
      window.innerWidth < 1024 &&
      chatPanel &&
      !chatPanel.classList.contains("hidden")
    ) {
      window.toggleChatDrawer();
    }
  });
});

// Auto-Logout Inactivity Logic
function startInactivityTracker() {
  if (inactivityTimer) clearTimeout(inactivityTimer);
  if (authToken) {
    inactivityTimer = setTimeout(() => {
      alert(
        "Security Alert: You have been logged out due to 20 minutes of inactivity.",
      );
      logout();
    }, INACTIVITY_TIMEOUT_MS);
  }
}

function resetInactivityTimer() {
  if (authToken) {
    startInactivityTracker();
  }
}

function updateSetupChecklist(accountCount, obligationCount) {
  const container = document.getElementById("dashboard-empty-state");
  if (!container) return;

  const hasCash = accountCount > 0;
  const hasFlow = obligationCount > 0;
  const hasSim = simulatorInteracted;

  if (hasCash && hasFlow) {
    container.classList.add("hidden");
    return;
  }

  container.classList.remove("hidden");

  const steps = [
    {
      done: hasCash,
      stepId: "checklist-step-cash",
      iconId: "checklist-icon-cash",
    },
    {
      done: hasFlow,
      stepId: "checklist-step-flow",
      iconId: "checklist-icon-flow",
    },
    {
      done: hasSim,
      stepId: "checklist-step-sim",
      iconId: "checklist-icon-sim",
    },
  ];

  let completed = 0;
  for (const step of steps) {
    if (step.done) completed += 1;
    const li = document.getElementById(step.stepId);
    const icon = document.getElementById(step.iconId);
    if (li) {
      li.classList.toggle("border-emerald-500/40", step.done);
      li.classList.toggle("bg-emerald-950/20", step.done);
      li.classList.toggle("border-slate-800", !step.done);
    }
    if (icon) {
      icon.className = step.done
        ? "fa-solid fa-circle-check text-emerald-400 mt-0.5"
        : "fa-regular fa-circle text-slate-500 mt-0.5";
    }
  }

  const label = document.getElementById("setup-progress-label");
  const bar = document.getElementById("setup-progress-bar");
  if (label) label.textContent = `${completed} of 3 complete`;
  if (bar) bar.style.width = `${Math.round((completed / 3) * 100)}%`;
}

function setRecordFilter(filter) {
  activeRecordFilter = filter;
  document.querySelectorAll(".record-filter-btn").forEach((btn) => {
    const isActive = btn.dataset.filter === filter;
    btn.className = isActive
      ? "record-filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white transition"
      : "record-filter-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300 hover:text-white transition";
  });
  renderFinancialRecords();
}

function renderCashFlowCalendar(calendar) {
  cashFlowCalendarData = calendar || {
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    events: [],
    next30Days: { income: "0.00", expenses: "0.00", net: "0.00" },
  };
  cashFlowCalendarMonthOffset = 0;
  cashFlowCalendarSelectedDate = cashFlowCalendarData.startDate;
  const range = document.getElementById("cash-flow-calendar-range");
  if (range) {
    range.textContent = cashFlowCalendarData.sample
      ? "Illustrative sample schedule · not your financial records"
      : `Expected events from ${cashFlowCalendarData.startDate} through ${cashFlowCalendarData.endDate}`;
  }
  document.getElementById("calendar-inflow-total").textContent = formatKES(
    cashFlowCalendarData.next30Days?.income,
  );
  document.getElementById("calendar-outflow-total").textContent = formatKES(
    cashFlowCalendarData.next30Days?.expenses,
  );
  const net = Number(cashFlowCalendarData.next30Days?.net || 0);
  const netElement = document.getElementById("calendar-net-total");
  netElement.textContent = `${net > 0 ? "+" : ""}${formatKES(net)}`;
  netElement.className = `mt-1 text-xs font-bold ${net > 0 ? "text-emerald-300" : net < 0 ? "text-rose-300" : "text-white"}`;
  renderCashFlowCalendarMonth();
}

function dateOnly(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function renderCashFlowCalendarMonth() {
  const grid = document.getElementById("cash-flow-calendar-grid");
  const monthLabel = document.getElementById("cash-flow-calendar-month");
  const previous = document.getElementById("calendar-previous-month");
  const next = document.getElementById("calendar-next-month");
  if (!grid || !cashFlowCalendarData) return;

  const rangeStart = new Date(`${cashFlowCalendarData.startDate}T00:00:00`);
  const rangeEnd = new Date(`${cashFlowCalendarData.endDate}T00:00:00`);
  const firstRangeMonth = new Date(
    rangeStart.getFullYear(),
    rangeStart.getMonth(),
    1,
  );
  const selectedMonth = new Date(
    firstRangeMonth.getFullYear(),
    firstRangeMonth.getMonth() + cashFlowCalendarMonthOffset,
    1,
  );
  const lastRangeMonth = new Date(
    rangeEnd.getFullYear(),
    rangeEnd.getMonth(),
    1,
  );
  const maxOffset =
    (lastRangeMonth.getFullYear() - firstRangeMonth.getFullYear()) * 12 +
    lastRangeMonth.getMonth() -
    firstRangeMonth.getMonth();
  monthLabel.textContent = selectedMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  previous.disabled = cashFlowCalendarMonthOffset <= 0;
  next.disabled = cashFlowCalendarMonthOffset >= maxOffset;
  previous.classList.toggle("opacity-40", previous.disabled);
  next.classList.toggle("opacity-40", next.disabled);
  grid.replaceChildren();

  const firstDay = new Date(
    selectedMonth.getFullYear(),
    selectedMonth.getMonth(),
    1,
  );
  const mondayFirstOffset = (firstDay.getDay() + 6) % 7;
  const monthDays = new Date(
    selectedMonth.getFullYear(),
    selectedMonth.getMonth() + 1,
    0,
  ).getDate();
  const rowCount = Math.ceil((mondayFirstOffset + monthDays) / 7);
  const today = dateOnly(new Date());
  for (let cell = 0; cell < rowCount * 7; cell += 1) {
    const day = cell - mondayFirstOffset + 1;
    const button = document.createElement("button");
    button.type = "button";
    button.className =
      "relative min-h-11 rounded-lg border border-slate-800 bg-slate-950/60 p-1 text-xs text-slate-300 disabled:cursor-default disabled:opacity-25";
    if (day < 1 || day > monthDays) {
      button.disabled = true;
      button.setAttribute("aria-hidden", "true");
      grid.appendChild(button);
      continue;
    }

    const date = dateOnly(
      new Date(selectedMonth.getFullYear(), selectedMonth.getMonth(), day),
    );
    const dateEvents = cashFlowCalendarData.events.filter(
      (event) => event.date === date,
    );
    const inRange =
      date >= cashFlowCalendarData.startDate &&
      date <= cashFlowCalendarData.endDate;
    button.disabled = !inRange;
    button.setAttribute(
      "aria-label",
      `${date}${dateEvents.length ? `, ${dateEvents.length} scheduled event${dateEvents.length === 1 ? "" : "s"}` : ""}`,
    );
    if (date === today) {
      button.classList.add("border-indigo-400", "text-white");
    }
    if (date === cashFlowCalendarSelectedDate) {
      button.classList.add("bg-indigo-600/30", "ring-1", "ring-indigo-400");
    }
    const dayNumber = document.createElement("span");
    dayNumber.textContent = String(day);
    button.appendChild(dayNumber);
    if (dateEvents.length) {
      const markers = document.createElement("span");
      markers.className = "mt-1 flex justify-center gap-0.5";
      for (const type of ["income", "expense"]) {
        if (!dateEvents.some((event) => event.type === type)) continue;
        const marker = document.createElement("span");
        marker.className = `h-1 w-1 rounded-full ${type === "income" ? "bg-emerald-400" : "bg-rose-400"}`;
        marker.setAttribute("aria-hidden", "true");
        markers.appendChild(marker);
      }
      button.appendChild(markers);
    }
    button.addEventListener("click", () => {
      cashFlowCalendarSelectedDate = date;
      renderCashFlowCalendarMonth();
    });
    grid.appendChild(button);
  }
  renderCashFlowSelectedDate();
}

function renderCashFlowSelectedDate() {
  const heading = document.getElementById("cash-flow-selected-date");
  const list = document.getElementById("cash-flow-selected-events");
  if (!heading || !list || !cashFlowCalendarData) return;
  const selected = new Date(`${cashFlowCalendarSelectedDate}T00:00:00`);
  heading.textContent = selected.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  list.replaceChildren();
  const events = cashFlowCalendarData.events.filter(
    (event) => event.date === cashFlowCalendarSelectedDate,
  );
  if (events.length === 0) {
    const empty = document.createElement("li");
    empty.className = "text-slate-500";
    empty.textContent = "No scheduled cash flows for this day.";
    list.appendChild(empty);
    return;
  }
  for (const event of events) {
    const item = document.createElement("li");
    item.className =
      "flex items-start justify-between gap-3 rounded-lg bg-slate-950/70 px-3 py-2";
    const label = document.createElement("span");
    label.className = "min-w-0 text-slate-200";
    label.textContent = `${event.label} · ${event.frequency}`;
    const amount = document.createElement("span");
    amount.className = `shrink-0 font-semibold ${event.type === "income" ? "text-emerald-300" : "text-rose-300"}`;
    amount.textContent = `${event.type === "income" ? "+" : "−"}${formatKES(event.amount)}`;
    item.append(label, amount);
    list.appendChild(item);
  }
}

function changeCashFlowCalendarMonth(offset) {
  if (!cashFlowCalendarData) return;
  const rangeStart = new Date(`${cashFlowCalendarData.startDate}T00:00:00`);
  const rangeEnd = new Date(`${cashFlowCalendarData.endDate}T00:00:00`);
  const maxOffset =
    (rangeEnd.getFullYear() - rangeStart.getFullYear()) * 12 +
    rangeEnd.getMonth() -
    rangeStart.getMonth();
  cashFlowCalendarMonthOffset = Math.min(
    maxOffset,
    Math.max(0, cashFlowCalendarMonthOffset + offset),
  );
  const firstMonth = new Date(
    rangeStart.getFullYear(),
    rangeStart.getMonth() + cashFlowCalendarMonthOffset,
    1,
  );
  const selectedDay =
    cashFlowCalendarMonthOffset === 0 ? rangeStart.getDate() : 1;
  cashFlowCalendarSelectedDate = dateOnly(
    new Date(firstMonth.getFullYear(), firstMonth.getMonth(), selectedDay),
  );
  renderCashFlowCalendarMonth();
}

function formatKES(amount) {
  const numeric = parseFloat(amount) || 0;
  return (
    "KSh " +
    numeric.toLocaleString("en-KE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function showView(view) {
  document.getElementById("view-landing").classList.add("hidden");
  document.getElementById("view-onboarding").classList.add("hidden");
  document.getElementById("view-dashboard").classList.add("hidden");

  if (view === "dashboard") {
    stopLanding3D();
    document.getElementById("view-dashboard").classList.remove("hidden");
    loadDashboardData();
  } else if (view === "onboarding") {
    stopLanding3D();
    stopDemo3D();
    document.getElementById("view-onboarding").classList.remove("hidden");
  } else {
    stopDemo3D();
    document.getElementById("view-landing").classList.remove("hidden");
    setTimeout(initLanding3D, 100);
  }
}

function showAuthModal(mode) {
  authMode = mode;
  const feedback = document.getElementById("auth-feedback");
  feedback.textContent = "";
  feedback.classList.add("hidden");
  document.getElementById("auth-title").innerText =
    mode === "login" ? "Log In" : "Create Account";
  document.getElementById("auth-submit-btn").innerText =
    mode === "login" ? "Log In" : "Register";
  if (mode === "register") {
    document.getElementById("field-name").classList.remove("hidden");
  } else {
    document.getElementById("field-name").classList.add("hidden");
  }
  const switchPrompt = document.getElementById("auth-switch-prompt");
  const switchBtn = document.getElementById("auth-switch-btn");
  if (switchPrompt && switchBtn) {
    if (mode === "login") {
      switchPrompt.textContent = "Don't have an account?";
      switchBtn.textContent = "Create an account";
    } else {
      switchPrompt.textContent = "Already have an account?";
      switchBtn.textContent = "Log in";
    }
  }
  document.getElementById("modal-auth").classList.remove("hidden");
}

function toggleAuthMode() {
  showAuthModal(authMode === "login" ? "register" : "login");
}

function closeAuthModal() {
  document.getElementById("modal-auth").classList.add("hidden");
}

function openDataModal() {
  resetDataModal();
  document.getElementById("modal-data").classList.remove("hidden");
  document.body.classList.add("overflow-hidden");
}

function closeDataModal() {
  document.getElementById("modal-data").classList.add("hidden");
  resetDataModal();
  if (!document.getElementById("modal-privacy")?.classList.contains("hidden")) {
    return;
  }
  document.body.classList.remove("overflow-hidden");
}

function openCsvModal() {
  resetCsvImport();
  populateCsvAccounts();
  document.getElementById("modal-csv").classList.remove("hidden");
}

function closeCsvModal() {
  document.getElementById("modal-csv").classList.add("hidden");
  resetCsvImport();
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const email = document.getElementById("input-email").value;
  const password = document.getElementById("input-password").value;
  const name = document.getElementById("input-name").value;
  const feedback = document.getElementById("auth-feedback");
  const button = document.getElementById("auth-submit-btn");
  const originalButtonText = button.innerText;
  feedback.textContent = "";
  feedback.classList.add("hidden");

  if (authMode === "register" && password.length < 8) {
    feedback.textContent = "Choose a password with at least 8 characters.";
    feedback.classList.remove("hidden");
    return;
  }

  const endpoint =
    authMode === "login" ? "/api/auth/login" : "/api/auth/register";
  const payload =
    authMode === "login" ? { email, password } : { name, email, password };

  button.disabled = true;
  button.innerText = "Please wait…";
  button.setAttribute("aria-busy", "true");

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || data.status !== "success") {
      throw new Error(data.message || "Authentication failed.");
    }
    if (data.status === "success") {
      demoMode = false;
      authToken = true;
      startInactivityTracker();
      closeAuthModal();
      setLoggedInState(data.data.user);

      if (authMode === "register") {
        showView("onboarding");
      } else {
        showView("dashboard");
      }
    }
  } catch (err) {
    feedback.textContent =
      err.message || "Could not reach the server. Please try again.";
    feedback.classList.remove("hidden");
  } finally {
    button.disabled = false;
    button.innerText = originalButtonText;
    button.removeAttribute("aria-busy");
  }
}

async function checkUserSession() {
  try {
    const res = await fetch("/api/auth/me");
    const data = await res.json();
    if (res.ok && data.status === "success") {
      authToken = true;
      demoMode = false;
      startInactivityTracker();
      setLoggedInState(data.user);
      chatHistoryEnabled = data.user.save_chat_history === true;
      updateChatHistoryControls();
      if (data.user.onboarding_stage > 1) {
        showView("dashboard");
      } else {
        showView("onboarding");
      }
    } else {
      logout();
    }
  } catch (err) {
    console.error("Could not restore the signed-in session:", err);
    logout();
  }
}

function setLoggedInState(user) {
  document.getElementById("auth-nav-buttons").classList.add("hidden");
  document.getElementById("user-nav-profile").classList.remove("hidden");

  const name = user.name || user.email || "User";
  document.getElementById("user-display-name").innerText = name;

  const initial = name.charAt(0).toUpperCase();
  const avatarBadge = document.getElementById("user-avatar-badge");
  if (avatarBadge) {
    avatarBadge.innerText = initial;
  }
}

function logout() {
  if (inactivityTimer) clearTimeout(inactivityTimer);
  fetch("/api/auth/logout", { method: "POST" }).catch((err) =>
    console.error("Could not invalidate the server session:", err),
  );
  authToken = false;
  clearPrivateClientState();
  demoMode = false;
  stopDemo3D();
  document.getElementById("dashboard-demo-banner")?.classList.add("hidden");
  document.getElementById("auth-nav-buttons").classList.remove("hidden");
  document.getElementById("user-nav-profile").classList.add("hidden");
  showView("landing");
}

function startDemoMode() {
  demoMode = true;
  authToken = false;
  document.getElementById("auth-nav-buttons").classList.remove("hidden");
  document.getElementById("user-nav-profile").classList.add("hidden");
  showView("dashboard");
  setTimeout(initDemo3D, 80);
}

function exitDemoMode() {
  stopDemo3D();
  showAuthModal("register");
}

function openPrivacyModal() {
  const feedback = document.getElementById("privacy-feedback");
  const confirmation = document.getElementById("privacy-confirmation");
  feedback.textContent = "";
  feedback.classList.add("hidden");
  confirmation.value = "";
  document.getElementById("privacy-confirm-button").disabled = true;
  document.getElementById("modal-privacy").classList.remove("hidden");
  loadChatHistoryPreference();
  confirmation.focus();
}

function closePrivacyModal(restoreFocus = true) {
  document.getElementById("modal-privacy").classList.add("hidden");
  if (restoreFocus) document.getElementById("privacy-settings-button")?.focus();
}

function updatePrivacyConfirmation() {
  document.getElementById("privacy-confirm-button").disabled =
    document.getElementById("privacy-confirmation").value !== "DELETE";
}

async function purgeAccount() {
  const feedback = document.getElementById("privacy-feedback");
  const button = document.getElementById("privacy-confirm-button");
  if (document.getElementById("privacy-confirmation").value !== "DELETE") {
    return;
  }

  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  feedback.textContent = "";
  feedback.classList.add("hidden");
  try {
    const response = await fetch("/api/auth/purge-account", {
      method: "DELETE",
    });
    await readApiResponse(response);
    closePrivacyModal(false);
    clearPrivateClientState();
    authToken = false;
    if (inactivityTimer) clearTimeout(inactivityTimer);
    document.getElementById("user-nav-profile").classList.add("hidden");
    document.getElementById("auth-nav-buttons").classList.remove("hidden");
    showView("landing");
    document.querySelector("#auth-nav-buttons button")?.focus();
    showToast("Your account and associated records were deleted.");
  } catch (err) {
    feedback.textContent =
      err.message || "Could not delete your account. Please try again.";
    feedback.classList.remove("hidden");
  } finally {
    button.removeAttribute("aria-busy");
    updatePrivacyConfirmation();
  }
}

function clearPrivateClientState() {
  clearLegacyLocalData();
  chatHistorySessions = [];
  activeChatHistory = [];
  activeChatSessionId = null;
  chatHistoryEnabled = false;
  document.getElementById("squeezed-chat-panel")?.classList.add("hidden");
  document.getElementById("squeezed-chat-panel")?.removeAttribute("aria-modal");
  document
    .getElementById("floating-copilot-badge")
    ?.classList.remove("hidden");
  document
    .getElementById("floating-copilot-badge")
    ?.setAttribute("aria-expanded", "false");
  document.body.classList.remove("overflow-hidden");
  resetActiveChatContainer();
  updateChatHistoryControls();
  renderArchivedSessions();
}

function updateChatHistoryControls() {
  const checkbox = document.getElementById("save-chat-history");
  if (checkbox) {
    checkbox.checked = chatHistoryEnabled;
    checkbox.disabled = !authToken || demoMode;
  }
  const status = document.getElementById("chat-history-status");
  if (status) {
    status.textContent = chatHistoryEnabled
      ? "Saved history is on. Your recent conversations are encrypted and can be restored here."
      : "Conversation history is not saved. Enable it in Privacy & your data to restore conversations later.";
  }
  document
    .getElementById("delete-all-chat-history")
    ?.classList.toggle(
      "hidden",
      !chatHistoryEnabled || chatHistorySessions.length === 0,
    );
}

async function loadChatHistoryPreference() {
  const checkbox = document.getElementById("save-chat-history");
  const feedback = document.getElementById("chat-history-preference-feedback");
  if (!authToken || demoMode) {
    chatHistoryEnabled = false;
    updateChatHistoryControls();
    if (feedback) {
      feedback.textContent = "Sign in to manage saved conversations.";
      feedback.classList.remove("hidden");
    }
    return;
  }
  try {
    const result = await readApiResponse(
      await fetch("/api/ai/chat-preferences"),
    );
    chatHistoryEnabled = result.data.saveHistory === true;
    if (checkbox) checkbox.checked = chatHistoryEnabled;
    updateChatHistoryControls();
    feedback?.classList.add("hidden");
  } catch (err) {
    if (feedback) {
      feedback.textContent =
        err.message || "Could not load chat privacy settings.";
      feedback.classList.remove("hidden");
    }
  }
}

async function updateChatHistoryPreference() {
  const checkbox = document.getElementById("save-chat-history");
  const feedback = document.getElementById("chat-history-preference-feedback");
  if (!checkbox || !authToken || demoMode) return;
  const requestedValue = checkbox.checked;
  const previousValue = chatHistoryEnabled;
  if (
    !requestedValue &&
    chatHistoryEnabled &&
    !window.confirm(
      "Turn off saved history and permanently delete all saved conversations?",
    )
  ) {
    checkbox.checked = true;
    return;
  }

  checkbox.disabled = true;
  feedback.textContent = "";
  feedback.classList.add("hidden");
  try {
    const result = await readApiResponse(
      await fetch("/api/ai/chat-preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saveHistory: requestedValue }),
      }),
    );
    chatHistoryEnabled = result.data.saveHistory === true;
    if (previousValue !== chatHistoryEnabled) {
      activeChatHistory = [];
      activeChatSessionId = null;
      resetActiveChatContainer();
    }
    if (!chatHistoryEnabled) chatHistorySessions = [];
    updateChatHistoryControls();
    feedback.textContent = chatHistoryEnabled
      ? "Saved history is on. New conversations will be stored securely."
      : "Saved conversations were deleted. New chats stay in memory only.";
    feedback.classList.remove("hidden");
    renderArchivedSessions();
  } catch (err) {
    checkbox.checked = chatHistoryEnabled;
    feedback.textContent =
      err.message || "Could not update chat privacy settings.";
    feedback.classList.remove("hidden");
  } finally {
    checkbox.disabled = !authToken || demoMode;
  }
}

function clearLegacyLocalData() {
  try {
    localStorage.removeItem("token");
    localStorage.removeItem("mutk_chat_history");
  } catch (err) {
    console.error("Could not remove legacy browser-stored session data:", err);
  }
}

function skipCashSetup() {
  document.getElementById("onboard-stage-2").classList.add("hidden");
  document.getElementById("onboard-stage-3").classList.remove("hidden");
  document
    .getElementById("dot-3")
    .classList.replace("bg-slate-800", "bg-indigo-600");
}

function finishOnboardingWithoutFlow() {
  showView("dashboard");
}

let toastTimeout = null;
function showToast(message) {
  const toast = document.getElementById("app-toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove("hidden");
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.add("hidden"), 4000);
}

async function readApiResponse(response) {
  const data = await response.json();
  if (!response.ok || data.status !== "success") {
    throw new Error(data.message || "The request could not be completed.");
  }
  return data;
}

// Onboarding Stage Handlers
function handleStage1Submit(e) {
  const payload = {
    accountType: document.getElementById("ob-account-type").value,
    employmentType: document.getElementById("ob-employment-type").value,
    incomeStability: document.getElementById("ob-income-stability").value,
    primaryGoal: document.getElementById("ob-primary-goal").value,
    explanationStyle: document.getElementById("ob-explanation-style").value,
  };
  return runOnboardingStep(
    e,
    "form-stage-1-feedback",
    () => sendDataUpdate("/api/user/profile-onboarding", payload),
    "Could not save your profile. Try again.",
    () => advanceOnboarding("onboard-stage-1", "onboard-stage-2", "dot-2"),
  );
}

function handleStage2Submit(e) {
  return runOnboardingStep(
    e,
    "form-stage-2-feedback",
    async () => {
      const balance = document.getElementById("ob-acc-balance").value;
      if (!balance) {
        throw new Error("Enter a balance or choose Skip for now.");
      }
      await sendDataUpdate("/api/user/account", {
        accountCategory: document.getElementById("ob-acc-cat").value,
        currentBalance: Number(balance),
      });
    },
    "Could not save your balance. Try again.",
    () => advanceOnboarding("onboard-stage-2", "onboard-stage-3", "dot-3"),
  );
}

function handleStage3Submit(e) {
  return runOnboardingStep(
    e,
    "form-stage-3-feedback",
    () =>
      sendDataUpdate("/api/user/obligation", {
        name: document.getElementById("ob-ob-name").value,
        amount: Number(document.getElementById("ob-ob-amount").value),
        type: document.getElementById("ob-ob-type").value,
        frequency: document.getElementById("ob-ob-frequency").value,
        expectedDate:
          document.getElementById("ob-ob-expected-date").value || null,
      }),
    "Could not save this cash flow. Try again.",
    () => showView("dashboard"),
  );
}

async function runOnboardingStep(
  event,
  feedbackId,
  save,
  fallbackMessage,
  onSuccess,
) {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = document.getElementById(feedbackId);
  const button = form.querySelector('button[type="submit"]');
  const originalButtonText = button.innerText;
  feedback.textContent = "";
  feedback.classList.remove("text-red-300");
  button.disabled = true;
  button.innerText = "Saving…";
  button.setAttribute("aria-busy", "true");

  try {
    await save();
    onSuccess();
  } catch (error) {
    feedback.textContent = error.message || fallbackMessage;
    feedback.classList.add("text-red-300");
    feedback.setAttribute("role", "alert");
  } finally {
    button.disabled = false;
    button.innerText = originalButtonText;
    button.removeAttribute("aria-busy");
  }
}

function advanceOnboarding(currentStageId, nextStageId, progressDotId) {
  document.getElementById(currentStageId).classList.add("hidden");
  document.getElementById(nextStageId).classList.remove("hidden");
  document
    .getElementById(progressDotId)
    .classList.replace("bg-slate-800", "bg-indigo-600");
}

function configureAdaptiveWhatIfPresets(liquidCash, monthlyOutflow) {
  const purchaseSlider = document.getElementById("slider-purchase");
  const inflowSlider = document.getElementById("slider-inflow");
  const purchaseBtn = document.getElementById("preset-purchase-btn");
  const inflowBtn = document.getElementById("preset-inflow-btn");

  const safeCash = Math.max(0, Number(liquidCash) || 0);
  const safeOutflow = Math.max(0, Number(monthlyOutflow) || 0);

  const suggestedPurchase =
    safeCash > 0
      ? Math.max(200, Math.round((safeCash * 0.5) / 100) * 100)
      : 15000;
  const purchaseMax = Math.max(
    20000,
    Math.ceil((safeCash * 1.5) / 1000) * 1000,
  );

  const baselineReference = Math.max(safeOutflow, safeCash);
  const suggestedInflow =
    baselineReference > 0 && baselineReference < 15000
      ? Math.max(500, Math.round((baselineReference * 0.5) / 100) * 100)
      : 10000;
  const inflowMax = Math.max(
    30000,
    Math.ceil((baselineReference * 1.5) / 1000) * 1000,
  );

  if (purchaseSlider) {
    purchaseSlider.max = String(purchaseMax);
    purchaseSlider.step = String(suggestedPurchase < 2000 ? 50 : 500);
  }
  if (inflowSlider) {
    inflowSlider.max = String(inflowMax);
    inflowSlider.step = String(suggestedInflow < 2000 ? 50 : 500);
  }

  if (purchaseBtn) {
    const label =
      suggestedPurchase >= 1000
        ? `KSh ${(suggestedPurchase / 1000).toFixed(suggestedPurchase % 1000 === 0 ? 0 : 1)}k`
        : formatKES(suggestedPurchase);
    purchaseBtn.textContent = `💻 Buy Stock (${label})`;
    purchaseBtn.onclick = () => applyPreset(suggestedPurchase, 0, 0);
  }

  if (inflowBtn) {
    const label =
      suggestedInflow >= 1000
        ? `+${(suggestedInflow / 1000).toFixed(suggestedInflow % 1000 === 0 ? 0 : 1)}k`
        : `+${formatKES(suggestedInflow)}`;
    inflowBtn.textContent = `🚀 New Client (${label})`;
    inflowBtn.onclick = () => applyPreset(0, 0, suggestedInflow);
  }
}

// Fetch and Render Dashboard Metrics & Charts
async function loadDashboardData() {
  const loading = document.getElementById("dashboard-loading");
  const demoBanner = document.getElementById("dashboard-demo-banner");
  loading?.classList.remove("hidden");
  demoBanner?.classList.toggle("hidden", !demoMode);
  demoBanner?.classList.toggle("flex", demoMode);
  document.getElementById("dashboard-load-error")?.classList.add("hidden");

  if (demoMode) {
    renderDemoDashboard();
    loading?.classList.add("hidden");
    return;
  }

  try {
    const res = await fetch("/api/ai/recommendations", {});
    const result = await res.json();

    if (!res.ok || result.status !== "success") {
      throw new Error(result.message || "Failed to load dashboard data.");
    }

    if (result.status === "success") {
      document.getElementById("dashboard-load-error")?.classList.add("hidden");
      loading?.classList.add("hidden");
      const { metrics, aiRecommendations } = result.data;
      chatHistoryEnabled = result.data.chatPreferences?.saveHistory === true;
      updateChatHistoryControls();
      currentRecords = {
        accounts: result.data.accounts || [],
        obligations: result.data.obligations || [],
        debts: result.data.debts || [],
        transactions: result.data.transactions || [],
      };
      renderCashFlowCalendar(result.data.cashFlowCalendar);
      renderFinancialRecords();
      renderFinancialBasis(result.data.financialBasis);

      baseLiquidCash = parseFloat(
        metrics.facts
          ? metrics.facts.totalLiquidCash
          : metrics.totalLiquidCash || 0,
      );
      baseNetBurn = parseFloat(
        metrics.calculated
          ? metrics.calculated.netBurnRate
          : metrics.netBurnRate || 0,
      );
      baseMonthlyExpenses = parseFloat(
        metrics.calculated?.monthlyExpenses ?? metrics.monthlyExpenses ?? 0,
      );
      baseMonthlyIncome = parseFloat(
        metrics.calculated?.monthlyIncome ?? metrics.monthlyIncome ?? 0,
      );
      const monthlyExpenses = parseFloat(
        metrics.calculated?.monthlyRecurringExpenses ??
          Number(metrics.calculated?.monthlyExpenses ?? 0) -
            Number(metrics.calculated?.monthlyDebtRepayments ?? 0),
      );
      const monthlyDebtPayments = parseFloat(
        metrics.calculated?.monthlyDebtRepayments ?? 0,
      );
      baseSafeToSpend =
        metrics.calculated?.safeToSpend == null
          ? null
          : Number(metrics.calculated.safeToSpend);
      updateSafeToSpendCard();
      const runwayMonths = metrics.calculated
        ? metrics.calculated.runwayMonths
        : metrics.runwayMonths || "--";
      const confidence = metrics.calculated
        ? metrics.calculated.dataConfidenceScore
        : 100;

      updateSetupChecklist(
        metrics.facts?.accountCount ?? currentRecords.accounts.length,
        metrics.facts?.obligationCount ?? currentRecords.obligations.length,
      );

      // Update Cards
      document.getElementById("card-liquid").innerText =
        formatKES(baseLiquidCash);
      document.getElementById("card-burn").innerText =
        `${formatKES(Math.abs(baseNetBurn))} ${baseNetBurn > 0 ? "shortfall" : baseNetBurn < 0 ? "surplus" : "balanced"}`;

      const nonMonthlyObs = (currentRecords.obligations || []).filter(
        (ob) =>
          ob.frequency &&
          ob.frequency !== "monthly" &&
          ob.frequency !== "irregular",
      );
      const flowBreakdownEl = document.getElementById("monthly-flow-breakdown");
      if (flowBreakdownEl) {
        const baseBreakdown = `${formatKES(baseMonthlyIncome)} income · ${formatKES(monthlyExpenses)} expenses · ${formatKES(monthlyDebtPayments)} debt payments / month`;
        flowBreakdownEl.innerText =
          nonMonthlyObs.length > 0
            ? `${baseBreakdown} (weekly/quarterly/annual items converted to monthly averages)`
            : baseBreakdown;
      }

      document.getElementById("card-runway").innerText = isNaN(runwayMonths)
        ? runwayMonths
        : `${runwayMonths} Months`;
      document.getElementById("confidence-badge").innerText =
        `Data Confidence: ${confidence}%`;

      const confidenceNudgeBtn = document.getElementById("confidence-nudge-btn");
      if (confidenceNudgeBtn) {
        confidenceNudgeBtn.classList.toggle("hidden", confidence >= 85);
      }

      renderDataQualityWarnings(metrics.calculated?.warnings || []);

      // Update Risk Gauge Badge
      const badge = document.getElementById("runway-gauge-badge");
      if (isNaN(runwayMonths)) {
        badge.className =
          "mt-2 inline-block px-3 py-1 rounded-full text-xs font-bold bg-emerald-950 text-emerald-300 border border-emerald-500/30";
        badge.innerText = "🟢 Safe Cash Surplus";
      } else {
        const months = parseFloat(runwayMonths);
        if (months < 3) {
          badge.className =
            "mt-2 inline-block px-3 py-1 rounded-full text-xs font-bold bg-red-950 text-red-300 border border-red-500/30";
          badge.innerText = "🔴 Critical Runway Risk";
        } else if (months <= 6) {
          badge.className =
            "mt-2 inline-block px-3 py-1 rounded-full text-xs font-bold bg-amber-950 text-amber-300 border border-amber-500/30";
          badge.innerText = "🟡 Moderate Buffer";
        } else {
          badge.className =
            "mt-2 inline-block px-3 py-1 rounded-full text-xs font-bold bg-emerald-950 text-emerald-300 border border-emerald-500/30";
          badge.innerText = "🟢 Healthy Safety Runway";
        }
      }

      // Render Chart.js Area Chart (Baseline)
      const forecasts = metrics.forecasts || {
        day30: { projectedClosingBalance: baseLiquidCash - baseNetBurn * 1 },
        day60: { projectedClosingBalance: baseLiquidCash - baseNetBurn * 2 },
        day90: { projectedClosingBalance: baseLiquidCash - baseNetBurn * 3 },
      };

      renderCashFlowChartWithScenario(
        baseLiquidCash,
        parseFloat(forecasts.day30.projectedClosingBalance),
        parseFloat(forecasts.day60.projectedClosingBalance),
        parseFloat(forecasts.day90.projectedClosingBalance),
        baseLiquidCash,
        parseFloat(forecasts.day30.projectedClosingBalance),
        parseFloat(forecasts.day60.projectedClosingBalance),
        parseFloat(forecasts.day90.projectedClosingBalance),
      );

      configureAdaptiveWhatIfPresets(baseLiquidCash, baseMonthlyExpenses);

      // Initialize Simulator
      updateScenarioSimulation();

      // Render AI Diagnostics
      const rec = aiRecommendations;
      renderAiRationale(rec.auditTrail);
      document.getElementById("ai-where-goes").innerText =
        rec.whereMoneyGoes ||
        rec.quickAssessment ||
        "No spending record found.";
      document.getElementById("ai-where-heading").innerText =
        rec.whereAmIHeading || "Stable cash flow projection.";

      const actionText = rec.whatToDoNext
        ? rec.whatToDoNext.prioritizedAction
        : rec.microAction;
      const actionHeadlineEl = document.getElementById("ai-action-headline");
      const actionRationaleEl = document.getElementById("ai-action-rationale");
      const headlineCopy = `Action Plan: ${actionText || "Review your upcoming bills and confirm balances before making a major decision."}`;
      if (actionHeadlineEl && actionRationaleEl) {
        actionHeadlineEl.textContent = headlineCopy;
        actionRationaleEl.textContent =
          typeof rec.auditTrail?.reasoning === "string" &&
          rec.auditTrail.reasoning.trim()
            ? `Why: ${rec.auditTrail.reasoning}`
            : "";
      } else {
        document.getElementById("ai-action-box").textContent = headlineCopy;
      }
    } else {
      throw new Error(result.message || "Failed to load dashboard data.");
    }
  } catch (err) {
    console.error("Error loading dashboard data:", err);
    loading?.classList.add("hidden");
    document
      .getElementById("dashboard-load-error")
      ?.classList.remove("hidden");
  }
}

function renderDemoDashboard() {
  const startDate = new Date().toISOString().slice(0, 10);
  const endDateObject = new Date(`${startDate}T00:00:00.000Z`);
  endDateObject.setUTCDate(endDateObject.getUTCDate() + 89);
  const endDate = endDateObject.toISOString().slice(0, 10);
  const sampleSchedules = [
    {
      day: 3,
      label: "Sample client payment",
      type: "income",
      amount: "15000.00",
    },
    {
      day: 8,
      label: "Sample workspace rent",
      type: "expense",
      amount: "7500.00",
    },
    {
      day: 20,
      label: "Sample project milestone",
      type: "income",
      amount: "5000.00",
    },
    {
      day: 26,
      label: "Sample internet bill",
      type: "expense",
      amount: "2500.00",
    },
  ];
  const startMonth = new Date(`${startDate}T00:00:00.000Z`);
  const sampleEvents = [];
  for (let monthOffset = 0; monthOffset < 4; monthOffset += 1) {
    const year = startMonth.getUTCFullYear();
    const month = startMonth.getUTCMonth() + monthOffset;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    for (const [index, schedule] of sampleSchedules.entries()) {
      const eventDate = new Date(
        Date.UTC(year, month, Math.min(schedule.day, lastDay)),
      )
        .toISOString()
        .slice(0, 10);
      if (eventDate < startDate || eventDate > endDate) continue;
      sampleEvents.push({
        ...schedule,
        id: `sample-${index}-${eventDate}`,
        date: eventDate,
        frequency: "monthly",
        source: "sample",
      });
    }
  }
  const next30DayEnd = new Date(`${startDate}T00:00:00.000Z`);
  next30DayEnd.setUTCDate(next30DayEnd.getUTCDate() + 29);
  const sampleTotals = sampleEvents
    .filter((event) => event.date <= next30DayEnd.toISOString().slice(0, 10))
    .reduce(
      (totals, event) => {
        totals[event.type] += Number(event.amount);
        return totals;
      },
      { income: 0, expense: 0 },
    );
  renderCashFlowCalendar({
    startDate,
    endDate,
    events: sampleEvents,
    next30Days: {
      income: sampleTotals.income.toFixed(2),
      expenses: sampleTotals.expense.toFixed(2),
      net: (sampleTotals.income - sampleTotals.expense).toFixed(2),
    },
    sample: true,
  });

  const cash = 48000;
  const monthlyIncome = 45000;
  const monthlyExpenses = 52000;
  const monthlyShortfall = monthlyExpenses - monthlyIncome;
  const runway = (cash / monthlyShortfall).toFixed(1);
  baseLiquidCash = cash;
  baseNetBurn = monthlyShortfall;
  baseMonthlyExpenses = monthlyExpenses;
  baseMonthlyIncome = monthlyIncome;
  baseSafeToSpend = 0;
  updateSafeToSpendCard();
  document.getElementById("dashboard-empty-state")?.classList.add("hidden");
  document.getElementById("card-liquid").innerText = formatKES(cash);
  document.getElementById("card-burn").innerText =
    `${formatKES(monthlyShortfall)} shortfall`;
  document.getElementById("monthly-flow-breakdown").innerText =
    `${formatKES(monthlyIncome)} income · ${formatKES(monthlyExpenses)} expenses · ${formatKES(0)} debt payments / month`;
  document
    .getElementById("financial-records-section")
    .classList.add("hidden");
  document.getElementById("card-runway").innerText = `${runway} Months`;
  document.getElementById("confidence-badge").innerText =
    "Sample figures · not your data";
  document.getElementById("confidence-nudge-btn")?.classList.add("hidden");
  const badge = document.getElementById("runway-gauge-badge");
  badge.className =
    "mt-2 inline-block px-3 py-1 rounded-full text-xs font-bold bg-amber-950 text-amber-300 border border-amber-500/30";
  badge.innerText = "🟡 Illustrative sample";

  const warningContainer = document.getElementById("data-quality-warnings");
  warningContainer.replaceChildren();
  const demoWarning = document.createElement("p");
  demoWarning.textContent =
    "Demo figures are illustrative only. Add your own cash balance and recurring income or bills for a personal forecast.";
  warningContainer.appendChild(demoWarning);
  warningContainer.classList.remove("hidden");

  renderCashFlowChartWithScenario(
    cash,
    cash - monthlyShortfall,
    cash - monthlyShortfall * 2,
    cash - monthlyShortfall * 3,
    cash,
    cash - monthlyShortfall,
    cash - monthlyShortfall * 2,
    cash - monthlyShortfall * 3,
  );
  configureAdaptiveWhatIfPresets(cash, monthlyExpenses);
  updateScenarioSimulation();
  document.getElementById("ai-where-goes").innerText =
    "In this sample, monthly outflow is KSh 52,000 against KSh 45,000 in recurring income.";
  document.getElementById("ai-where-heading").innerText =
    "At this sample cash-flow rate, the projected balance is KSh 41,000 in 30 days and KSh 27,000 in 90 days.";
  const sampleAction =
    "Sample action: review one recurring expense and plan for the KSh 7,000 monthly gap.";
  const sampleRationale =
    "Why: The sample outflow exceeds sample income by KSh 7,000 per month. This explanation is illustrative, not personal advice.";
  const actionHeadlineEl = document.getElementById("ai-action-headline");
  const actionRationaleEl = document.getElementById("ai-action-rationale");
  if (actionHeadlineEl && actionRationaleEl) {
    actionHeadlineEl.textContent = sampleAction;
    actionRationaleEl.textContent = sampleRationale;
  } else {
    document.getElementById("ai-action-box").innerText = sampleAction;
  }
  renderAiRationale({
    item: "Sample monthly cash-flow gap",
    currentValue: "KSh 7,000 sample shortfall",
    proposedChange: "Review one recurring expense",
    reasoning:
      "The sample outflow exceeds sample income by KSh 7,000 per month. This explanation is illustrative, not personal advice.",
  });
  renderFinancialBasis({
    recorded: [
      "Illustrative sample cash: KSh 48,000.",
      "Illustrative sample recurring monthly income: KSh 45,000.",
      "Illustrative sample recurring monthly expenses: KSh 52,000.",
    ],
    calculations: [
      "Illustrative sample monthly shortfall: KSh 7,000.",
      "Illustrative sample runway: 6.9 months.",
      "Sample safe-to-spend is KSh 0 because cash flow is short by KSh 7,000 per month.",
    ],
    assumptions: [
      "These figures are fictional examples and are not connected to an account.",
      "The sample projection assumes the same monthly income and expenses continue.",
    ],
  });
}

function renderAiRationale(rationale) {
  const details = document.getElementById("ai-rationale");
  if (!rationale || typeof rationale !== "object") {
    details.classList.add("hidden");
    return;
  }

  const fields = [
    ["item", "ai-rationale-item"],
    ["currentValue", "ai-rationale-current"],
    ["proposedChange", "ai-rationale-change"],
    ["reasoning", "ai-rationale-reasoning"],
  ];
  for (const [key, elementId] of fields) {
    document.getElementById(elementId).textContent =
      typeof rationale[key] === "string" && rationale[key].trim()
        ? rationale[key]
        : "Not provided.";
  }
  details.classList.remove("hidden");
}

function renderFinancialBasis(basis) {
  if (!basis) return;
  for (const [key, elementId] of [
    ["recorded", "financial-basis-recorded"],
    ["calculations", "financial-basis-calculations"],
    ["assumptions", "financial-basis-assumptions"],
  ]) {
    const list = document.getElementById(elementId);
    list.replaceChildren();
    for (const statement of basis[key] || []) {
      const item = document.createElement("li");
      item.textContent = statement;
      list.appendChild(item);
    }
  }
}

function updateSafeToSpendCard() {
  const value = document.getElementById("card-safe-to-spend");
  const note = document.getElementById("safe-to-spend-note");
  if (baseSafeToSpend === null || !Number.isFinite(baseSafeToSpend)) {
    value.innerText = "Not enough data";
    note.innerText =
      "Add a cash balance and recurring expenses to estimate this amount.";
    return;
  }

  value.innerText = formatKES(baseSafeToSpend);
  note.innerText = demoMode
    ? "Illustrative sample only; one month of sample expenses is protected."
    : "After protecting one month of recorded expenses and checking the 30-day forecast.";
}

function renderDataQualityWarnings(warnings) {
  const container = document.getElementById("data-quality-warnings");
  if (!container) return;

  container.replaceChildren();
  if (warnings.length === 0) {
    container.classList.add("hidden");
    return;
  }

  const heading = document.createElement("p");
  heading.className = "mb-1 font-semibold";
  heading.textContent = "Forecast notes";
  container.appendChild(heading);

  const list = document.createElement("ul");
  list.className = "list-disc space-y-1 pl-5";
  warnings.forEach((warning) => {
    const item = document.createElement("li");
    item.textContent = warning;
    list.appendChild(item);
  });
  container.appendChild(list);
  container.classList.remove("hidden");
}

function renderFinancialRecords() {
  const container = document.getElementById("financial-record-lists");
  if (!container) return;
  container.replaceChildren();
  document
    .getElementById("financial-records-section")
    ?.classList.toggle("hidden", demoMode);

  const groups = [
    ["Cash pools", "account", currentRecords.accounts],
    ["Income and expenses", "obligation", currentRecords.obligations],
    ["Debts", "debt", currentRecords.debts],
    ["Imported transactions", "transaction", currentRecords.transactions],
  ].filter(
    ([, type]) => activeRecordFilter === "all" || activeRecordFilter === type,
  );

  for (const [title, type, records] of groups) {
    const section = document.createElement("section");
    section.className =
      "rounded-xl border border-slate-800 bg-slate-950/50 p-3";
    const heading = document.createElement("h4");
    heading.className =
      "mb-2 text-xs font-bold uppercase tracking-wide text-indigo-300";
    heading.textContent = `${title} (${records.length})`;
    const list = document.createElement("ul");
    list.className = "space-y-2";
    if (records.length === 0) {
      const empty = document.createElement("li");
      empty.className =
        "flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500";
      const msg = document.createElement("span");
      msg.textContent = "No records yet.";
      empty.appendChild(msg);

      if (type === "transaction") {
        const importBtn = document.createElement("button");
        importBtn.type = "button";
        importBtn.className = "font-semibold text-indigo-300 hover:text-white";
        importBtn.textContent = "+ Import statement";
        importBtn.addEventListener("click", openCsvModal);
        empty.appendChild(importBtn);
      } else if (type === "debt") {
        const addDebtBtn = document.createElement("button");
        addDebtBtn.type = "button";
        addDebtBtn.className = "font-semibold text-indigo-300 hover:text-white";
        addDebtBtn.textContent = "+ Add debt";
        addDebtBtn.addEventListener("click", openDataModal);
        empty.appendChild(addDebtBtn);
      }

      list.appendChild(empty);
    } else {
      records.forEach((record) => {
        const row = document.createElement("li");
        row.className =
          "flex items-start justify-between gap-3 rounded-lg bg-slate-900 p-2.5";
        const summary = document.createElement("div");
        summary.className = "min-w-0";
        const label = document.createElement("p");
        label.className = "truncate text-sm font-medium text-slate-100";
        const detail = document.createElement("p");
        detail.className = "mt-0.5 text-xs text-slate-400";
        if (type === "account") {
          label.textContent = accountCategoryLabel(record.account_category);
          detail.textContent = formatKES(record.current_balance);
        } else if (type === "obligation") {
          label.textContent = record.name;
          detail.textContent =
            `${record.type === "income" ? "Income" : "Expense"} · ${formatKES(record.amount)} · ${record.frequency}` +
            (record.next_expected_date
              ? ` · next ${String(record.next_expected_date).slice(0, 10)}`
              : "");
        } else if (type === "debt") {
          label.textContent = "Debt";
          detail.textContent = `${formatKES(record.total_outstanding)} outstanding · ${formatKES(record.minimum_monthly_payment)} monthly payment`;
        } else {
          const amount = Number(record.amount);
          label.textContent =
            record.merchant_name?.trim() || "Imported transaction";
          detail.textContent = `${String(record.date).slice(0, 10)} · ${amount < 0 ? "Expense" : "Income"} · ${formatKES(Math.abs(amount))}`;
        }
        summary.append(label, detail);

        const actions = document.createElement("div");
        actions.className = "flex shrink-0 gap-1";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className =
          "rounded-md px-2 py-1 text-xs font-semibold text-indigo-300 hover:bg-slate-800 hover:text-white";
        edit.textContent = "Edit";
        edit.addEventListener("click", () => openEditRecord(type, record.id));
        actions.appendChild(edit);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className =
          "rounded-md px-2 py-1 text-xs font-semibold text-red-300 hover:bg-red-950/50 hover:text-red-200";
        remove.textContent = "Delete";
        remove.addEventListener("click", () =>
          deleteFinancialRecord(type, record.id),
        );
        actions.appendChild(remove);
        row.append(summary, actions);
        list.appendChild(row);
      });
    }
    section.append(heading, list);
    container.appendChild(section);
  }
}

function accountCategoryLabel(category) {
  return (
    {
      mpesa: "M-Pesa",
      bank: "Bank",
      cash: "Physical cash",
      loan: "Loan account (excluded from cash)",
    }[category] || "Cash pool"
  );
}

function resetDataModal() {
  editingRecord = null;
  dataModalSavedIds = { account: null, obligation: null, debt: null };
  ["form-add-account", "form-add-obligation", "form-add-debt"].forEach(
    (id) => {
      const form = document.getElementById(id);
      form?.reset();
      if (form) form.classList.remove("hidden");
    },
  );
  const smsInput = document.getElementById("sms-parser-input");
  if (smsInput) smsInput.value = "";
  const smsStatus = document.getElementById("sms-parser-status");
  if (smsStatus) {
    smsStatus.className = "text-[11px] text-slate-400";
    smsStatus.textContent =
      "Parses amount, direction & date locally in your browser.";
  }
  document
    .getElementById("data-modal-create-actions")
    .classList.remove("hidden");
  document.getElementById("data-modal-feedback").textContent = "";
  document.getElementById("data-modal-feedback").classList.add("hidden");
  document.getElementById("data-modal-guidance").textContent =
    "Add your cash balance first. Income, expenses, and debt are optional, but including them helps the dashboard prioritize advice and estimate your runway more accurately.";
  document.getElementById("account-form-save").classList.add("hidden");
  document.getElementById("obligation-form-save").classList.add("hidden");
  document.getElementById("debt-form-save").classList.add("hidden");
  document.getElementById("ob-name").required = false;
  document.getElementById("ob-amount").required = false;
  document.getElementById("debt-balance").required = false;
  document.getElementById("debt-min-payment").required = false;
  document.getElementById("debt-due-day").required = false;
  const transactionForm = document.getElementById("form-edit-transaction");
  transactionForm?.reset();
  transactionForm?.classList.add("hidden");
  document.getElementById("data-modal-title").textContent =
    "Add Financial Data (KES)";
  document.getElementById("account-form-title").textContent =
    "1. Required: Current Cash Balance";
  document.getElementById("account-form-save").classList.add("hidden");
  document.getElementById("account-form-submit").textContent = "Save Cash Pool";
  document.getElementById("obligation-form-title").textContent =
    "2. Optional: Income or Expenses";
  document.getElementById("obligation-form-save").classList.add("hidden");
  document.getElementById("obligation-form-submit").textContent = "Save Flow";
  document.getElementById("debt-form-title").textContent =
    "3. Optional: Outstanding Debt";
  document.getElementById("debt-form-save").classList.add("hidden");
  document.getElementById("debt-form-submit").textContent = "Save Debt";
  [
    "form-add-account",
    "form-add-obligation",
    "form-add-debt",
    "form-edit-transaction",
  ].forEach((id) => {
    document.getElementById(`${id}-feedback`).textContent = "";
  });
  updateExpectedDateRequirement("ob-frequency", "ob-expected-date");
}

function openEditRecord(type, id) {
  const record = currentRecords[
    {
      account: "accounts",
      obligation: "obligations",
      debt: "debts",
      transaction: "transactions",
    }[type]
  ]?.find((item) => String(item.id) === String(id));
  if (!record) {
    showToast(
      "That record is no longer available. Refresh the dashboard and try again.",
    );
    return;
  }
  resetDataModal();
  editingRecord = { type, id };
  document.getElementById("data-modal-title").textContent =
    "Edit financial record";
  document.getElementById("data-modal-guidance").textContent =
    "Update the selected record. Accurate balances and schedules help the dashboard prioritize financial guidance.";
  document.getElementById("data-modal-create-actions").classList.add("hidden");
  const formIds = {
    account: "form-add-account",
    obligation: "form-add-obligation",
    debt: "form-add-debt",
    transaction: "form-edit-transaction",
  };
  for (const [recordType, formId] of Object.entries(formIds)) {
    document
      .getElementById(formId)
      .classList.toggle("hidden", recordType !== type);
  }

  if (type === "account") {
    document.getElementById("account-form-title").textContent = "Edit cash pool";
    document.getElementById("account-form-submit").textContent = "Save changes";
    document.getElementById("account-form-save").classList.remove("hidden");
    document.getElementById("acc-category").value = record.account_category;
    document.getElementById("acc-balance").value = record.current_balance;
  } else if (type === "obligation") {
    document.getElementById("obligation-form-title").textContent =
      "Edit cash flow";
    document.getElementById("obligation-form-submit").textContent =
      "Save changes";
    document.getElementById("obligation-form-save").classList.remove("hidden");
    document.getElementById("ob-name").required = true;
    document.getElementById("ob-amount").required = true;
    document.getElementById("ob-name").value = record.name;
    document.getElementById("ob-amount").value = record.amount;
    document.getElementById("ob-type").value = record.type;
    document.getElementById("ob-frequency").value = record.frequency;
    document.getElementById("ob-expected-date").value = String(
      record.next_expected_date || "",
    ).slice(0, 10);
    updateExpectedDateRequirement("ob-frequency", "ob-expected-date");
  } else if (type === "debt") {
    document.getElementById("debt-form-title").textContent = "Edit debt";
    document.getElementById("debt-form-submit").textContent = "Save changes";
    document.getElementById("debt-form-save").classList.remove("hidden");
    document.getElementById("debt-balance").required = true;
    document.getElementById("debt-min-payment").required = true;
    document.getElementById("debt-due-day").required = true;
    document.getElementById("debt-balance").value = record.total_outstanding;
    document.getElementById("debt-min-payment").value =
      record.minimum_monthly_payment;
    document.getElementById("debt-due-day").value = record.due_date_monthly || 1;
  } else {
    document.getElementById("transaction-date").value = String(
      record.date,
    ).slice(0, 10);
    document.getElementById("transaction-amount").value = record.amount;
    document.getElementById("transaction-description").value =
      record.merchant_name || "";
  }
  document.getElementById("modal-data").classList.remove("hidden");
  document.body.classList.add("overflow-hidden");
}

async function deleteFinancialRecord(type, id) {
  const prompts = {
    account:
      "Delete this cash pool? Any imported transactions linked to it will also be deleted.",
    obligation: "Delete this income or expense record?",
    debt: "Delete this debt record?",
    transaction: "Delete this imported transaction?",
  };
  if (!window.confirm(prompts[type])) return;
  try {
    await sendApiRequest(`/api/user/${type}/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    showToast("Financial record deleted.");
    await loadDashboardData();
  } catch (err) {
    showToast(err.message || "Could not delete the record.");
  }
}

// Quick Preset Application
function applyPreset(purchase, cut, inflow) {
  document.getElementById("slider-purchase").value = purchase;
  document.getElementById("slider-cut").value = cut;
  document.getElementById("slider-inflow").value = inflow;
  updateScenarioSimulation();
}

function updateScenarioSimulation() {
  const purchaseCost =
    parseFloat(document.getElementById("slider-purchase").value) || 0;
  const cutPercent =
    parseFloat(document.getElementById("slider-cut").value) || 0;
  const newInflow =
    parseFloat(document.getElementById("slider-inflow").value) || 0;

  if (purchaseCost > 0 || cutPercent > 0 || newInflow > 0) {
    simulatorInteracted = true;
    if (!demoMode) {
      updateSetupChecklist(
        currentRecords.accounts.length,
        currentRecords.obligations.length,
      );
    }
  }

  // Render Label Values
  document.getElementById("sim-purchase-val").innerText =
    formatKES(purchaseCost);
  document.getElementById("sim-cut-val").innerText = cutPercent + "%";
  document.getElementById("sim-inflow-val").innerText =
    formatKES(newInflow) + "/mo";

  // Compute Adjusted Financials
  const adjustedCash = baseLiquidCash - purchaseCost;
  const adjustedExpenses = baseMonthlyExpenses * (1 - cutPercent / 100);
  const netAdjustedBurn = adjustedExpenses - baseMonthlyIncome - newInflow;
  const safeToSpendBeforePurchase = Math.max(
    0,
    Math.min(baseLiquidCash, baseLiquidCash - netAdjustedBurn) -
      adjustedExpenses,
  );
  const purchaseAssessment = document.getElementById(
    "sim-purchase-assessment",
  );
  if (baseSafeToSpend === null || !Number.isFinite(baseSafeToSpend)) {
    purchaseAssessment.innerText =
      "Add a cash balance and recurring expenses before assessing a purchase.";
  } else if (purchaseCost === 0) {
    purchaseAssessment.innerText =
      `Estimated safe-to-spend with these settings: ${formatKES(safeToSpendBeforePurchase)}. ` +
      "This protects one month of recorded expenses.";
  } else if (purchaseCost <= safeToSpendBeforePurchase) {
    purchaseAssessment.innerText =
      `This purchase fits within the estimated ${formatKES(safeToSpendBeforePurchase)} available under these settings. ` +
      `Estimated cash after 30 days: ${formatKES(adjustedCash - netAdjustedBurn)}.`;
  } else {
    const exceedsBy = purchaseCost - safeToSpendBeforePurchase;
    const projectedCash = adjustedCash - netAdjustedBurn;
    purchaseAssessment.innerText =
      `This purchase is ${formatKES(exceedsBy)} above the estimated safe-to-spend amount. ` +
      `The tighter of today's cash and the 30-day projection would be ${formatKES(Math.min(adjustedCash, projectedCash))}, ` +
      `below the ${formatKES(adjustedExpenses)} one-month expense reserve.`;
  }

  // Calculate Base Runway vs. Simulated Runway
  const baseRunway = baseNetBurn > 0 ? baseLiquidCash / baseNetBurn : Infinity;
  let simRunwayVal = Infinity;
  let simRunwayText = "Safe Surplus 🟢";

  if (netAdjustedBurn > 0) {
    simRunwayVal = adjustedCash / netAdjustedBurn;
    simRunwayText = simRunwayVal.toFixed(1) + " Months";
  }

  document.getElementById("sim-runway-out").innerText = simRunwayText;

  // DOM Elements
  const containerCard = document.getElementById("simulator-card-container");
  const titleEl = document.getElementById("sim-status-title");
  const textEl = document.getElementById("sim-status-text");

  if (purchaseCost === 0 && cutPercent === 0 && newInflow === 0) {
    titleEl.innerText = "Baseline Mode";
    titleEl.className = "font-bold block text-white";
    textEl.innerText =
      "Adjust sliders above or click preset buttons to preview financial decisions.";
    if (containerCard)
      containerCard.className =
        "bg-slate-900/90 border border-amber-500/40 rounded-2xl p-6 shadow-xl space-y-5 backdrop-blur-md transition-all duration-300";
  } else {
    const diff =
      isFinite(simRunwayVal) && isFinite(baseRunway)
        ? (simRunwayVal - baseRunway).toFixed(1)
        : 0;

    if (diff > 0) {
      titleEl.innerText = `🟢 Runway Extended by +${diff} Months!`;
      titleEl.className = "font-bold block text-emerald-400";
      textEl.innerText = `Your simulated changes increase your survival buffer from ${baseRunway.toFixed(1)} to ${simRunwayVal.toFixed(1)} months.`;
      if (containerCard)
        containerCard.className =
          "bg-slate-900/90 border border-emerald-500/50 shadow-emerald-500/10 rounded-2xl p-6 shadow-2xl space-y-5 backdrop-blur-md transition-all duration-300";
    } else if (diff < 0) {
      titleEl.innerText = `🔴 Runway Reduced by ${Math.abs(diff)} Months`;
      titleEl.className = "font-bold block text-red-400";
      textEl.innerText = `This scenario shrinks your buffer from ${baseRunway.toFixed(1)} down to ${simRunwayVal.toFixed(1)} months.`;
      if (containerCard)
        containerCard.className =
          "bg-slate-900/90 border border-red-500/50 shadow-red-500/10 rounded-2xl p-6 shadow-2xl space-y-5 backdrop-blur-md transition-all duration-300";
    } else {
      titleEl.innerText = "🟡 Neutral Impact";
      titleEl.className = "font-bold block text-amber-400";
      textEl.innerText = `The simulated income offsets the expenditure, keeping your runway stable at ${simRunwayText}.`;
      if (containerCard)
        containerCard.className =
          "bg-slate-900/90 border border-amber-500/40 rounded-2xl p-6 shadow-xl space-y-5 backdrop-blur-md transition-all duration-300";
    }
  }

  // Update Chart.js Comparison Curve (Base vs Simulated)
  const sim30 = adjustedCash - netAdjustedBurn * 1;
  const sim60 = adjustedCash - netAdjustedBurn * 2;
  const sim90 = adjustedCash - netAdjustedBurn * 3;

  renderCashFlowChartWithScenario(
    baseLiquidCash,
    baseLiquidCash - baseNetBurn * 1,
    baseLiquidCash - baseNetBurn * 2,
    baseLiquidCash - baseNetBurn * 3,
    adjustedCash,
    sim30,
    sim60,
    sim90,
  );
}

function resetSimulator() {
  document.getElementById("slider-purchase").value = 0;
  document.getElementById("slider-cut").value = 0;
  document.getElementById("slider-inflow").value = 0;
  updateScenarioSimulation();
}

// Chart.js Supporting Dual-Line Translucent Rendering (Baseline vs Scenario)
function renderCashFlowChartWithScenario(
  baseCurr,
  base30,
  base60,
  base90,
  simCurr,
  sim30,
  sim60,
  sim90,
) {
  const ctx = document.getElementById("cashFlowChart")?.getContext("2d");
  if (!ctx) return;

  if (cashFlowChartInstance) {
    cashFlowChartInstance.destroy();
  }

  // Baseline Gradient (Indigo)
  const gradientBase = ctx.createLinearGradient(0, 0, 0, 250);
  gradientBase.addColorStop(0, "rgba(99, 102, 241, 0.35)");
  gradientBase.addColorStop(1, "rgba(99, 102, 241, 0.0)");

  // Simulated Trajectory Gradient (Amber)
  const gradientSim = ctx.createLinearGradient(0, 0, 0, 250);
  gradientSim.addColorStop(0, "rgba(245, 158, 11, 0.25)");
  gradientSim.addColorStop(1, "rgba(245, 158, 11, 0.0)");

  const datasets = [
    {
      label: "Actual / Baseline Cash (KSh)",
      data: [baseCurr, base30, base60, base90],
      borderColor: "#6366f1",
      borderWidth: 3,
      backgroundColor: gradientBase,
      fill: true,
      tension: 0.35,
      pointBackgroundColor: "#818cf8",
      pointRadius: 4,
    },
  ];

  // Render simulated overlay line if sliders are moved away from zero
  const isSimulated =
    baseCurr !== simCurr || base30 !== sim30 || base90 !== sim90;
  if (isSimulated) {
    datasets.push({
      label: "Simulated Trajectory (KSh)",
      data: [simCurr, sim30, sim60, sim90],
      borderColor: "#f59e0b",
      borderWidth: 2.5,
      borderDash: [6, 6],
      backgroundColor: gradientSim,
      fill: true,
      tension: 0.35,
      pointRadius: 5,
      pointBackgroundColor: "#f59e0b",
    });
  }

  cashFlowChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: ["Today", "In 30 Days", "In 60 Days", "In 90 Days"],
      datasets: datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: true,
          position: "top",
          align: "end",
          labels: {
            color: "#94a3b8",
            font: { size: 11, weight: "600" },
            usePointStyle: true,
            boxWidth: 8,
          },
        },
        tooltip: {
          backgroundColor: "#0f172a",
          titleColor: "#f8fafc",
          bodyColor: "#cbd5e1",
          borderColor: "#334155",
          borderWidth: 1,
          padding: 10,
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${formatKES(ctx.parsed.y)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: "rgba(51, 65, 85, 0.25)" },
          ticks: { color: "#94a3b8", font: { size: 11 } },
        },
        y: {
          grid: { color: "rgba(51, 65, 85, 0.25)" },
          ticks: {
            color: "#94a3b8",
            font: { size: 11 },
            callback: (val) => {
              if (val < 0) {
                return "-KSh " + Math.abs(val).toLocaleString();
              }
              return "KSh " + val.toLocaleString();
            },
          },
        },
      },
    },
  });
}

function resetCsvImport() {
  statementParseId += 1;
  pendingCsvRows = null;
  statementImportUsedOcr = false;
  document.getElementById("csv-file-input").value = "";
  clearConvertedCsvDownload();
  document.getElementById("csv-conversion-message").textContent = "";
  document.getElementById("csv-conversion-status").classList.add("hidden");
  document.getElementById("csv-file-password").value = "";
  document.getElementById("csv-password-panel").classList.add("hidden");
  document.getElementById("csv-progress").textContent = "";
  document.getElementById("csv-progress").classList.add("hidden");
  document.getElementById("csv-preview-panel").classList.add("hidden");
  document.getElementById("csv-preview-rows").replaceChildren();
  document.getElementById("csv-preview-summary").textContent = "";
  document.getElementById("csv-feedback").textContent = "";
  document.getElementById("csv-feedback").classList.add("hidden");
  document.getElementById("csv-import-button").disabled = false;
  document.getElementById("csv-import-button").textContent =
    "Parse CSV locally";
  document.getElementById("csv-import-button").classList.remove("hidden");
  document.getElementById("csv-convert-button").classList.add("hidden");
  document.getElementById("csv-confirm-button").disabled = false;
}

function populateCsvAccounts() {
  const select = document.getElementById("csv-account");
  select.replaceChildren();
  const importableAccounts = currentRecords.accounts.filter(
    (account) => account.account_category !== "loan",
  );
  for (const account of importableAccounts) {
    const option = document.createElement("option");
    option.value = account.id;
    option.textContent = `${accountCategoryLabel(account.account_category)} · ${formatKES(account.current_balance)}`;
    select.appendChild(option);
  }
  if (importableAccounts.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Add a cash pool before importing";
    select.appendChild(option);
  }
  document.getElementById("csv-confirm-button").disabled =
    importableAccounts.length === 0;
}

function showCsvFeedback(message) {
  const feedback = document.getElementById("csv-feedback");
  feedback.textContent = message;
  feedback.classList.remove("hidden");
}

function handleStatementFileSelection() {
  invalidateCsvPreview();
  const file = document.getElementById("csv-file-input").files[0];
  if (!file) return;
  const extension = file.name.split(".").pop().toLowerCase();
  if (extension === "csv") return;

  document.getElementById("csv-import-button").classList.add("hidden");
  if (["pdf", "xls", "xlsx"].includes(extension)) {
    document.getElementById("csv-convert-button").classList.remove("hidden");
    showCsvFeedback(
      "Imports accept CSV files only. Convert this PDF or Excel statement to CSV locally before reviewing it.",
    );
    return;
  }
  document.getElementById("csv-convert-button").classList.add("hidden");
  showCsvFeedback(
    "This system imports CSV files only and can convert PDF or Excel files to CSV. Convert this file to CSV with another tool, then select it here.",
  );
}

async function previewLocalStatement() {
  const fileInput = document.getElementById("csv-file-input");
  const parseButton = document.getElementById("csv-import-button");
  const feedback = document.getElementById("csv-feedback");
  feedback.textContent = "";
  feedback.classList.add("hidden");
  pendingCsvRows = null;
  statementImportUsedOcr = false;
  document.getElementById("csv-preview-panel").classList.add("hidden");
  document.getElementById("csv-confirm-button").disabled = true;
  if (!fileInput.files.length) {
    showCsvFeedback(
      "Select a CSV file to continue. PDF and Excel files must be converted to CSV first.",
    );
    return;
  }
  const file = fileInput.files[0];
  if (file.size > 5 * 1024 * 1024) {
    showCsvFeedback("Statement files must be 5 MB or smaller.");
    return;
  }
  const extension = file.name.split(".").pop().toLowerCase();
  if (extension !== "csv") {
    showCsvFeedback(
      ["pdf", "xls", "xlsx"].includes(extension)
        ? "Imports accept CSV files only. Use Convert PDF or Excel to CSV first."
        : "This system imports CSV files only and can convert PDF or Excel files to CSV.",
    );
    return;
  }

  parseButton.disabled = true;
  parseButton.setAttribute("aria-busy", "true");
  parseButton.textContent = "Parsing locally…";
  const parseId = ++statementParseId;
  try {
    const rows = await parseStatementFile(
      file,
      document.getElementById("csv-file-password").value,
      {
        isCancelled: () => parseId !== statementParseId,
        onOcr: () => {
          statementImportUsedOcr = true;
        },
        onProgress: (message) => {
          if (parseId !== statementParseId) return;
          const progress = document.getElementById("csv-progress");
          progress.textContent = message;
          progress.classList.remove("hidden");
        },
      },
    );
    if (parseId !== statementParseId) return;
    if (!rows.length) {
      showCsvFeedback(
        "No transaction rows were found. Check that the file contains tabular transaction data.",
      );
      return;
    }
    if (rows.length > 1000) {
      showCsvFeedback("Import up to 1,000 transactions at a time.");
      return;
    }
    const fields = Object.keys(rows[0] || {});
    if (!fields.length) {
      showCsvFeedback(
        "The statement has no usable columns. Check its layout and try again.",
      );
      return;
    }
    pendingCsvRows = rows;
    populateCsvColumnOptions(fields);
    const records = getCsvPreviewRecords();
    const validCount = records.filter(
      (record) => record.date && record.amount !== null,
    ).length;
    if (validCount === 0) {
      pendingCsvRows = null;
      throw new Error(
        "No transactions could be validated. Check the statement format and date/amount columns, or upload a text-based PDF/CSV export.",
      );
    }
    if (validCount < Math.ceil(records.length / 2)) {
      pendingCsvRows = null;
      throw new Error(
        `Only ${validCount} of ${records.length} rows could be read as transactions. The document may have an unsupported layout or poor scan quality; no preview was created.`,
      );
    }
    document.getElementById("csv-file-password").value = "";
    document.getElementById("csv-password-panel").classList.add("hidden");
    document
      .getElementById("csv-ocr-warning")
      .classList.toggle("hidden", !statementImportUsedOcr);
    document.getElementById("csv-preview-panel").classList.remove("hidden");
    renderCsvPreview();
  } catch (error) {
    if (parseId !== statementParseId) return;
    showStatementFileError(error, "parse");
  } finally {
    if (parseId === statementParseId) {
      document.getElementById("csv-progress").classList.add("hidden");
      parseButton.disabled = false;
      parseButton.removeAttribute("aria-busy");
      if (
        document
          .getElementById("csv-password-panel")
          .classList.contains("hidden")
      ) {
        parseButton.textContent = "Parse CSV locally";
      }
    }
  }
}

async function convertSelectedStatementToCsv() {
  const fileInput = document.getElementById("csv-file-input");
  const convertButton = document.getElementById("csv-convert-button");
  const parseButton = document.getElementById("csv-import-button");
  const file = fileInput.files[0];
  if (!file) {
    showCsvFeedback("Select a PDF or Excel file to convert.");
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showCsvFeedback("Statement files must be 5 MB or smaller.");
    return;
  }
  const extension = file.name.split(".").pop().toLowerCase();
  if (!["pdf", "xls", "xlsx"].includes(extension)) {
    showCsvFeedback(
      "Only PDF and Excel files can be converted here. Select a CSV to import.",
    );
    return;
  }

  const feedback = document.getElementById("csv-feedback");
  feedback.textContent = "";
  feedback.classList.add("hidden");
  document.getElementById("csv-conversion-status").classList.add("hidden");
  document.getElementById("csv-preview-panel").classList.add("hidden");
  document.getElementById("csv-confirm-button").disabled = true;
  convertButton.disabled = true;
  convertButton.setAttribute("aria-busy", "true");
  convertButton.textContent = "Converting locally…";
  const parseId = ++statementParseId;
  try {
    const rows = await parseStatementFile(
      file,
      document.getElementById("csv-file-password").value,
      {
        isCancelled: () => parseId !== statementParseId,
        onOcr: () => {
          statementImportUsedOcr = true;
        },
        onProgress: (message) => {
          if (parseId !== statementParseId) return;
          const progress = document.getElementById("csv-progress");
          progress.textContent = message;
          progress.classList.remove("hidden");
        },
      },
    );
    if (parseId !== statementParseId) return;
    if (!rows.length || !Object.keys(rows[0] || {}).length) {
      throw new Error(
        "No usable transaction table was found. Check the document layout and try again.",
      );
    }
    if (!statementRowsHaveUsableTransactions(rows)) {
      throw new Error(
        "The document did not contain enough readable transaction dates and amounts to create a reliable CSV. Export a CSV statement from your provider or check the document layout.",
      );
    }
    if (typeof Papa === "undefined") {
      throw new Error(
        "The local CSV parser did not load. Refresh the page and try again.",
      );
    }
    const csv = Papa.unparse(rows);
    if (!csv.trim()) {
      throw new Error(
        "The document did not produce any CSV data. Check its layout and try again.",
      );
    }
    const outputName = `${file.name.replace(/\.(pdf|xls|xlsx)$/i, "")}.csv`;
    const convertedFile = new File([csv], outputName, { type: "text/csv" });
    const transfer = new DataTransfer();
    transfer.items.add(convertedFile);
    fileInput.files = transfer.files;

    const downloadUrl = URL.createObjectURL(convertedFile);
    if (convertedCsvUrl) URL.revokeObjectURL(convertedCsvUrl);
    convertedCsvUrl = downloadUrl;
    const csvDownloadLink = document.getElementById("csv-download-link");
    csvDownloadLink.href = convertedCsvUrl;
    csvDownloadLink.download = outputName;

    document.getElementById("csv-file-password").value = "";
    document.getElementById("csv-password-panel").classList.add("hidden");
    const convertedWithOcr = statementImportUsedOcr;
    parseButton.classList.remove("hidden");
    convertButton.classList.add("hidden");
    convertButton.disabled = false;
    convertButton.removeAttribute("aria-busy");
    convertButton.textContent = "Convert PDF or Excel to CSV";
    await previewLocalStatement();
    if (fileInput.files[0]?.name === outputName) {
      statementImportUsedOcr = convertedWithOcr;
      document
        .getElementById("csv-ocr-warning")
        .classList.toggle("hidden", !convertedWithOcr);
      const status = document.getElementById("csv-conversion-status");
      document.getElementById("csv-conversion-message").textContent =
        `Converted locally to ${outputName}. Download the CSV or review the selected rows below; verify all values before importing.`;
      status.classList.remove("hidden");
    }
  } catch (error) {
    if (parseId !== statementParseId) return;
    showStatementFileError(error, "convert");
  } finally {
    if (parseId === statementParseId) {
      document.getElementById("csv-progress").classList.add("hidden");
      convertButton.disabled = false;
      convertButton.removeAttribute("aria-busy");
      convertButton.textContent = document
        .getElementById("csv-password-panel")
        .classList.contains("hidden")
        ? "Convert PDF or Excel to CSV"
        : "Unlock and convert to CSV";
    }
  }
}

function showStatementFileError(error, action) {
  if (error.code === "MODERN_EXCEL_ENCRYPTION_UNSUPPORTED") {
    document.getElementById("csv-file-password").value = "";
    document.getElementById("csv-password-panel").classList.add("hidden");
    showCsvFeedback(
      "This password-protected Excel format cannot be unlocked in the browser. Save an unlocked copy or export it as CSV. The password was not uploaded.",
    );
  } else if (error.code === "PASSWORD_REQUIRED") {
    document.getElementById("csv-password-panel").classList.remove("hidden");
    document.getElementById("csv-convert-button").textContent =
      "Unlock and convert to CSV";
    document.getElementById("csv-file-password").focus();
    showCsvFeedback(
      "This file is password-protected. Enter its password to continue.",
    );
  } else if (error.code === "INCORRECT_PASSWORD") {
    document.getElementById("csv-password-panel").classList.remove("hidden");
    document.getElementById("csv-file-password").value = "";
    document.getElementById("csv-file-password").focus();
    showCsvFeedback(
      "That password did not unlock the file. Check it and try again.",
    );
  } else {
    document.getElementById("csv-file-password").value = "";
    document.getElementById("csv-password-panel").classList.add("hidden");
    showCsvFeedback(
      error.message ||
        `Could not ${action} this statement. Check the file format and try again.`,
    );
  }
}

async function parseStatementFile(file, password, options = {}) {
  const extension = file.name.split(".").pop().toLowerCase();
  if (extension === "csv") {
    if (typeof Papa === "undefined") {
      throw new Error(
        "The local CSV parser did not load. Refresh the page and try again.",
      );
    }
    return new Promise((resolve, reject) => {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: "greedy",
        complete(results) {
          if (results.errors.length > 0) {
            reject(
              new Error(
                "The CSV could not be read. Check its format and retry.",
              ),
            );
          } else if (!results.meta.fields?.length || results.data.length === 0) {
            reject(
              new Error(
                "The CSV needs a header row and at least one transaction.",
              ),
            );
          } else {
            resolve(results.data);
          }
        },
        error(error) {
          reject(new Error(error.message || "Could not read this CSV file."));
        },
      });
    });
  }

  const data = await file.arrayBuffer();
  if (extension === "xls" || extension === "xlsx") {
    if (typeof XLSX === "undefined") {
      throw new Error(
        "The local Excel parser did not load. Refresh the page and try again.",
      );
    }
    const signature = new Uint8Array(data, 0, Math.min(data.byteLength, 8));
    const isCompoundFile =
      signature.length >= 4 &&
      signature[0] === 0xd0 &&
      signature[1] === 0xcf &&
      signature[2] === 0x11 &&
      signature[3] === 0xe0;
    if (extension === "xlsx" && isCompoundFile) {
      const error = new Error(
        "Modern password-protected Excel workbooks are not supported by this browser parser.",
      );
      error.code = "MODERN_EXCEL_ENCRYPTION_UNSUPPORTED";
      throw error;
    }
    try {
      const workbook = XLSX.read(data, {
        type: "array",
        password: password || undefined,
      });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) throw new Error("The workbook has no worksheets.");
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], {
        defval: "",
        raw: false,
      });
      if (!rows.length)
        throw new Error("The first worksheet has no transaction rows.");
      return rows;
    } catch (error) {
      if (extension === "xls" && isCompoundFile) {
        if (!password) {
          const passwordError = new Error(
            "This Excel file may be password-protected.",
          );
          passwordError.code = "PASSWORD_REQUIRED";
          throw passwordError;
        }
        const passwordError = new Error(
          "The password may be incorrect, or this workbook may use an unsupported encryption method.",
        );
        passwordError.code = "INCORRECT_PASSWORD";
        throw passwordError;
      }
      throw new Error(
        "The Excel file could not be read. It may be damaged or use an unsupported format.",
      );
    }
  }

  if (typeof pdfjsLib === "undefined") {
    throw new Error(
      "The local PDF parser did not load. Refresh the page and try again.",
    );
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  let loadingTask;
  try {
    loadingTask = pdfjsLib.getDocument({ data, password: password || undefined });
    const pdf = await loadingTask.promise;
    if (pdf.numPages > 100) {
      throw new Error("PDF statements must contain 100 pages or fewer.");
    }
    const gridRows = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const textItems = content.items
        .filter((item) => item.str && item.str.trim())
        .map((item) => ({
          text: item.str.trim(),
          x: item.transform[4],
          y: item.transform[5],
          fontSize: Math.abs(item.transform[3]) || 10,
        }))
        .sort((a, b) => b.y - a.y || a.x - b.x);
      const pageRows = [];
      for (const item of textItems) {
        let row = pageRows.find(
          (candidate) => Math.abs(candidate.y - item.y) <= 3,
        );
        if (!row) {
          row = { y: item.y, items: [] };
          pageRows.push(row);
        }
        row.items.push(item);
      }
      for (const row of pageRows) {
        row.items.sort((a, b) => a.x - b.x);
        const cells = [];
        for (const item of row.items) {
          const previous = cells[cells.length - 1];
          const gap = previous ? item.x - previous.right : Infinity;
          if (previous && gap < Math.max(18, item.fontSize * 1.5)) {
            previous.text += ` ${item.text}`;
            previous.right = item.x + item.text.length * item.fontSize * 0.45;
          } else {
            cells.push({
              text: item.text,
              right: item.x + item.text.length * item.fontSize * 0.45,
            });
          }
        }
        if (cells.length > 1) {
          gridRows.push(cells.map((cell) => cell.text));
        }
      }
    }
    const textRows = pdfRowsToRecords(gridRows);
    if (statementRowsHaveUsableTransactions(textRows)) return textRows;
    return await recognizePdfTransactions(pdf, options);
  } catch (error) {
    if (error.name === "PasswordException") {
      const passwordError = new Error("The PDF could not be unlocked.");
      passwordError.code = password
        ? "INCORRECT_PASSWORD"
        : "PASSWORD_REQUIRED";
      throw passwordError;
    }
    if (/OCR|pages/i.test(error.message || "")) {
      throw error;
    }
    throw new Error(
      "The PDF could not be opened or read. It may be damaged, encrypted with an unsupported method, or use an unsupported layout.",
    );
  } finally {
    if (loadingTask) await loadingTask.destroy();
  }
}

function pdfRowsToRecords(gridRows) {
  if (!gridRows.length) return [];
  const headerHints =
    /date|time|description|details|narration|particular|amount|debit|credit|withdrawal|deposit|balance/i;
  const firstRow = gridRows[0];
  const hasHeader =
    firstRow.filter((cell) => headerHints.test(cell)).length >= 2;
  const headers = hasHeader
    ? firstRow.map((cell, index) => cell || `Column ${index + 1}`)
    : Array.from(
        { length: Math.max(...gridRows.map((row) => row.length)) },
        (_, index) => `Column ${index + 1}`,
      );
  const rows = gridRows.filter((row, index) => {
    if (index === 0 && hasHeader) return false;
    return row.filter((cell) => headerHints.test(cell)).length < 2;
  });
  return rows
    .filter((row) => row.some((cell) => cell.trim()))
    .map((row) =>
      Object.fromEntries(
        headers.map((header, index) => [header, row[index] || ""]),
      ),
    );
}

function statementRowsHaveUsableTransactions(rows) {
  if (!rows.length) return false;
  const mapping = inferStatementColumns(rows);
  if (!mapping.date || !mapping.amount) return false;
  const validCount = rows.filter(
    (row) =>
      parseCsvDate(row[mapping.date]) !== null &&
      parseCsvAmount(row[mapping.amount]) !== null,
  ).length;
  return validCount >= Math.ceil(rows.length / 2);
}

async function recognizePdfTransactions(pdf, options) {
  if (typeof Tesseract === "undefined") {
    throw new Error(
      "This PDF appears to be scanned. The local OCR engine did not load; refresh the page and try again.",
    );
  }
  if (pdf.numPages > 20) {
    throw new Error(
      "This scanned PDF has more than 20 pages. For privacy and performance, OCR is limited to 20 pages; export the statement as CSV or split the PDF.",
    );
  }
  options.onOcr?.();

  const progress = document.getElementById("csv-progress");
  progress.textContent =
    "Loading the local OCR engine and English language data…";
  progress.classList.remove("hidden");
  let worker;
  let activePageNumber = 0;
  let mpesaSummaryTotals = null;
  let isMpesaStatement = false;
  try {
    worker = await Tesseract.createWorker("eng", 1, {
      logger(message) {
        const percentage = Number.isFinite(message.progress)
          ? ` ${Math.round(message.progress * 100)}%`
          : "";
        const status = activePageNumber
          ? `Recognizing text · page ${activePageNumber} of ${pdf.numPages}`
          : "Preparing OCR";
        options.onProgress?.(`${status}${percentage}…`);
      },
    });
    const recognizedPages = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (options.isCancelled?.()) return [];
      progress.textContent = `Reading scanned PDF with OCR · page ${pageNumber} of ${pdf.numPages}…`;
      options.onProgress?.(progress.textContent);
      const page = await pdf.getPage(pageNumber);
      activePageNumber = pageNumber;
      const viewport = page.getViewport({ scale: 3 });
      const renderedPage = document.createElement("canvas");
      renderedPage.width = Math.ceil(viewport.width);
      renderedPage.height = Math.ceil(viewport.height);
      const renderContext = renderedPage.getContext("2d");
      if (!renderContext) {
        throw new Error(
          "OCR could not prepare a page image in this browser.",
        );
      }
      await page.render({ canvasContext: renderContext, viewport }).promise;
      if (pageNumber === 1) {
        const summaryCanvas = document.createElement("canvas");
        summaryCanvas.width = renderedPage.width;
        summaryCanvas.height = Math.floor(renderedPage.height * 0.48);
        const summaryContext = summaryCanvas.getContext("2d", {
          willReadFrequently: true,
        });
        if (!summaryContext) {
          throw new Error(
            "OCR could not prepare the statement summary in this browser.",
          );
        }
        summaryContext.drawImage(
          renderedPage,
          0,
          0,
          renderedPage.width,
          summaryCanvas.height,
          0,
          0,
          summaryCanvas.width,
          summaryCanvas.height,
        );
        const summaryResult = await worker.recognize(
          summaryCanvas,
          {},
          {
            text: true,
            blocks: false,
            hocr: false,
            tsv: false,
          },
        );
        const summaryText = summaryResult.data.text;
        isMpesaStatement = /M[\s-]*PESA/i.test(summaryText);
        mpesaSummaryTotals = parseMpesaSummaryTotals(summaryText);
        summaryCanvas.width = 0;
        summaryCanvas.height = 0;
      }
      const cropTop = Math.floor(
        renderedPage.height * (pageNumber === 1 ? 0.45 : 0.15),
      );
      const canvas = document.createElement("canvas");
      canvas.width = renderedPage.width;
      canvas.height = renderedPage.height - cropTop;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) {
        throw new Error(
          "OCR could not prepare a page image in this browser.",
        );
      }
      context.drawImage(
        renderedPage,
        0,
        cropTop,
        renderedPage.width,
        canvas.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
      renderedPage.width = 0;
      renderedPage.height = 0;
      const result = await worker.recognize(
        canvas,
        {},
        {
          text: true,
          blocks: false,
          hocr: false,
          tsv: false,
        },
      );
      recognizedPages.push(result.data.text);
      canvas.width = 0;
      canvas.height = 0;
    }

    const rows = parseOcrStatementTransactions(recognizedPages.join("\n"));
    if (!rows.length) {
      throw new Error(
        "OCR could not identify transaction rows in this scanned PDF. Try a clearer scan or export the statement as CSV.",
      );
    }
    if (!statementRowsHaveUsableTransactions(rows)) {
      throw new Error(
        "OCR found text but could not reliably read transaction dates and amounts. Try a clearer scan or export the statement as CSV.",
      );
    }
    if (isMpesaStatement) {
      if (!mpesaSummaryTotals) {
        throw new Error(
          "OCR could not read the M-PESA summary totals needed to verify the transaction amounts. No preview was created; export the statement as CSV or try a clearer scan.",
        );
      }
      const actual = rows.reduce(
        (totals, row) => {
          const amount = parseCsvAmount(row.Amount);
          if (amount > 0) totals.paidIn += amount;
          if (amount < 0) totals.paidOut += Math.abs(amount);
          return totals;
        },
        { paidIn: 0, paidOut: 0 },
      );
      const paidInTolerance = Math.max(10, mpesaSummaryTotals.paidIn * 0.02);
      const paidOutTolerance = Math.max(10, mpesaSummaryTotals.paidOut * 0.02);
      if (
        Math.abs(actual.paidIn - mpesaSummaryTotals.paidIn) > paidInTolerance ||
        Math.abs(actual.paidOut - mpesaSummaryTotals.paidOut) > paidOutTolerance
      ) {
        throw new Error(
          "OCR read the M-PESA transactions but their totals do not match the statement summary. The amounts may have been misread, so no preview was created. Export as CSV or try a clearer scan.",
        );
      }
    }
    return rows;
  } catch (error) {
    if (error.message?.startsWith("OCR ")) throw error;
    throw new Error(
      `OCR could not process this scanned PDF: ${error.message || "unknown OCR error"}`,
    );
  } finally {
    if (worker) await worker.terminate();
  }
}

function parseMpesaSummaryTotals(text) {
  const totalLine = text
    .split(/\r?\n/)
    .find((line) => /^\s*TOTAL\b/i.test(line));
  if (!totalLine) return null;
  const values = [...totalLine.matchAll(/(\d[\d,]*\.\d{2})/g)]
    .map((match) => Number(match[1].replace(/,/g, "")))
    .filter(Number.isFinite);
  return values.length >= 2
    ? { paidIn: values[0], paidOut: values[1] }
    : null;
}

function parseOcrStatementTransactions(text) {
  const datePattern =
    /\b(?:\d{8}|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{4}[.:/-]\d{4}|\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{1,2}[ -][A-Za-z]{3,9}[ -]\d{4})\b/;
  const amountPattern =
    /[+-]?\s*(?:(?:KSh|KES)\s*)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?/gi;
  const transactions = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (
      /statement period|detailed statement|request date|transaction type|receipt no\.?\s+completion time/i.test(
        line,
      )
    ) {
      continue;
    }
    const dateMatch = line.match(datePattern);
    if (dateMatch && parseCsvDate(dateMatch[0])) {
      current = { date: dateMatch[0], lines: [line] };
      transactions.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }

  return transactions.flatMap((transaction) => {
    const joined = transaction.lines.join(" ");
    const withoutDateAndIds = joined
      .replace(datePattern, " ")
      .replace(/\b(?=[A-Z0-9]{8,12}\b)(?=[A-Z0-9]*\d)[A-Z0-9]+\b/g, " ")
      .replace(/\b\d{6,}\b/g, " ")
      .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, " ");
    const amountText = withoutDateAndIds
      .replace(/\b([OoSsIl]{2,6})\]/g, (match, value) =>
        match.replace(value, normalizeOcrDigits(value)),
      )
      .replace(/\[([OoSsIl\d]{2,6})\]/g, (match, value) =>
        match.replace(value, normalizeOcrDigits(value)),
      )
      .replace(/\b[sS][oO0]{2}\b/g, "5.00")
      .replace(/\b[oO]{3}\b/g, "0.00");
    const amounts = [...amountText.matchAll(amountPattern)]
      .map((match) => {
        const digits = match[0].replace(/[^\d]/g, "");
        const hasDecimal = /[.,]\d{1,2}$/.test(match[0]);
        return digits.length < 2 && !hasDecimal
          ? null
          : parseOcrMoney(match[0]);
      })
      .filter((amount) => amount !== null);
    const transactionAmountCandidates =
      amounts.length > 1 ? amounts.slice(0, -1) : [];
    let amount = transactionAmountCandidates.find(
      (candidate) => candidate !== 0,
    );
    const description = amountText
      .replace(amountPattern, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (
      amount !== undefined &&
      /(?:send money|payment to|transfer to|merchant payment|pay ?bill|buy goods|airtime|withdraw|paid out|charge|fee|purchase|fuliza)/i.test(
        description,
      )
    ) {
      amount = -Math.abs(amount);
    }
    return [
      {
        Date: transaction.date,
        Amount: amount ?? "",
        Description: description.slice(0, 255),
      },
    ];
  });
}

function normalizeOcrDigits(value) {
  return value
    .replace(/[Oo]/g, "0")
    .replace(/[Ss]/g, "5")
    .replace(/[Il]/g, "1");
}

function parseOcrMoney(value) {
  const normalized = normalizeOcrDigits(String(value ?? ""))
    .trim()
    .replace(/^(?:KSh|KES)\s*/i, "")
    .replace(/[\s,]/g, "");
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) && Math.abs(amount) < 1e10 ? amount : null;
}

function invalidateCsvPreview() {
  statementParseId += 1;
  pendingCsvRows = null;
  statementImportUsedOcr = false;
  clearConvertedCsvDownload();
  document.getElementById("csv-conversion-message").textContent = "";
  document.getElementById("csv-conversion-status").classList.add("hidden");
  document.getElementById("csv-file-password").value = "";
  document.getElementById("csv-password-panel").classList.add("hidden");
  document.getElementById("csv-progress").textContent = "";
  document.getElementById("csv-progress").classList.add("hidden");
  document.getElementById("csv-feedback").textContent = "";
  document.getElementById("csv-feedback").classList.add("hidden");
  document.getElementById("csv-import-button").disabled = false;
  document.getElementById("csv-import-button").removeAttribute("aria-busy");
  document.getElementById("csv-import-button").textContent =
    "Parse CSV locally";
  document.getElementById("csv-import-button").classList.remove("hidden");
  document.getElementById("csv-convert-button").disabled = false;
  document.getElementById("csv-convert-button").removeAttribute("aria-busy");
  document.getElementById("csv-convert-button").textContent =
    "Convert PDF or Excel to CSV";
  document.getElementById("csv-preview-panel").classList.add("hidden");
  document.getElementById("csv-ocr-warning").classList.add("hidden");
  document.getElementById("csv-confirm-button").disabled = true;
}

function clearConvertedCsvDownload() {
  if (convertedCsvUrl) URL.revokeObjectURL(convertedCsvUrl);
  convertedCsvUrl = null;
  const downloadLink = document.getElementById("csv-download-link");
  downloadLink.removeAttribute("href");
  downloadLink.removeAttribute("download");
}

function populateCsvColumnOptions(fields) {
  const options = [
    ["csv-date-column", false],
    ["csv-amount-column", false],
    ["csv-description-column", true],
  ];
  for (const [selectId, optional] of options) {
    const select = document.getElementById(selectId);
    select.replaceChildren();
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = optional ? "No description" : "Choose a column";
    select.appendChild(empty);
    for (const field of fields) {
      const option = document.createElement("option");
      option.value = field;
      option.textContent = field;
      select.appendChild(option);
    }
  }
  const mapping = inferStatementColumns(pendingCsvRows);
  document.getElementById("csv-date-column").value = mapping.date || "";
  document.getElementById("csv-amount-column").value = mapping.amount || "";
  document.getElementById("csv-description-column").value =
    mapping.description || "";
}

function inferStatementColumns(rows) {
  const fields = Object.keys(rows[0] || {});
  const dateScores = fields
    .map((field) => ({
      field,
      count: rows.filter((row) => parseCsvDate(row[field]) !== null).length,
      hint: /date|time|completed/i.test(field) ? 1 : 0,
    }))
    .sort((a, b) => b.count - a.count || b.hint - a.hint);
  const amountScores = fields
    .map((field) => ({
      field,
      count: rows.filter((row) => parseCsvAmount(row[field]) !== null).length,
      hint: /amount|paid.?in|withdraw|debit|credit/i.test(field) ? 1 : 0,
    }))
    .sort((a, b) => b.count - a.count || b.hint - a.hint);
  const date = dateScores[0]?.count ? dateScores[0].field : "";
  const amount =
    amountScores.find(
      (candidate) => candidate.field !== date && candidate.count > 0,
    )?.field || "";
  const description =
    fields.find((field) =>
      /description|details|narration|particular|merchant|name/i.test(field),
    ) || "";
  return { date, amount, description };
}

function parseCsvDate(value) {
  const raw = String(value ?? "").trim();
  const format = document.getElementById("csv-date-format").value;
  let year;
  let month;
  let day;
  const compact = raw.match(/^(\d{4})(\d{2})(\d{2})$/);
  const compactRemainder = raw.match(/^(\d{4})[-.:](\d{2})(\d{2})$/);
  const iso = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[T\s].*)?$/);
  const named = raw.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})/);
  if (compact || compactRemainder) {
    [, year, month, day] = compact || compactRemainder;
  } else if (iso && format !== "dmy") {
    [, year, month, day] = iso;
  } else if (dmy && format !== "iso") {
    [, day, month, year] = dmy;
  } else if (named) {
    const monthIndex = new Date(`${named[2]} 1, 2000`).getMonth();
    if (Number.isNaN(monthIndex)) return null;
    [, day, , year] = named;
    month = String(monthIndex + 1);
  } else {
    return null;
  }
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day) ||
    date > new Date()
  ) {
    return null;
  }
  return `${year.padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function parseCsvAmount(value) {
  const normalized = String(value ?? "")
    .trim()
    .replace(/^(?:KSh|KES)\s*/i, "")
    .replace(/\s/g, "");
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const amount = Number(normalized.replace(/,/g, ""));
  return Number.isFinite(amount) && amount !== 0 && Math.abs(amount) < 1e10
    ? amount
    : null;
}

function getCsvPreviewRecords() {
  const dateColumn = document.getElementById("csv-date-column").value;
  const amountColumn = document.getElementById("csv-amount-column").value;
  const descriptionColumn = document.getElementById(
    "csv-description-column",
  ).value;
  if (!dateColumn || !amountColumn) return [];
  const direction = document.getElementById("csv-direction").value;
  const occurrences = new Map();
  return pendingCsvRows.map((row) => {
    const date = parseCsvDate(row[dateColumn]);
    let amount = parseCsvAmount(row[amountColumn]);
    if (amount !== null && direction === "expense") amount = -Math.abs(amount);
    if (amount !== null && direction === "income") amount = Math.abs(amount);
    const description = descriptionColumn
      ? String(row[descriptionColumn] ?? "")
          .trim()
          .slice(0, 255)
      : "";
    const identity = `${date}|${amount?.toFixed(2)}|${description.toLocaleLowerCase()}`;
    const occurrence = occurrences.get(identity) || 0;
    occurrences.set(identity, occurrence + 1);
    return {
      date,
      amount,
      description,
      occurrence,
    };
  });
}

function renderCsvPreview() {
  if (!pendingCsvRows) return;
  const records = getCsvPreviewRecords();
  const invalidCount = records.filter(
    (record) => !record.date || record.amount === null,
  ).length;
  const validRecords = records.filter(
    (record) => record.date && record.amount !== null,
  );
  const income = validRecords
    .filter((record) => record.amount > 0)
    .reduce((sum, record) => sum + record.amount, 0);
  const expenses = validRecords
    .filter((record) => record.amount < 0)
    .reduce((sum, record) => sum + Math.abs(record.amount), 0);
  document.getElementById("csv-preview-summary").textContent =
    `${records.length} rows · ${validRecords.length} valid · ${invalidCount} invalid · ` +
    `${formatKES(income)} income · ${formatKES(expenses)} expenses`;
  if (invalidCount > 0) {
    showCsvFeedback(
      `${invalidCount} row(s) need attention. Correct the date or amount mapping; importing stays disabled until every row is valid.`,
    );
  } else {
    const feedback = document.getElementById("csv-feedback");
    feedback.textContent = "";
    feedback.classList.add("hidden");
  }

  const table = document.getElementById("csv-preview-rows");
  table.replaceChildren();
  for (let index = 0; index < Math.min(records.length, 10); index += 1) {
    const record = records[index];
    const row = document.createElement("tr");
    const values = [
      record.date || "Invalid date",
      record.description || "—",
      record.amount === null
        ? "Invalid amount"
        : formatKES(Math.abs(record.amount)),
      record.amount === null || !record.date
        ? "Review required"
        : record.amount < 0
          ? "Expense"
          : "Income",
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.className = "p-2 text-slate-300";
      cell.textContent = value;
      row.appendChild(cell);
    }
    table.appendChild(row);
  }
  if (records.length > 10) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 4;
    cell.className = "p-2 text-center text-slate-500";
    cell.textContent = `Showing 10 of ${records.length} rows. All rows will be imported after confirmation.`;
    row.appendChild(cell);
    table.appendChild(row);
  }
  document.getElementById("csv-confirm-button").disabled =
    invalidCount > 0 ||
    validRecords.length === 0 ||
    !document.getElementById("csv-date-column").value ||
    !document.getElementById("csv-amount-column").value ||
    !document.getElementById("csv-account").value;
}

async function confirmCsvImport() {
  const button = document.getElementById("csv-confirm-button");
  const records = getCsvPreviewRecords();
  if (
    !pendingCsvRows ||
    records.length === 0 ||
    records.some((record) => !record.date || record.amount === null)
  ) {
    showCsvFeedback(
      "Review the date, amount, and direction mappings before importing.",
    );
    return;
  }
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Saving transactions…";
  let importedCount = 0;
  let duplicateCount = 0;
  try {
    for (let index = 0; index < records.length; index += 50) {
      const result = await sendApiRequest("/api/user/transactions/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: Number(document.getElementById("csv-account").value),
          transactions: records.slice(index, index + 50),
        }),
      });
      importedCount += result.data.importedCount;
      duplicateCount += result.data.duplicateCount;
      button.textContent = `Saving transactions… ${Math.min(index + 50, records.length)}/${records.length}`;
    }
    closeCsvModal();
    showToast(
      `${importedCount} transaction(s) imported; ${duplicateCount} duplicate(s) skipped.`,
    );
    await loadDashboardData();
  } catch (err) {
    showCsvFeedback(
      importedCount || duplicateCount
        ? `${importedCount} transaction(s) imported and ${duplicateCount} duplicates skipped before the import stopped. Repeating the import is safe. ${err.message}`
        : err.message || "Could not import these transactions.",
    );
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.textContent = "Import reviewed transactions";
  }
}

// Minimized Modal Form Handlers
function handleAddAccount(e) {
  if (!editingRecord) {
    const flowStarted =
      document.getElementById("ob-name").value.trim() !== "" ||
      document.getElementById("ob-amount").value !== "" ||
      document.getElementById("ob-expected-date").value !== "" ||
      document.getElementById("ob-type").value !== "expense" ||
      document.getElementById("ob-frequency").value !== "monthly";
    const debtStarted =
      document.getElementById("debt-balance").value !== "" ||
      document.getElementById("debt-min-payment").value !== "";
    const optionalError = validateOptionalDataRecords(flowStarted, debtStarted);
    if (optionalError) {
      e.preventDefault();
      const feedback = document.getElementById("data-modal-feedback");
      feedback.textContent = optionalError;
      feedback.classList.remove("hidden");
      return;
    }
    return runDataForm(
      e,
      () => saveFinancialSetup(flowStarted, debtStarted),
      buildFinancialSetupSuccessMessage(flowStarted, debtStarted),
      { buttonId: "data-modal-save", feedbackId: "data-modal-feedback" },
    );
  }

  return updateFinancialRecord(
    e,
    "account",
    "/api/user/account",
    () => ({
      accountCategory: document.getElementById("acc-category").value,
      currentBalance: Number(document.getElementById("acc-balance").value),
    }),
    "Cash pool updated.",
  );
}

function handleAddObligation(e) {
  if (!editingRecord) {
    e.preventDefault();
    return;
  }
  return updateFinancialRecord(
    e,
    "obligation",
    "/api/user/obligation",
    () => ({
      name: document.getElementById("ob-name").value,
      amount: Number(document.getElementById("ob-amount").value),
      type: document.getElementById("ob-type").value,
      frequency: document.getElementById("ob-frequency").value,
      expectedDate: document.getElementById("ob-expected-date").value || null,
    }),
    "Cash flow updated.",
  );
}

function updateExpectedDateRequirement(frequencyId, dateId) {
  const frequency = document.getElementById(frequencyId);
  const date = document.getElementById(dateId);
  if (!frequency || !date) return;
  const required = frequency.value === "irregular";
  date.required = required;
  date.min = new Date().toISOString().slice(0, 10);
  const indicator = document.getElementById(
    dateId === "ob-ob-expected-date"
      ? "ob-ob-date-required"
      : "ob-date-required",
  );
  indicator?.classList.toggle("hidden", !required);
}

function handleAddDebt(e) {
  if (!editingRecord) {
    e.preventDefault();
    return;
  }
  return updateFinancialRecord(
    e,
    "debt",
    "/api/user/debt",
    () => ({
      outstandingBalance: Number(document.getElementById("debt-balance").value),
      minimumPayment: Number(
        document.getElementById("debt-min-payment").value,
      ),
      dueDay: Number(document.getElementById("debt-due-day").value),
    }),
    "Debt record updated.",
  );
}

function validateOptionalDataRecords(flowStarted, debtStarted) {
  if (flowStarted) {
    const name = document.getElementById("ob-name").value.trim();
    const amount = Number(document.getElementById("ob-amount").value);
    if (
      !name ||
      !document.getElementById("ob-amount").value ||
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      return "To add an income or expense, enter both its name and a positive amount. Or clear those fields to skip this section.";
    }
    if (
      document.getElementById("ob-frequency").value === "irregular" &&
      !document.getElementById("ob-expected-date").value
    ) {
      return "Choose an expected date for a one-off income or expense, or change the frequency to skip the date.";
    }
  }

  if (debtStarted) {
    const balanceValue = document.getElementById("debt-balance").value;
    const paymentValue = document.getElementById("debt-min-payment").value;
    const balance = Number(balanceValue);
    const payment = Number(paymentValue);
    const dueDay = Number(document.getElementById("debt-due-day").value);
    if (
      !balanceValue ||
      !paymentValue ||
      !Number.isFinite(balance) ||
      balance <= 0
    ) {
      return "To add debt, enter a positive total balance and a monthly payment (enter 0 if no payment is due). Or clear both amounts to skip this section.";
    }
    if (
      !Number.isFinite(payment) ||
      payment < 0 ||
      !Number.isInteger(dueDay) ||
      dueDay < 1 ||
      dueDay > 31
    ) {
      return "Enter a non-negative monthly debt payment and a due day from 1 to 31.";
    }
  }
  return null;
}

async function saveFinancialSetup(flowStarted, debtStarted) {
  const savedSections = [];
  await saveSetupSection(
    "account",
    "/api/user/account",
    {
      accountCategory: document.getElementById("acc-category").value,
      currentBalance: Number(document.getElementById("acc-balance").value),
    },
    "cash balance",
    savedSections,
  );

  if (flowStarted) {
    await saveSetupSection(
      "obligation",
      "/api/user/obligation",
      {
        name: document.getElementById("ob-name").value.trim(),
        amount: Number(document.getElementById("ob-amount").value),
        type: document.getElementById("ob-type").value,
        frequency: document.getElementById("ob-frequency").value,
        expectedDate:
          document.getElementById("ob-expected-date").value || null,
      },
      "income/expense flow",
      savedSections,
    );
  }

  if (debtStarted) {
    await saveSetupSection(
      "debt",
      "/api/user/debt",
      {
        outstandingBalance: Number(
          document.getElementById("debt-balance").value,
        ),
        minimumPayment: Number(
          document.getElementById("debt-min-payment").value,
        ),
        dueDay: Number(document.getElementById("debt-due-day").value),
      },
      "debt",
      savedSections,
    );
  }
}

async function saveSetupSection(type, endpoint, payload, label, savedSections) {
  try {
    await saveModalSetupRecord(type, endpoint, payload);
    savedSections.push(label);
  } catch (error) {
    const savedMessage = savedSections.length
      ? `${savedSections.join(" and ")} saved, but ${label} was not`
      : `Could not save ${label}`;
    const retryMessage = savedSections.length
      ? " Retry safely; saved records will be updated, not duplicated."
      : "";
    throw new Error(`${savedMessage}: ${error.message}${retryMessage}`);
  }
}

async function saveModalSetupRecord(type, collectionUrl, payload) {
  const id = dataModalSavedIds[type];
  const response = await sendApiRequest(
    id ? `${collectionUrl}/${encodeURIComponent(id)}` : collectionUrl,
    {
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!id) {
    const createdId = response.data?.id;
    if (createdId == null) {
      throw new Error(
        "The server did not confirm the saved record. Please refresh the dashboard before retrying.",
      );
    }
    dataModalSavedIds[type] = createdId;
  }
}

function buildFinancialSetupSuccessMessage(flowStarted, debtStarted) {
  const saved = ["Cash balance"];
  if (flowStarted) saved.push("cash flow");
  if (debtStarted) saved.push("debt");
  const skipped = [];
  if (!flowStarted) skipped.push("income/expenses");
  if (!debtStarted) skipped.push("debt");
  return `${saved.join(", ")} saved.${skipped.length ? ` Skipped: ${skipped.join(" and ")}.` : ""}`;
}

function handleEditTransaction(e) {
  return updateFinancialRecord(
    e,
    "transaction",
    "/api/user/transaction",
    () => ({
      date: document.getElementById("transaction-date").value,
      amount: Number(document.getElementById("transaction-amount").value),
      description: document.getElementById("transaction-description").value,
    }),
    "Transaction updated.",
  );
}

function updateFinancialRecord(
  event,
  type,
  endpoint,
  getPayload,
  successMessage,
) {
  return runDataForm(
    event,
    async () => {
      if (editingRecord?.type !== type) {
        throw new Error(`Select a ${type} record to edit.`);
      }
      await sendApiRequest(`${endpoint}/${encodeURIComponent(editingRecord.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(getPayload()),
      });
    },
    successMessage,
  );
}

async function runDataForm(event, save, successMessage, options = {}) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = options.buttonId
    ? document.getElementById(options.buttonId)
    : form.querySelector('button[type="submit"]');
  const feedback = document.getElementById(
    options.feedbackId || `${form.id}-feedback`,
  );
  const buttonLabel = button.querySelector("span");
  const originalButtonText = buttonLabel?.textContent || button.innerText;
  const setButtonText = (text) => {
    if (buttonLabel) buttonLabel.textContent = text;
    else button.innerText = text;
  };
  feedback.textContent = "";
  feedback.classList.remove("text-red-300");
  feedback.classList.remove("hidden");
  button.disabled = true;
  setButtonText("Saving…");
  button.setAttribute("aria-busy", "true");

  try {
    await save();
    closeDataModal();
    showToast(successMessage);
    await loadDashboardData();
    return true;
  } catch (err) {
    console.error(`Unable to save ${form.id}:`, err);
    feedback.textContent = err.message || "Could not save. Please try again.";
    feedback.classList.add("text-red-300");
    feedback.setAttribute("role", "alert");
    return false;
  } finally {
    button.disabled = false;
    setButtonText(originalButtonText);
    button.removeAttribute("aria-busy");
  }
}

async function sendDataUpdate(url, payload) {
  return sendApiRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function sendApiRequest(url, options) {
  try {
    const response = await fetch(url, options);
    return await readApiResponse(response);
  } catch (err) {
    throw new Error(err.message || "The request could not be completed.");
  }
}

// Chat Handler
async function handleChatSubmit(e) {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const message = input.value.trim();
  if (!message) return;

  const recentHistory = activeChatHistory.slice(-12);
  appendMessage("user", message);
  input.value = "";

  if (demoMode) {
    appendMessage(
      "assistant",
      "This dashboard uses illustrative sample figures. Create an account and add your own records to get personalized financial guidance.",
    );
    return;
  }
  activeChatHistory.push({ role: "user", content: message });
  activeChatHistory = activeChatHistory.slice(-12);

  const loadingId = appendMessage("system", "Analyzing financial context...");
  const submitButton = document.querySelector(
    "#chat-form button[type='submit']",
  );
  submitButton.disabled = true;
  submitButton.setAttribute("aria-busy", "true");

  try {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        sessionId: chatHistoryEnabled ? activeChatSessionId : null,
        history: chatHistoryEnabled ? [] : recentHistory,
      }),
    });

    const data = await res.json();
    if (!res.ok || data.status !== "success") {
      throw new Error(data.message || "The assistant could not respond.");
    }
    document.getElementById(loadingId)?.remove();

    const replyText =
      typeof data.data.reply === "object"
        ? data.data.reply.reply
        : data.data.reply;
    appendMessage("assistant", replyText, data.data.financialBasis);
    activeChatHistory.push({ role: "assistant", content: replyText });
    activeChatHistory = activeChatHistory.slice(-12);
    if (chatHistoryEnabled) {
      if (data.data.historySaved) {
        activeChatSessionId = data.data.sessionId;
      } else {
        chatHistoryEnabled = false;
        activeChatSessionId = null;
        updateChatHistoryControls();
      }
    }
  } catch (err) {
    document.getElementById(loadingId)?.remove();
    appendMessage(
      "system",
      `${err.message || "Failed to reach server."} Please try again.`,
    );
  } finally {
    submitButton.disabled = false;
    submitButton.removeAttribute("aria-busy");
  }
}

// Quick Prompt Click Handler
function sendQuickPrompt(promptText) {
  const input = document.getElementById("chat-input");
  if (input) {
    input.value = promptText;
    document.getElementById("chat-prompt-chips")?.classList.add("hidden");
    document
      .getElementById("chat-form")
      ?.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  }
}

// Web Speech API Voice Readout
function speakSimulationResult() {
  const title = document.getElementById("sim-status-title")?.innerText || "";
  const text = document.getElementById("sim-status-text")?.innerText || "";
  const runway = document.getElementById("sim-runway-out")?.innerText || "";

  if (!("speechSynthesis" in window)) {
    alert("Audio readout is not supported in this browser.");
    return;
  }

  window.speechSynthesis.cancel();

  const fullText = `${title}. ${text} Your estimated money safety duration is now ${runway}.`;
  const utterance = new SpeechSynthesisUtterance(fullText);
  utterance.rate = 0.95;
  utterance.pitch = 1.0;

  window.speechSynthesis.speak(utterance);
}

// Toggle the dashboard assistant and its floating launcher
function toggleChatDrawer() {
  const gridWrapper = document.getElementById("dashboard-grid-wrapper");
  const chatPanel = document.getElementById("squeezed-chat-panel");
  const triggerBadge = document.getElementById("floating-copilot-badge");

  if (!gridWrapper || !chatPanel) return;

  const isOpen = !chatPanel.classList.contains("hidden");

  if (isOpen) {
    chatPanel.classList.add("hidden");
    chatPanel.removeAttribute("aria-modal");
    gridWrapper.className =
      "w-full grid grid-cols-1 gap-6 transition-all duration-300";
    if (triggerBadge) triggerBadge.classList.remove("hidden");
  } else {
    chatPanel.classList.remove("hidden");
    if (triggerBadge) triggerBadge.classList.add("hidden");
    syncAssistantLayout();
    if (window.innerWidth < 1024) {
      document.getElementById("chat-input")?.focus();
    }
  }
  document.body.classList.toggle(
    "overflow-hidden",
    !isOpen && window.innerWidth < 1024,
  );
  triggerBadge?.setAttribute("aria-expanded", String(!isOpen));
  if (isOpen && window.innerWidth < 1024) {
    triggerBadge?.focus();
  }

  setTimeout(() => {
    if (window.cashFlowChartInstance) {
      window.cashFlowChartInstance.resize();
    }
  }, 320);
}

function syncAssistantLayout() {
  const gridWrapper = document.getElementById("dashboard-grid-wrapper");
  const chatPanel = document.getElementById("squeezed-chat-panel");
  if (!gridWrapper || !chatPanel || chatPanel.classList.contains("hidden")) {
    return;
  }

  if (window.innerWidth < 1024) {
    gridWrapper.className =
      "w-full grid grid-cols-1 gap-6 transition-all duration-300";
    chatPanel.className =
      "fixed inset-x-3 top-20 bottom-3 z-50 w-auto max-h-[calc(100dvh-5.5rem)] bg-slate-900 border border-indigo-500/40 rounded-2xl flex flex-col shadow-2xl";
    chatPanel.setAttribute("aria-modal", "true");
    document.body.classList.add("overflow-hidden");
  } else {
    gridWrapper.className =
      "w-full grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 transition-all duration-300";
    chatPanel.className =
      "w-full lg:w-[360px] bg-slate-900 border border-indigo-500/40 rounded-2xl flex flex-col h-[750px] shadow-2xl sticky top-20 shrink-0";
    chatPanel.removeAttribute("aria-modal");
    document.body.classList.remove("overflow-hidden");
  }
}

async function toggleHistoryView() {
  const activeView = document.getElementById("active-chat-container");
  const historyView = document.getElementById("history-chat-container");
  if (!activeView || !historyView) return;

  if (activeView.classList.contains("hidden")) {
    activeView.classList.remove("hidden");
    historyView.classList.add("hidden");
  } else {
    activeView.classList.add("hidden");
    historyView.classList.remove("hidden");
    await loadArchivedSessions();
    renderArchivedSessions();
  }
}

async function loadArchivedSessions() {
  if (!authToken || demoMode || !chatHistoryEnabled) {
    chatHistorySessions = [];
    return;
  }
  try {
    const result = await readApiResponse(await fetch("/api/ai/conversations"));
    chatHistoryEnabled = result.data.enabled === true;
    chatHistorySessions = result.data.conversations || [];
    updateChatHistoryControls();
  } catch (err) {
    const status = document.getElementById("chat-history-status");
    if (status)
      status.textContent =
        err.message || "Could not load saved conversations.";
  }
}

function renderArchivedSessions() {
  const listContainer = document.getElementById("archived-sessions-list");
  if (!listContainer) return;

  listContainer.replaceChildren();
  updateChatHistoryControls();
  if (chatHistorySessions.length === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "text-slate-500 text-center py-6";
    emptyState.textContent = chatHistoryEnabled
      ? "No saved conversations yet."
      : "History is off. Enable saving in Privacy & your data to restore conversations later.";
    listContainer.appendChild(emptyState);
    return;
  }

  chatHistorySessions.forEach((session) => {
    const row = document.createElement("div");
    row.className =
      "bg-slate-950/60 border border-slate-800 rounded-xl p-3 flex items-start gap-2";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "min-w-0 flex-1 text-left";
    open.addEventListener("click", () => openSavedChatConversation(session.id));
    const date = document.createElement("span");
    date.className = "text-[10px] text-indigo-400 font-semibold block";
    date.textContent = new Date(session.updated_at).toLocaleString();
    const preview = document.createElement("p");
    preview.className = "text-slate-200 text-xs mt-0.5 line-clamp-2";
    preview.textContent = session.title || "Financial consultation";
    open.append(date, preview);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.title = "Delete conversation";
    remove.setAttribute(
      "aria-label",
      `Delete conversation: ${preview.textContent}`,
    );
    remove.className = "text-slate-500 hover:text-red-400 p-1 transition";
    remove.innerHTML =
      '<i class="fa-solid fa-trash text-xs" aria-hidden="true"></i>';
    remove.addEventListener("click", () => deleteChatSession(session.id));
    row.append(open, remove);
    listContainer.appendChild(row);
  });
}

async function openSavedChatConversation(sessionId) {
  try {
    const result = await readApiResponse(
      await fetch(`/api/ai/conversations/${encodeURIComponent(sessionId)}`),
    );
    activeChatSessionId = result.data.id;
    activeChatHistory = result.data.messages || [];
    const messagesEl = document.getElementById("chat-messages");
    messagesEl.replaceChildren();
    activeChatHistory.forEach(({ role, content }) =>
      appendMessage(role, content),
    );
    document.getElementById("history-chat-container").classList.add("hidden");
    document
      .getElementById("active-chat-container")
      .classList.remove("hidden");
  } catch (err) {
    const status = document.getElementById("chat-history-status");
    if (status)
      status.textContent =
        err.message || "Could not restore this conversation.";
  }
}

async function deleteChatSession(sessionId) {
  try {
    await readApiResponse(
      await fetch(`/api/ai/conversations/${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      }),
    );
    chatHistorySessions = chatHistorySessions.filter(
      (session) => String(session.id) !== String(sessionId),
    );
    if (String(activeChatSessionId) === String(sessionId)) startNewChat();
    renderArchivedSessions();
  } catch (err) {
    const status = document.getElementById("chat-history-status");
    if (status)
      status.textContent =
        err.message || "Could not delete this conversation.";
  }
}

async function deleteAllChatHistory() {
  if (
    !window.confirm(
      "Permanently delete all saved assistant conversations?",
    )
  ) {
    return;
  }
  try {
    await readApiResponse(
      await fetch("/api/ai/conversations", { method: "DELETE" }),
    );
    chatHistorySessions = [];
    activeChatSessionId = null;
    activeChatHistory = [];
    resetActiveChatContainer();
    renderArchivedSessions();
  } catch (err) {
    const status = document.getElementById("chat-history-status");
    if (status)
      status.textContent =
        err.message || "Could not delete saved conversations.";
  }
}

function startNewChat() {
  activeChatSessionId = null;
  activeChatHistory = [];
  resetActiveChatContainer();
  document.getElementById("history-chat-container")?.classList.add("hidden");
  document.getElementById("active-chat-container")?.classList.remove("hidden");
}

// Reset Active Chat State for Fresh Opening
function resetActiveChatContainer() {
  const messagesEl = document.getElementById("chat-messages");
  if (!messagesEl) return;

  messagesEl.innerHTML = `
    <div class="bg-slate-800/60 border border-slate-700/50 p-3 rounded-xl text-slate-200 leading-relaxed space-y-1.5">
      <p class="font-semibold text-indigo-300">Jambo! 👋 I am Mutk-G Assistant.</p>
      <p>Ask me about your finances. On mobile, this chat opens as a full-screen panel.</p>
    </div>
    <div id="chat-prompt-chips" class="space-y-1 pt-2">
      <p class="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Suggested Questions:</p>
      <div class="flex flex-col gap-1.5">
        <button onclick="sendQuickPrompt('Can I afford KSh 20,000 for equipment purchase?')" class="text-left text-[11px] bg-slate-800/80 hover:bg-slate-700 text-indigo-300 hover:text-white p-2 rounded-lg border border-indigo-500/20 transition">
          💡 "Can I afford KSh 20k equipment?"
        </button>
        <button onclick="sendQuickPrompt('How do I extend my survival runway to 6 months?')" class="text-left text-[11px] bg-slate-800/80 hover:bg-slate-700 text-indigo-300 hover:text-white p-2 rounded-lg border border-indigo-500/20 transition">
          📈 "How do I extend cash to 6 months?"
        </button>
      </div>
    </div>
  `;
}

// Three.js 3D Background Engine
let landing3DResizeBound = false;
let landing3DUpdateSize = null;

// Three.js 3D Engines (Option 1: Landing Liquidity Network | Option 4: Sample Dashboard Bar Horizon)
let landing3DState = null;
let demo3DState = null;
let shared3DListenersBound = false;

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function stopLanding3D() {
  if (!landing3DState) return;
  if (landing3DState.rafId) cancelAnimationFrame(landing3DState.rafId);
  landing3DState.renderer?.dispose();
  landing3DState = null;
}

function stopDemo3D() {
  if (!demo3DState) return;
  if (demo3DState.rafId) cancelAnimationFrame(demo3DState.rafId);
  demo3DState.renderer?.dispose();
  const canvas = document.getElementById("demo-3d-canvas");
  if (canvas) canvas.classList.add("hidden");
  demo3DState = null;
}

function bindShared3DListeners() {
  if (shared3DListenersBound) return;
  shared3DListenersBound = true;

  window.addEventListener("resize", () => {
    if (landing3DState?.resize) landing3DState.resize();
    if (demo3DState?.resize) demo3DState.resize();
  });

  window.addEventListener("pointermove", (event) => {
    const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    const ny = -((event.clientY / Math.max(1, window.innerHeight)) * 2 - 1);
    if (landing3DState) {
      landing3DState.pointer.x = nx;
      landing3DState.pointer.y = ny;
    }
    if (demo3DState) {
      demo3DState.pointer.x = nx;
      demo3DState.pointer.y = ny;
    }
  });
}

function initLanding3D() {
  stopLanding3D();
  const canvas = document.getElementById("landing-3d-canvas");
  if (!canvas || typeof THREE === "undefined") return;

  const parent = canvas.parentElement;
  if (!parent) return;

  bindShared3DListeners();
  const width = parent.clientWidth || window.innerWidth;
  const height = parent.clientHeight || 500;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
  camera.position.set(0, 0.6, 17);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const networkGroup = new THREE.Group();
  scene.add(networkGroup);

  // Pool & liquidity nodes arranged around a clear center for hero headline legibility
  const nodeSpecs = [
    { pos: [-7.2, 3.2, -1.5], color: 0x10b981, radius: 0.42 }, // M-Pesa
    { pos: [7.4, 2.8, -1.2], color: 0x6366f1, radius: 0.44 },  // Bank
    { pos: [-6.8, -3.4, 0.8], color: 0xf59e0b, radius: 0.36 }, // Cash pool
    { pos: [6.6, -3.1, 0.5], color: 0x38bdf8, radius: 0.36 },  // Forecast node
    { pos: [-9.5, -0.3, -3.0], color: 0x818cf8, radius: 0.25 },
    { pos: [9.3, -0.4, -2.8], color: 0x34d399, radius: 0.25 },
    { pos: [-3.8, 5.2, -3.5], color: 0x6366f1, radius: 0.22 },
    { pos: [4.1, 5.0, -3.5], color: 0x10b981, radius: 0.22 },
    { pos: [-4.2, -5.2, -2.5], color: 0x38bdf8, radius: 0.22 },
    { pos: [4.0, -5.1, -2.5], color: 0xf59e0b, radius: 0.22 },
  ];

  const nodes = nodeSpecs.map((spec, idx) => {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(spec.radius, 20, 20),
      new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.85,
      }),
    );
    mesh.position.set(...spec.pos);
    networkGroup.add(mesh);

    const halo = new THREE.Mesh(
      new THREE.RingGeometry(spec.radius * 1.35, spec.radius * 1.62, 28),
      new THREE.MeshBasicMaterial({
        color: spec.color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.35,
      }),
    );
    halo.position.copy(mesh.position);
    networkGroup.add(halo);

    return {
      mesh,
      halo,
      basePos: new THREE.Vector3(...spec.pos),
      phase: idx * 0.85,
    };
  });

  const links = [
    [0, 1, 0x10b981],
    [0, 2, 0x10b981],
    [1, 3, 0x6366f1],
    [2, 3, 0x38bdf8],
    [0, 4, 0x818cf8],
    [1, 5, 0x34d399],
    [0, 6, 0x6366f1],
    [1, 7, 0x10b981],
    [2, 8, 0x38bdf8],
    [3, 9, 0xf59e0b],
  ];

  const curves = [];
  for (const [aIdx, bIdx, colorHex] of links) {
    const start = nodes[aIdx].basePos;
    const end = nodes[bIdx].basePos;
    const mid = start
      .clone()
      .add(end)
      .multiplyScalar(0.5)
      .add(new THREE.Vector3(0, 0.9, -1.8));
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const points = curve.getPoints(36);
    const lineGeo = new THREE.BufferGeometry().setFromPoints(points);
    const lineMat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.28,
    });
    networkGroup.add(new THREE.Line(lineGeo, lineMat));
    curves.push({ curve, colorHex });
  }

  // Luminous pulses traveling along liquidity streams
  const pulseCount = curves.length * 2;
  const pulsePositions = new Float32Array(pulseCount * 3);
  const pulseGeo = new THREE.BufferGeometry();
  pulseGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(pulsePositions, 3),
  );
  const pulseMat = new THREE.PointsMaterial({
    size: 0.28,
    color: 0xa7f3d0,
    transparent: true,
    opacity: 0.85,
  });
  const pulses = new THREE.Points(pulseGeo, pulseMat);
  networkGroup.add(pulses);

  // Subtle ambient dust motes
  const moteCount = 70;
  const motePositions = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount * 3; i += 3) {
    motePositions[i] = (Math.random() - 0.5) * 26;
    motePositions[i + 1] = (Math.random() - 0.5) * 16;
    motePositions[i + 2] = (Math.random() - 0.5) * 14 - 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute(
    "position",
    new THREE.BufferAttribute(motePositions, 3),
  );
  const moteMat = new THREE.PointsMaterial({
    size: 0.14,
    color: 0x818cf8,
    transparent: true,
    opacity: 0.45,
  });
  networkGroup.add(new THREE.Points(moteGeo, moteMat));

  landing3DState = {
    rafId: null,
    renderer,
    pointer: { x: 0, y: 0 },
    resize: () => {
      const nextW = parent.clientWidth || window.innerWidth;
      const nextH = parent.clientHeight || 500;
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    },
  };

  const reduced = prefersReducedMotion();
  let t = 0;

  function renderFrame() {
    t += reduced ? 0 : 0.012;

    nodes.forEach((node) => {
      const offsetY = reduced ? 0 : Math.sin(t * 1.4 + node.phase) * 0.22;
      const offsetX = reduced ? 0 : Math.cos(t * 1.1 + node.phase) * 0.14;
      node.mesh.position.set(
        node.basePos.x + offsetX,
        node.basePos.y + offsetY,
        node.basePos.z,
      );
      node.halo.position.copy(node.mesh.position);
      node.halo.rotation.z = t * 0.6 + node.phase;
    });

    const attr = pulseGeo.getAttribute("position");
    for (let i = 0; i < pulseCount; i += 1) {
      const curve = curves[i % curves.length].curve;
      const streamOffset = i < curves.length ? 0 : 0.5;
      const u = reduced
        ? streamOffset
        : (t * 0.16 + streamOffset + (i % 4) * 0.08) % 1;
      const pt = curve.getPoint(u);
      attr.setXYZ(i, pt.x, pt.y, pt.z);
    }
    attr.needsUpdate = true;

    const targetRotY = reduced ? 0 : landing3DState.pointer.x * 0.14;
    const targetRotX = reduced ? 0 : -landing3DState.pointer.y * 0.09;
    networkGroup.rotation.y += (targetRotY - networkGroup.rotation.y) * 0.06;
    networkGroup.rotation.x += (targetRotX - networkGroup.rotation.x) * 0.06;

    renderer.render(scene, camera);
    if (!reduced && landing3DState) {
      landing3DState.rafId = requestAnimationFrame(renderFrame);
    }
  }

  renderFrame();
}

function initDemo3D() {
  stopDemo3D();
  const canvas = document.getElementById("demo-3d-canvas");
  if (!canvas || typeof THREE === "undefined") return;

  canvas.classList.remove("hidden");
  bindShared3DListeners();

  const width = canvas.clientWidth || window.innerWidth;
  const height = canvas.clientHeight || Math.max(400, window.innerHeight - 64);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
  camera.position.set(0, 5.2, 16);
  camera.lookAt(0, 0.5, 0);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const horizonGroup = new THREE.Group();
  scene.add(horizonGroup);

  const cols = 14;
  const rows = 4;
  const bars = [];
  const barGeo = new THREE.BoxGeometry(0.62, 1, 0.62);

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const ratio = c / (cols - 1);
      const isPositiveZone = ratio >= 0.45;
      const mat = new THREE.MeshBasicMaterial({
        color: isPositiveZone ? 0x10b981 : 0x6366f1,
        wireframe: true,
        transparent: true,
        opacity: 0.22,
      });
      const mesh = new THREE.Mesh(barGeo, mat);
      const x = (c - (cols - 1) / 2) * 1.35;
      const z = (r - (rows - 1) / 2) * 1.9 - 1.5;
      const baseHeight = 0.7 + ((c * 3 + r * 5) % 7) * 0.28;
      mesh.position.set(x, baseHeight / 2 - 2.2, z);
      mesh.scale.y = baseHeight;
      horizonGroup.add(mesh);
      bars.push({
        mesh,
        x,
        z,
        baseHeight,
        phase: c * 0.45 + r * 0.7,
      });
    }
  }

  demo3DState = {
    rafId: null,
    renderer,
    pointer: { x: 0, y: 0 },
    resize: () => {
      const nextW = canvas.clientWidth || window.innerWidth;
      const nextH =
        canvas.clientHeight || Math.max(400, window.innerHeight - 64);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    },
  };

  const reduced = prefersReducedMotion();
  let t = 0;

  function renderDemoFrame() {
    t += reduced ? 0 : 0.018;

    bars.forEach((bar) => {
      const wave = reduced
        ? 0
        : Math.sin(t + bar.phase) * 0.35 +
          Math.cos(t * 0.7 + bar.x * 0.35) * 0.2;
      const h = Math.max(0.35, bar.baseHeight + wave);
      bar.mesh.scale.y = h;
      bar.mesh.position.y = h / 2 - 2.4;
    });

    const targetRotY = reduced ? 0 : demo3DState.pointer.x * 0.12;
    horizonGroup.rotation.y += (targetRotY - horizonGroup.rotation.y) * 0.05;

    renderer.render(scene, camera);
    if (!reduced && demo3DState) {
      demo3DState.rafId = requestAnimationFrame(renderDemoFrame);
    }
  }

  renderDemoFrame();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineMarkdown(escapedText) {
  return escapedText
    .replace(
      /\*\*([^*]+)\*\*/g,
      "<strong class='font-semibold text-white'>$1</strong>",
    )
    .replace(
      /`([^`]+)`/g,
      "<code class='rounded bg-slate-800 px-1 py-0.5 text-[11px] text-indigo-200'>$1</code>",
    );
}

function formatAssistantMarkdown(rawText) {
  const normalized = String(rawText ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";

  const lines = normalized.split("\n");
  const blocks = [];
  let listType = null; // "ul" | "ol" | null
  let listItems = [];

  const flushList = () => {
    if (!listType || listItems.length === 0) return;
    const tag = listType === "ol" ? "ol" : "ul";
    const listClass =
      listType === "ol"
        ? "mt-1.5 list-decimal space-y-1 pl-4 text-slate-200"
        : "mt-1.5 list-disc space-y-1 pl-4 text-slate-200";
    blocks.push(`<${tag} class="${listClass}">${listItems.join("")}</${tag}>`);
    listType = null;
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    const bulletMatch = line.match(/^(?:[-*•])\s+(.*)$/);
    const orderedMatch = line.match(/^\d+\.\s+(.*)$/);

    if (bulletMatch) {
      if (listType && listType !== "ul") flushList();
      listType = "ul";
      listItems.push(
        `<li>${formatInlineMarkdown(escapeHtml(bulletMatch[1]))}</li>`,
      );
    } else if (orderedMatch) {
      if (listType && listType !== "ol") flushList();
      listType = "ol";
      listItems.push(
        `<li>${formatInlineMarkdown(escapeHtml(orderedMatch[1]))}</li>`,
      );
    } else {
      flushList();
      blocks.push(
        `<p class="leading-relaxed text-slate-200">${formatInlineMarkdown(escapeHtml(line))}</p>`,
      );
    }
  }

  flushList();
  return blocks.join("");
}

function appendMessage(role, text, financialBasis = null) {
  const container = document.getElementById("chat-messages");
  const msgDiv = document.createElement("div");
  const msgId =
    "msg-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
  msgDiv.id = msgId;
  msgDiv.dataset.messageRole = role;

  if (role === "user") {
    msgDiv.className =
      "bg-indigo-600 text-white p-3 rounded-xl max-w-[85%] ml-auto shadow-md";
  } else if (role === "assistant") {
    msgDiv.className =
      "bg-slate-700/60 border border-slate-600/40 text-slate-200 p-3 rounded-xl max-w-[85%] space-y-2 text-xs";
  } else {
    msgDiv.className = "text-slate-400 text-xs italic text-center my-2";
  }

  if (role === "assistant") {
    const body = document.createElement("div");
    body.className = "space-y-1.5";
    body.innerHTML = formatAssistantMarkdown(text);
    msgDiv.appendChild(body);
  } else {
    const messageText = document.createElement("p");
    messageText.textContent = text;
    msgDiv.appendChild(messageText);
  }

  if (role === "assistant" && financialBasis) {
    const details = document.createElement("details");
    details.className =
      "mt-2 border-t border-slate-600/50 pt-2 text-[11px]";
    const summary = document.createElement("summary");
    summary.className = "cursor-pointer text-indigo-300";
    summary.textContent = "What this answer uses";
    details.appendChild(summary);
    for (const [key, heading] of [
      ["recorded", "Recorded data"],
      ["calculations", "Calculations"],
      ["assumptions", "Assumptions & limitations"],
    ]) {
      const section = document.createElement("div");
      section.className = "mt-2";
      const title = document.createElement("p");
      title.className = "font-semibold text-slate-200";
      title.textContent = heading;
      section.appendChild(title);
      const list = document.createElement("ul");
      list.className = "mt-1 list-disc space-y-1 pl-4";
      for (const statement of financialBasis[key] || []) {
        const item = document.createElement("li");
        item.textContent = statement;
        list.appendChild(item);
      }
      section.appendChild(list);
      details.appendChild(section);
    }
    msgDiv.appendChild(details);
  }
  container.appendChild(msgDiv);
  container.scrollTop = container.scrollHeight;

  return msgId;
}
