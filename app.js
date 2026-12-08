import {
  addTeamMember,
  listTeam,
  listDriverJobs,
  loadProfile,
  loadWorkspace,
  loginWithPassword,
  logoutFromFirebase,
  ownerEmail,
  registerPassword,
  resetPassword,
  readDriverJob,
  recordDriverJob,
  saveEventAssignment,
  saveWorkspace,
  watchAuth,
} from "./firebase.js?v=1.0.0";
import { renderDriverJob, renderOperationLog, stageLabels, updateOperation } from "./operations.js?v=1.0.0";

const defaultAccessories = ["Cabos de força", "Cabos reserva", "Caixa de passagem", "Quadro de distribuição", "Aterramento", "Extintor", "Ferramentas", "EPIs", "Operador técnico", "ART", "Munck / guindaste"];
const defaultCostCategories = ["Combustível", "Pedágio", "Equipe", "Alimentação", "Hospedagem", "Manutenção", "Outros"];
const defaultTemplates = {
  quote: "Proposta sujeita à disponibilidade do equipamento. Horas excedentes e alterações de escopo serão cobradas separadamente. Validade desta proposta: 15 dias.",
  contract: "Montagem, desmontagem, combustível, segurança do equipamento, horas excedentes, cancelamento e responsabilidades seguirão as condições comerciais aprovadas.",
  checklist: "Marque os itens conforme forem separados e conferidos.",
};

const seed = {
  settings: {
    companyName: "DR Geradores",
    baseAddress: "Rua Gabriel Carone, 107 - Pitangueiras/SP",
    whatsapp: "5516991919231",
    fuelPrice: 6.2,
    truckKmPerLiter: 4,
    defaultKmPrice: 5.5,
  },
  generators: [
    { id: "g125", name: "Gerador 125 kVA", kva: 125, voltages: ["220 V", "380 V"], phases: ["Bifásico", "Trifásico"], litersHour: 14, extraHour: 200, status: "Disponível" },
    { id: "g180", name: "Gerador 180 kVA", kva: 180, voltages: ["220 V", "380 V", "440 V"], phases: ["Trifásico"], litersHour: 18, extraHour: 300, status: "Disponível" },
    { id: "g260", name: "Gerador 260 kVA", kva: 260, voltages: ["220 V", "380 V", "440 V"], phases: ["Trifásico"], litersHour: 24, extraHour: 500, status: "Disponível" },
  ],
  clients: [],
  quotes: [],
  extraCosts: [],
};

let db;
let route = "home";
let calendarCursor = new Date(2026, 10, 1);
let selectedCalendarDate = "2026-11-10";
let quoteFilter = "Todos";
let quoteSearch = "";
let wizard = null;
let toastTimer = null;
let cloudUser = null;
let cloudSaveTimer = null;
let profile = null;
let authRun = 0;
let firstAccess = false;
let authBusy = false;
let catalogSaving = false;
let selectedJob = null;
let driverBusy = false;
let teamDrivers = [];

const main = document.querySelector("#mainContent");
const drawer = document.querySelector("#drawer");
const overlay = document.querySelector("#overlay");
const sideNav = document.querySelector("#sideNav");
const menuButton = document.querySelector("#menuButton");
const closeMenuButton = document.querySelector("#closeMenuButton");
const desktopLayout = window.matchMedia("(min-width: 760px)");
const toast = document.querySelector("#toast");
const loginForm = document.querySelector("#loginForm");
const authGate = document.querySelector("#authGate");
const authMessage = document.querySelector("#authMessage");

function saveDb(message) {
  return scheduleCloudSave(message);
}

function setCloudStatus(status, label) {
  const element = document.querySelector("#cloudStatus");
  if (!element) return;
  element.className = `cloud-status ${status || ""}`;
  element.querySelector("strong").textContent = label;
}

function scheduleCloudSave(message, change) {
  if (profile?.role !== "admin") return;
  const user = cloudUser;
  const pendingSnapshot = change ? null : structuredClone(db);
  setCloudStatus("syncing", "Salvando");
  cloudSaveTimer = (cloudSaveTimer || Promise.resolve()).then(async () => {
    if (cloudUser !== user) return false;
    try {
      const snapshot = pendingSnapshot ?? structuredClone(db);
      if (change) change(snapshot);
      await saveWorkspace(snapshot);
      if (cloudUser !== user) return false;
      if (change) change(db);
      setCloudStatus("online", "Sincronizado");
      if (message) showToast(message);
      return true;
    } catch (error) {
      console.error(error);
      setCloudStatus("", "Sem sincronizar");
      showToast(error.code === "permission-denied" ? "O Firestore negou a gravação. Confira as regras de administrador." : "O Firebase não confirmou a gravação.");
      return false;
    }
  });
  return cloudSaveTimer;
}

function authControls(disabled) {
  for (const button of authGate.querySelectorAll("button")) button.disabled = disabled;
}

async function initializeCloud() {
  watchAuth(async user => {
    const run = ++authRun;
    cloudUser = null;
    profile = null;
    db = undefined;
    selectedJob = null;
    teamDrivers = [];
    document.querySelector("#driverJobs").replaceChildren();
    closeDrawer();
    document.querySelector("#app").classList.add("hidden");
    document.querySelector("#driverPanel").classList.add("hidden");
    main.replaceChildren();
    authGate.classList.remove("hidden");
    if (!user) {
      if (!authBusy) authControls(false);
      if (authMessage.textContent === "Conectando ao Firebase…") authMessage.textContent = "";
      return;
    }
    if (firstAccess && authBusy) return;
    authControls(true);
    authMessage.textContent = "Verificando seu acesso…";
    try {
      if (!user.emailVerified) throw new Error("Confirme o e-mail enviado pelo Firebase e entre novamente.");
      const access = await loadProfile(user);
      if (!access?.active || !["admin", "driver"].includes(access.role)) {
        throw new Error("Seu acesso ainda precisa ser cadastrado pela DR Geradores.");
      }
      const remote = access.role === "admin" ? await loadWorkspace() : null;
      if (run !== authRun) return;
      cloudUser = user;
      profile = access;
      authGate.classList.add("hidden");
      if (access.role === "driver") {
        document.querySelector("#driverIdentity").textContent = access.name;
        document.querySelector("#driverPanel").classList.remove("hidden");
        showDriverJobs();
        return;
      }
      db = remote ?? structuredClone(seed);
      document.querySelector("#app").classList.remove("hidden");
      setCloudStatus("online", "Sincronizado");
      go("home");
    } catch (error) {
      if (run !== authRun) return;
      authMessage.textContent = error.code
        ? "Não foi possível verificar seu acesso. Confira a conexão e a configuração do Firebase."
        : error.message;
      await logoutFromFirebase();
    } finally {
      if (!authBusy) authControls(false);
    }
  });
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.remove("hidden");
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 2800);
}

function money(value = 0) {
  return Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function number(value) { return Number(value || 0); }

function dateFromIso(value) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function dateLabel(value, options = { day: "2-digit", month: "2-digit", year: "numeric" }) {
  const date = dateFromIso(value);
  return date ? date.toLocaleDateString("pt-BR", options) : "—";
}

function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>'"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function clientOf(quote) { return db.clients.find(item => item.id === quote.clientId) || { name: "Cliente não informado", phone: "" }; }
function generatorOf(quote) { return db.generators.find(item => item.id === quote.generatorId) || { name: "Gerador não informado", litersHour: 0 }; }

function quoteTotals(quote) {
  const freightRevenue = quote.freightWaived ? 0 : number(quote.freightCharge);
  const revenue = number(quote.rentalValue) + freightRevenue + number(quote.emergencyFee) - number(quote.discount);
  const freightFuelLiters = number(quote.distanceKm) * number(quote.trips || 1) / Math.max(number(quote.truckKmPerLiter || db.settings.truckKmPerLiter), 0.1);
  const freightFuelCost = freightFuelLiters * number(quote.fuelPrice ?? db.settings.fuelPrice);
  const generatorFuelCost = number(quote.fuelLitersGenerator) * number(quote.fuelPriceGenerator || db.settings.fuelPrice);
  const internalCost = freightFuelCost + generatorFuelCost + number(quote.tolls) + number(quote.otherCostValue);
  return { revenue, freightFuelLiters, freightFuelCost, generatorFuelCost, internalCost, result: revenue - internalCost, balance: revenue - number(quote.paid) };
}

function statusClass(status) {
  if (["Confirmado", "Pago", "Disponível"].includes(status)) return "success";
  if (["Vencido", "Cancelado", "Manutenção"].includes(status)) return "danger";
  if (["Pendente", "Parcial"].includes(status)) return "pending";
  return "neutral";
}

function setMenuOpen(open) {
  sideNav.classList.toggle("open", open);
  document.body.classList.toggle("menu-open", open);
  menuButton.setAttribute("aria-expanded", String(open));
  if (!overlay.dataset.drawer) overlay.classList.toggle("hidden", !open);
}

function go(nextRoute) {
  route = nextRoute;
  document.querySelectorAll("[data-route]").forEach(button => button.classList.toggle("active", button.dataset.route === route));
  setMenuOpen(false);
  render();
  main.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function render() {
  if (route === "users") { renderUsers(); return; }
  const pages = { home: renderHome, calendar: renderCalendar, quotes: renderQuotes, finance: renderFinance, clients: renderClients, generators: renderGenerators, settings: renderSettings };
  main.innerHTML = (pages[route] || renderHome)();
}

function renderUsers() {
  if (profile?.role !== "admin") return;
  main.innerHTML = `<div class="page-head"><div><h1>Usuários</h1><p>Cadastre quem pode acessar o sistema.</p></div></div>
    <form id="teamForm" class="panel form-grid team-form">
      <div class="field"><label for="teamName">Nome completo</label><input id="teamName" name="name" autocomplete="off" maxlength="100" required></div>
      <div class="field"><label for="teamEmail">E-mail</label><input id="teamEmail" name="email" type="email" maxlength="254" required></div>
      <div class="field"><label for="teamRole">Perfil</label><select id="teamRole" name="role"><option value="driver">Motorista</option><option value="admin">Administrador</option></select></div>
      <button type="submit" class="primary-button">Cadastrar usuário</button>
      <div id="teamStatus" role="status"></div>
    </form>
    <h2>Usuários cadastrados</h2><div id="teamList" class="record-list team-list" aria-live="polite">Carregando…</div>`;
  refreshTeamList();
}

async function refreshTeamList() {
  const container = document.querySelector("#teamList");
  if (!container) return;
  try {
    const team = await listTeam();
    container.innerHTML = `<article class="list-card"><h3>Administrador principal</h3><p>${escapeHtml(ownerEmail)}</p><span class="badge success">Administrador</span></article>`
      + team.map(member => `<article class="list-card"><h3>${escapeHtml(member.name)}</h3><p>${escapeHtml(member.email)}</p><span class="badge neutral">${member.role === "admin" ? "Administrador" : "Motorista"}</span></article>`).join("");
  } catch {
    container.textContent = "Não foi possível carregar os usuários.";
  }
}

function renderHome() {
  const quotes = [...db.quotes].sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  const month = "2026-11";
  const monthQuotes = quotes.filter(q => q.eventDate.startsWith(month));
  const revenue = monthQuotes.reduce((sum, q) => sum + quoteTotals(q).revenue, 0);
  const received = monthQuotes.reduce((sum, q) => sum + number(q.paid), 0);
  const pending = monthQuotes.reduce((sum, q) => sum + Math.max(quoteTotals(q).balance, 0), 0);
  const upcoming = quotes.filter(q => q.eventDate >= "2026-11-10").slice(0, 4);
  return `
    <section class="hero">
      <div class="hero-content">
        <span class="eyebrow">Painel da operação</span>
        <h1>Bom trabalho, equipe DR!</h1>
        <p>Acompanhe eventos, pagamentos e equipamentos em um só lugar.</p>
      </div>
    </section>
    <section class="quick-grid" aria-label="Ações rápidas">
      <button class="quick-card primary" data-action="new-quote"><span class="quick-icon">＋</span><strong>Novo orçamento</strong><small>Criar em etapas</small></button>
      <button class="quick-card" data-route="calendar"><span class="quick-icon">▦</span><strong>Ver agenda</strong><small>${upcoming.length} próximos eventos</small></button>
      <button class="quick-card" data-route="clients"><span class="quick-icon">♙</span><strong>Novo cliente</strong><small>Cadastro rápido</small></button>
      <button class="quick-card" data-route="finance"><span class="quick-icon">R$</span><strong>Recebimentos</strong><small>${money(pending)} pendentes</small></button>
    </section>
    <div class="section-title"><h2>Resumo de novembro</h2><button class="text-button" data-route="finance">Detalhes</button></div>
    <section class="metric-grid">
      <article class="metric-card"><span class="metric-label">Faturamento previsto</span><strong class="metric-value">${money(revenue)}</strong><span class="metric-trend">${monthQuotes.length} eventos</span></article>
      <article class="metric-card"><span class="metric-label">Já recebido</span><strong class="metric-value">${money(received)}</strong><span class="metric-trend">Entradas confirmadas</span></article>
      <article class="metric-card alert"><span class="metric-label">A receber</span><strong class="metric-value">${money(pending)}</strong><span class="metric-trend">Acompanhar vencimentos</span></article>
      <article class="metric-card"><span class="metric-label">Geradores livres</span><strong class="metric-value">${db.generators.filter(g => g.status === "Disponível").length}</strong><span class="metric-trend">de ${db.generators.length} cadastrados</span></article>
    </section>
    <div class="section-title"><h2>Próximos eventos</h2><button class="text-button" data-route="calendar">Ver agenda</button></div>
    <section class="panel">
      <div class="event-list">${upcoming.length ? upcoming.map(eventRow).join("") : "<p>Nenhum evento futuro cadastrado.</p>"}</div>
    </section>`;
}

function eventRow(quote) {
  const date = dateFromIso(quote.eventDate);
  return `<article class="event-row" data-action="open-quote" data-id="${quote.id}">
    <div class="event-date"><strong>${String(date.getDate()).padStart(2, "0")}</strong><span>${date.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}</span></div>
    <div class="event-info"><strong>${escapeHtml(quote.eventName)}</strong><small>${escapeHtml(clientOf(quote).name)} · ${escapeHtml(quote.city)}</small></div>
    <span class="badge ${statusClass(quote.status)}">${quote.status}</span>
  </article>`;
}

function renderCalendar() {
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  const first = new Date(year, month, 1);
  const startDay = first.getDay();
  const gridStart = new Date(year, month, 1 - startDay);
  const days = Array.from({ length: 42 }, (_, index) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index));
  const selectedEvents = db.quotes.filter(q => q.eventDate === selectedCalendarDate);
  return `<div class="page-head"><div><h1>Agenda</h1><p>Eventos, reservas e compromissos</p></div><button class="primary-button desktop-only" data-action="new-quote">Novo evento</button></div>
    <section class="panel calendar-shell">
      <div class="calendar-head"><button data-action="calendar-prev" aria-label="Mês anterior">‹</button><strong>${calendarCursor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</strong><button data-action="calendar-next" aria-label="Próximo mês">›</button></div>
      <div class="calendar-grid">
        ${["DOM","SEG","TER","QUA","QUI","SEX","SÁB"].map(day => `<span class="calendar-weekday">${day}</span>`).join("")}
        ${days.map(day => {
          const iso = isoDate(day);
          const hasEvent = db.quotes.some(q => q.eventDate === iso);
          return `<button class="calendar-day ${day.getMonth() !== month ? "outside" : ""} ${iso === "2026-11-10" ? "today" : ""} ${hasEvent ? "has-event" : ""} ${iso === selectedCalendarDate ? "selected" : ""}" data-action="calendar-select" data-date="${iso}">${day.getDate()}</button>`;
        }).join("")}
      </div>
    </section>
    <div class="section-title"><h2>${dateLabel(selectedCalendarDate, { weekday: "long", day: "2-digit", month: "long" })}</h2><span class="badge neutral">${selectedEvents.length} evento(s)</span></div>
    <section class="panel"><div class="event-list">${selectedEvents.length ? selectedEvents.map(eventRow).join("") : "<p style='color:var(--muted)'>Nenhum evento nesta data. Toque em <strong>Novo</strong> para cadastrar.</p>"}</div></section>`;
}

function renderQuotes() {
  const filtered = db.quotes.filter(q => {
    const text = `${q.number} ${q.eventName} ${clientOf(q).name}`.toLowerCase();
    return (quoteFilter === "Todos" || q.status === quoteFilter) && text.includes(quoteSearch.toLowerCase());
  });
  return `<div class="page-head"><div><h1>Orçamentos</h1><p>Da proposta ao encerramento</p></div><button class="primary-button desktop-only" data-action="new-quote">Novo orçamento</button></div>
    <div class="search-box"><input id="quoteSearch" type="search" value="${escapeHtml(quoteSearch)}" placeholder="Buscar cliente, evento ou número" aria-label="Buscar orçamentos" /></div>
    <div class="toolbar">${["Todos", "Pendente", "Confirmado", "Cancelado"].map(item => `<button class="filter-button ${quoteFilter === item ? "active" : ""}" data-action="quote-filter" data-filter="${item}">${item}</button>`).join("")}</div>
    <section class="record-list">${filtered.length ? filtered.map(quoteCard).join("") : `<div class="panel"><strong>Nenhum orçamento encontrado.</strong></div>`}</section>`;
}

function quoteCard(quote) {
  const totals = quoteTotals(quote);
  return `<article class="list-card">
    <div class="list-card-head"><div><h3>${escapeHtml(quote.eventName)}</h3><p>${escapeHtml(clientOf(quote).name)} · ${escapeHtml(quote.number)}</p></div><span class="badge ${statusClass(quote.status)}">${quote.status}</span></div>
    <div class="list-meta"><span>▦ ${dateLabel(quote.eventDate)}</span><span>⚡ ${escapeHtml(generatorOf(quote).name)}</span><span>⌖ ${escapeHtml(quote.city)}</span></div>
    <div class="list-value"><div><small>Valor do orçamento</small><strong style="display:block">${money(totals.revenue)}</strong></div><span class="badge ${statusClass(quote.paymentStatus)}">${quote.paymentStatus}</span></div>
    <div class="action-row">
      <button class="action-button" data-action="job-details" data-id="${escapeHtml(quote.id)}">Operação</button>
      <button class="action-button primary" data-action="document" data-type="quote" data-id="${quote.id}">Orçamento</button>
      <button class="action-button" data-action="document" data-type="contract" data-id="${quote.id}">Contrato</button>
      <button class="action-button" data-action="checklist" data-id="${quote.id}">Checklist</button>
      <button class="action-button whatsapp" data-action="whatsapp" data-id="${quote.id}">WhatsApp</button>
      <button class="action-button" data-action="payment" data-id="${quote.id}">Recebimento</button>
      <button class="action-button" data-action="edit-quote" data-id="${quote.id}">Atualizar</button>
      <button class="action-button danger" data-action="delete-quote" data-id="${quote.id}">Excluir</button>
    </div>
  </article>`;
}

function renderFinance() {
  const entries = db.extraCosts ?? [];
  const revenue = db.quotes.reduce((sum, q) => sum + quoteTotals(q).revenue, 0);
  const received = db.quotes.reduce((sum, q) => sum + number(q.paid), 0);
  const costs = db.quotes.reduce((sum, q) => sum + quoteTotals(q).internalCost, 0)
    + entries.reduce((sum, cost) => sum + number(cost.actual ?? cost.estimated), 0);
  const pending = Math.max(revenue - received, 0);
  const percent = revenue ? Math.min(100, Math.round(received / revenue * 100)) : 0;
  return `<div class="page-head"><div><h1>Financeiro</h1><p>Recebimentos, custos e resultado</p></div><button class="primary-button desktop-only" data-action="add-cost">Novo custo</button></div>
    <section class="finance-summary"><small>Resultado previsto</small><strong>${money(revenue - costs)}</strong><div class="finance-line"><span>Faturamento ${money(revenue)}</span><span>Custos ${money(costs)}</span></div></section>
    <div class="section-title"><h2>Recebimentos</h2></div>
    <section class="panel">
      <div class="cost-line"><span>Total faturado</span><strong>${money(revenue)}</strong></div>
      <div class="cost-line"><span>Já recebido</span><strong style="color:var(--success)">${money(received)}</strong></div>
      <div class="cost-line total"><span>A receber</span><strong style="color:var(--danger)">${money(pending)}</strong></div>
      <div class="progress" aria-label="${percent}% recebido"><span style="width:${percent}%"></span></div>
      <p style="color:var(--muted);font-size:.8rem;margin-bottom:0">${percent}% dos valores já foram recebidos.</p>
    </section>
    <div class="section-title"><h2>Custos internos</h2><button class="text-button" data-action="add-cost">+ Novo custo</button></div>
    <section class="record-list">${entries.length ? entries.map(cost => {
      const event = db.quotes.find(quote => quote.id === cost.quoteId);
      return `<article class="list-card"><h3>${escapeHtml(cost.description)}</h3>
        <p>${escapeHtml(cost.category)} · ${escapeHtml(event?.eventName || "Custo geral")}${cost.date ? " · " + dateLabel(cost.date) : ""}</p>
        <div class="cost-line"><span>Previsto</span><strong>${cost.estimated == null ? "—" : money(cost.estimated)}</strong></div>
        <div class="cost-line"><span>Real</span><strong>${cost.actual == null ? "—" : money(cost.actual)}</strong></div>
        <button class="text-button" data-action="add-cost" data-id="${escapeHtml(cost.id)}">Editar custo</button></article>`;
    }).join("") : '<div class="panel">Nenhum custo interno lançado.</div>'}</section>
    <div class="section-title"><h2>Por evento</h2></div>
    <section class="record-list">${db.quotes.map(q => {
      const totals = quoteTotals(q);
      return `<article class="list-card"><div class="list-card-head"><div><h3>${escapeHtml(q.eventName)}</h3><p>Vencimento ${dateLabel(q.dueDate)}</p></div><span class="badge ${statusClass(q.paymentStatus)}">${q.paymentStatus}</span></div><div class="cost-line"><span>Valor</span><strong>${money(totals.revenue)}</strong></div><div class="cost-line"><span>Recebido</span><strong>${money(q.paid)}</strong></div><div class="cost-line total"><span>Saldo</span><strong>${money(Math.max(totals.balance,0))}</strong></div><button class="primary-button" style="width:100%;margin-top:12px" data-action="payment" data-id="${q.id}">Registrar recebimento</button></article>`;
    }).join("")}</section>`;
}

function renderClients() {
  return `<div class="page-head"><div><h1>Clientes</h1><p>Dados e histórico de atendimento</p></div><button class="primary-button" data-action="add-client">+ Cliente</button></div>
    <div class="search-box"><input type="search" placeholder="Buscar cliente" aria-label="Buscar clientes" /></div>
    <section class="record-list">${db.clients.map(client => `<article class="list-card"><div class="list-card-head"><div><h3>${escapeHtml(client.name)}</h3><p>${escapeHtml(client.document)}</p></div><span class="badge neutral">${db.quotes.filter(q => q.clientId === client.id).length} evento(s)</span></div><div class="list-meta"><span>☎ ${escapeHtml(client.phone)}</span><span>⌖ ${escapeHtml(client.city)}</span></div><button class="secondary-button" style="width:100%;margin-top:14px" data-action="client-details" data-id="${client.id}">Ver cadastro</button></article>`).join("")}</section>`;
}

function renderGenerators() {
  return `<div class="page-head"><div><h1>Geradores</h1><p>Frota, configurações e consumo</p></div><button class="primary-button" data-action="add-generator">+ Gerador</button></div>
    <section class="generator-grid">${db.generators.map(generator => `<article class="generator-card"><div class="generator-image"></div><div class="generator-body"><div class="list-card-head"><h3>${escapeHtml(generator.name)}</h3><span class="badge ${statusClass(generator.status)}">${generator.status}</span></div><div class="spec-row"><span class="spec-chip">${generator.kva} kVA</span>${generator.voltages.map(v => `<span class="spec-chip">${v}</span>`).join("")}${generator.phases.map(p => `<span class="spec-chip">${p}</span>`).join("")}</div><div class="cost-line"><span>Consumo estimado</span><strong>${generator.litersHour} L/h</strong></div><div class="cost-line"><span>Hora excedente</span><strong>${money(generator.extraHour)}</strong></div><button class="secondary-button" style="width:100%;margin-top:10px" data-action="generator-details" data-id="${generator.id}">Editar cadastro</button></div></article>`).join("")}</section>`;
}

function renderSettings() {
  const cards = [
    ["⚡", "Geradores", "Potência, tensão, fases e consumo", "generators"],
    ["▱", "Cabos e acessórios", "Opções para o checklist do orçamento", "accessories"],
    ["⌖", "Frete e combustível", "Origem, consumo, preço e pedágios", "freight-settings"],
    ["▱", "Veículos", "Cadastro e consumo para calcular o frete", "vehicles"],
    ["!", "Taxa emergencial", "Regras para urgência e atendimento imediato", "emergency-settings"],
    ["R$", "Outros custos", "Categorias internas que o cliente não vê", "cost-settings"],
    ["▤", "Modelos de documentos", "Proposta, contrato e checklist", "document-settings"],
  ];
  return `<div class="page-head"><div><h1>Cadastros</h1><p>Configurações usadas nos orçamentos</p></div></div><section class="record-list">${cards.map(([icon,title,text,action]) => `<button class="quick-card" style="width:100%" data-action="${action}"><span class="quick-icon">${icon}</span><strong>${title}</strong><small>${text}</small></button>`).join("")}</section>`;
}

function openDrawer(title, body, wide = false) {
  setMenuOpen(false);
  drawer.innerHTML = `<div class="drawer-handle"></div><div class="drawer-head"><h2>${title}</h2><button class="close-button" data-action="close-drawer" aria-label="Fechar">×</button></div><div class="drawer-body">${body}</div>`;
  drawer.classList.remove("hidden");
  overlay.classList.remove("hidden");
  overlay.dataset.drawer = "true";
  drawer.scrollTop = 0;
}

function closeDrawer() {
  drawer.classList.add("hidden");
  overlay.classList.add("hidden");
  delete overlay.dataset.drawer;
  drawer.innerHTML = "";
  wizard = null;
}

async function startWizard(existing = null) {
  const defaultClient = db.clients[0] || {};
  const defaultGenerator = db.generators[0] || {};
  wizard = {
    step: 0,
    editingId: existing?.id || null,
    data: existing ? structuredClone(existing) : {
      clientId: defaultClient.id || "", eventName: "", eventDate: "2026-11-15", eventEndDate: "2026-11-15", eventAddress: defaultClient.address || "", city: defaultClient.city || "", generatorId: defaultGenerator.id || "", voltage: "220 V", phase: "Trifásico", hours: 8, mode: "Stand-by", accessories: (db.settings.accessories ?? defaultAccessories).filter(item => ["Cabos de força", "Aterramento", "Extintor"].includes(item)), origin: db.settings.baseAddress, distanceKm: 0, trips: 2, truckKmPerLiter: db.settings.truckKmPerLiter, fuelPrice: db.settings.fuelPrice, tolls: 0, freightCharge: 0, freightWaived: false, emergency: false, emergencyFee: 0, rentalValue: 0, discount: 0, deposit: 0, dueDate: "2026-11-15", fuelLitersGenerator: 0, fuelPriceGenerator: db.settings.fuelPrice, otherCostDescription: "", otherCostValue: 0, notes: "", paid: 0, paymentStatus: "Pendente", status: "Pendente", checklistDone: []
    }
  };
  renderWizard();
  const opened = wizard;
  try {
    const members = await listTeam();
    if (wizard !== opened) return;
    teamDrivers = members.filter(member => member.role === "driver" && member.active);
    if (wizard.step === 5) { captureWizard(); renderWizard(); }
  } catch {
    if (wizard === opened) showToast("Não foi possível carregar os motoristas cadastrados.");
  }
}

function stepDots() {
  return `<div class="stepper">${Array.from({ length: 6 }, (_, i) => `<span class="step-dot ${i < wizard.step ? "done" : i === wizard.step ? "active" : ""}"></span>`).join("")}</div>`;
}

function renderWizard() {
  const titles = ["Cliente e evento", "Gerador e energia", "Checklist de carga", "Frete e urgência", "Valores e custos", "Revisão final"];
  const steps = [wizardStepClient, wizardStepGenerator, wizardStepChecklist, wizardStepFreight, wizardStepValues, wizardStepReview];
  openDrawer(wizard.editingId ? "Atualizar orçamento" : "Novo orçamento", `${stepDots()}<div class="step-label"><small>Etapa ${wizard.step + 1} de 6</small><h3>${titles[wizard.step]}</h3></div><form id="wizardForm">${steps[wizard.step]()}${wizard.step === 5 ? assignmentFields(wizard.data) : ""}</form><div class="wizard-actions"><button class="secondary-button" data-action="wizard-back">${wizard.step === 0 ? "Cancelar" : "Voltar"}</button><button class="primary-button" data-action="wizard-next">${wizard.step === 5 ? "Salvar orçamento" : "Continuar"}</button></div>`);
}

function assignmentFields(data) {
  const drivers = [...teamDrivers];
  if (data.driverEmail && !drivers.some(driver => driver.email === data.driverEmail)) {
    drivers.push({ email: data.driverEmail, name: data.driverEmail });
  }
  return `<div class="section-title"><h2>Equipe do evento</h2></div>
    <div class="field"><label for="eventDriver">Motorista</label><select id="eventDriver" name="driverEmail">
    <option value="">Atribuir depois</option>${drivers.map(driver => `<option value="${escapeHtml(driver.email)}" ${driver.email === data.driverEmail ? "selected" : ""}>${escapeHtml(driver.name)}</option>`).join("")}
    </select></div><p class="field-hint">O gerador e o caminhão são os selecionados nas etapas anteriores. O motorista recebe somente a ficha operacional.</p>`;
}

function wizardStepClient() {
  const d = wizard.data;
  return `<div class="form-grid"><div class="field"><label for="clientId">Cliente</label><select id="clientId" name="clientId">${db.clients.map(c => `<option value="${c.id}" ${c.id === d.clientId ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}</select></div><button type="button" class="secondary-button" data-action="add-client">+ Cadastrar cliente sem sair</button><div class="field"><label for="eventName">Nome do evento</label><input id="eventName" name="eventName" value="${escapeHtml(d.eventName)}" placeholder="Ex.: Casamento Espaço Mont Blanc" required /></div><div class="field-row"><div class="field"><label for="eventDate">Data inicial</label><input type="date" id="eventDate" name="eventDate" value="${d.eventDate}" required /></div><div class="field"><label for="eventEndDate">Data final</label><input type="date" id="eventEndDate" name="eventEndDate" value="${d.eventEndDate}" /></div></div><div class="field"><label for="eventAddress">Endereço do evento</label><input id="eventAddress" name="eventAddress" value="${escapeHtml(d.eventAddress)}" placeholder="Rua, número e local" /></div><div class="field"><label for="city">Cidade</label><input id="city" name="city" value="${escapeHtml(d.city)}" placeholder="Cidade/UF" /></div></div>`;
}

function wizardStepGenerator() {
  const d = wizard.data;
  return `<div class="form-grid"><div class="field"><label for="generatorId">Gerador</label><select id="generatorId" name="generatorId">${db.generators.map(g => `<option value="${g.id}" ${g.id === d.generatorId ? "selected" : ""}>${escapeHtml(g.name)} · ${g.status}</option>`).join("")}</select></div><div class="field"><span>Tensão necessária</span><div class="choice-grid">${["220 V","380 V","440 V"].map(v => `<div class="choice-card"><input type="radio" id="voltage-${v}" name="voltage" value="${v}" ${d.voltage === v ? "checked" : ""}><label for="voltage-${v}"><strong>${v}</strong><small>Saída configurada</small></label></div>`).join("")}</div></div><div class="field"><span>Ligação</span><div class="choice-grid">${["Bifásico","Trifásico"].map(v => `<div class="choice-card"><input type="radio" id="phase-${v}" name="phase" value="${v}" ${d.phase === v ? "checked" : ""}><label for="phase-${v}"><strong>${v}</strong><small>Configuração elétrica</small></label></div>`).join("")}</div></div><div class="field-row"><div class="field"><label for="hours">Horas previstas</label><input type="number" id="hours" name="hours" min="1" value="${d.hours}" /></div><div class="field"><label for="mode">Operação</label><select id="mode" name="mode"><option ${d.mode === "Stand-by" ? "selected" : ""}>Stand-by</option><option ${d.mode === "Funcionamento" ? "selected" : ""}>Funcionamento</option></select></div></div></div>`;
}

function wizardStepChecklist() {
  const d = wizard.data;
  const items = [...new Set([...(db.settings.accessories ?? defaultAccessories), ...(d.accessories ?? [])])];
  return `<p style="color:var(--muted);margin-top:0">Marque o que deve ser separado para o evento.</p><div class="check-list">${items.map((item, i) => `<div class="check-item"><input type="checkbox" id="acc-${i}" name="accessories" value="${escapeHtml(item)}" ${d.accessories?.includes(item) ? "checked" : ""}><label for="acc-${i}">${escapeHtml(item)}</label></div>`).join("")}</div>`;
}

function wizardStepFreight() {
  const d = wizard.data;
  const vehicles = db.vehicles || [];
  const vehicleField = vehicles.length ? `<div class="field"><label for="freightVehicle">Veículo do frete</label>
    <select id="freightVehicle" name="vehicleId"><option value="">Preencher manualmente</option>
    ${vehicles.map(vehicle => `<option value="${escapeHtml(vehicle.id)}" ${d.vehicleId === vehicle.id ? "selected" : ""}>${escapeHtml(vehicle.name)}${vehicle.plate ? " · " + escapeHtml(vehicle.plate) : ""}</option>`).join("")}
    </select></div>` : "";
  return `<div class="form-grid">${vehicleField}<div class="field"><label for="origin">Origem</label><input id="origin" name="origin" value="${escapeHtml(d.origin || db.settings.baseAddress)}" /></div><div class="field-row"><div class="field"><label for="distanceKm">Distância de ida (km)</label><input type="number" id="distanceKm" name="distanceKm" min="0" step="1" value="${d.distanceKm}" /></div><div class="field"><label for="trips">Trechos / viagens</label><input type="number" id="trips" name="trips" min="1" value="${d.trips}" /></div></div><div class="field-row"><div class="field"><label for="truckKmPerLiter">Média do caminhão (km/L)</label><input type="number" id="truckKmPerLiter" name="truckKmPerLiter" min="0.1" step=".1" value="${d.truckKmPerLiter}" /></div><div class="field"><label for="fuelPrice">Combustível (R$/L)</label><input type="number" id="fuelPrice" name="fuelPrice" min="0" step=".01" value="${d.fuelPrice}" /></div></div><div class="field-row"><div class="field"><label for="tolls">Pedágios</label><input type="number" id="tolls" name="tolls" min="0" step=".01" value="${d.tolls}" /></div><div class="field"><label for="freightCharge">Frete cobrado</label><input type="number" id="freightCharge" name="freightCharge" min="0" step=".01" value="${d.freightCharge}" /></div></div><div class="switch-row"><div class="switch-copy"><strong>Frete cortesia</strong><small>O custo continua no controle interno</small></div><label class="switch"><input type="checkbox" aria-label="Frete cortesia" name="freightWaived" ${d.freightWaived ? "checked" : ""}><span></span></label></div><div class="switch-row"><div class="switch-copy"><strong>Atendimento emergencial</strong><small>Solicitação em cima da hora</small></div><label class="switch"><input type="checkbox" aria-label="Atendimento emergencial" name="emergency" ${d.emergency ? "checked" : ""}><span></span></label></div><div class="field"><label for="emergencyFee">Taxa de mobilização emergencial</label><input type="number" id="emergencyFee" name="emergencyFee" min="0" step=".01" value="${d.emergencyFee}" ${d.emergency ? "" : "disabled"} /></div></div>`;
}

function wizardStepValues() {
  const d = wizard.data;
  return `<div class="form-grid"><div class="field-row"><div class="field"><label for="rentalValue">Valor da locação</label><input type="number" id="rentalValue" name="rentalValue" min="0" step=".01" value="${d.rentalValue}" /></div><div class="field"><label for="discount">Desconto</label><input type="number" id="discount" name="discount" min="0" step=".01" value="${d.discount}" /></div></div><div class="field-row"><div class="field"><label for="deposit">Sinal combinado</label><input type="number" id="deposit" name="deposit" min="0" step=".01" value="${d.deposit}" /></div><div class="field"><label for="dueDate">Vencimento</label><input type="date" id="dueDate" name="dueDate" value="${d.dueDate}" /></div></div><span class="internal-label">Somente controle interno</span><div class="field-row"><div class="field"><label for="fuelLitersGenerator">Litros previstos no gerador</label><input type="number" id="fuelLitersGenerator" name="fuelLitersGenerator" min="0" step=".1" value="${d.fuelLitersGenerator}" /></div><div class="field"><label for="fuelPriceGenerator">Combustível por litro</label><input type="number" id="fuelPriceGenerator" name="fuelPriceGenerator" min="0" step=".01" value="${d.fuelPriceGenerator}" /></div></div><div class="field"><label for="otherCostDescription">Outro custo interno</label><input id="otherCostDescription" name="otherCostDescription" value="${escapeHtml(d.otherCostDescription)}" placeholder="Ex.: alimentação, ajudante, hospedagem" /></div><div class="field"><label for="otherCostValue">Valor do outro custo</label><input type="number" id="otherCostValue" name="otherCostValue" min="0" step=".01" value="${d.otherCostValue}" /></div><div class="field"><label for="notes">Observações</label><textarea id="notes" name="notes" placeholder="Informações importantes do evento">${escapeHtml(d.notes)}</textarea></div></div>`;
}

function wizardStepReview() {
  const d = wizard.data;
  const totals = quoteTotals(d);
  return `<div class="panel" style="box-shadow:none"><div class="list-card-head"><div><h3>${escapeHtml(d.eventName || "Evento sem nome")}</h3><p>${escapeHtml((db.clients.find(c => c.id === d.clientId) || {}).name || "Cliente")}</p></div><span class="badge pending">Rascunho</span></div><div class="list-meta"><span>▦ ${dateLabel(d.eventDate)}</span><span>⚡ ${escapeHtml(generatorOf(d).name)}</span><span>⌖ ${escapeHtml(d.city)}</span></div></div><div class="section-title"><h2>Resumo comercial</h2></div><div class="cost-box"><div class="cost-line"><span>Locação</span><strong>${money(d.rentalValue)}</strong></div><div class="cost-line"><span>Frete ${d.freightWaived ? "(cortesia)" : ""}</span><strong>${money(d.freightWaived ? 0 : d.freightCharge)}</strong></div><div class="cost-line"><span>Emergencial</span><strong>${money(d.emergencyFee)}</strong></div><div class="cost-line"><span>Desconto</span><strong>− ${money(d.discount)}</strong></div><div class="cost-line total"><span>Total do orçamento</span><strong>${money(totals.revenue)}</strong></div></div><div class="section-title"><h2>Resultado interno</h2><span class="internal-label">Cliente não vê</span></div><div class="cost-box"><div class="cost-line"><span>Combustível do gerador</span><strong>${money(totals.generatorFuelCost)}</strong></div><div class="cost-line"><span>Combustível do frete</span><strong>${money(totals.freightFuelCost)}</strong></div><div class="cost-line"><span>Pedágios e outros</span><strong>${money(number(d.tolls) + number(d.otherCostValue))}</strong></div><div class="cost-line total"><span>Resultado previsto</span><strong style="color:${totals.result >= 0 ? "var(--success)" : "var(--danger)"}">${money(totals.result)}</strong></div></div>`;
}

function captureWizard() {
  const form = document.querySelector("#wizardForm");
  if (!form) return;
  const fd = new FormData(form);
  for (const [key, value] of fd.entries()) {
    if (key !== "accessories") wizard.data[key] = value;
  }
  const numberFields = ["hours","distanceKm","trips","truckKmPerLiter","fuelPrice","tolls","freightCharge","emergencyFee","rentalValue","discount","deposit","fuelLitersGenerator","fuelPriceGenerator","otherCostValue"];
  numberFields.forEach(key => { if (form.elements[key]) wizard.data[key] = number(form.elements[key].value); });
  if (form.elements.accessories) wizard.data.accessories = fd.getAll("accessories");
  if (form.elements.freightWaived) wizard.data.freightWaived = form.elements.freightWaived.checked;
  if (form.elements.emergency) {
    wizard.data.emergency = form.elements.emergency.checked;
    if (!wizard.data.emergency) wizard.data.emergencyFee = 0;
  }
}

document.addEventListener("change", event => {
  const form = event.target.form;
  if (form?.id !== "wizardForm" || !wizard) return;
  if (event.target.name === "vehicleId") {
    const vehicle = db.vehicles?.find(item => item.id === event.target.value);
    if (!vehicle) return;
    form.elements.truckKmPerLiter.value = vehicle.kmPerLiter;
    form.elements.fuelPrice.value = vehicle.fuelPrice;
  }
  if (event.target.name === "emergency") {
    const fee = form.elements.emergencyFee;
    fee.disabled = !event.target.checked;
    if (event.target.checked && !number(fee.value)) fee.value = db.settings.emergencyFee ?? 0;
  }
});

async function finishWizard(button) {
  const data = structuredClone(wizard.data);
  if (!wizard.editingId) {
    const serial = String(db.quotes.length + 25).padStart(3, "0");
    data.id = crypto.randomUUID();
    data.number = `ORC-2026-${serial}`;
    data.status = "Pendente";
    data.paymentStatus = "Pendente";
    data.paid = 0;
    data.checklistDone = [];
  }
  const vehicle = db.vehicles?.find(item => item.id === data.vehicleId);
  const generator = db.generators.find(item => item.id === data.generatorId);
  if (data.driverEmail && (!vehicle || !generator)) {
    showToast("Selecione o gerador e o caminhão antes de atribuir o motorista.");
    return;
  }
  const assignment = data.driverEmail && data.status !== "Cancelado" ? {
    active: true, driverEmail: data.driverEmail, eventName: data.eventName,
    eventDate: data.eventDate, eventEndDate: data.eventEndDate || data.eventDate,
    address: [data.eventAddress, data.city].filter(Boolean).join(" · "),
    vehicleId: vehicle.id, vehicleName: [vehicle.name, vehicle.plate].filter(Boolean).join(" · "),
    generatorId: generator.id,
    generatorName: [generator.name, data.voltage, data.phase].filter(Boolean).join(" · "),
    checklist: [...new Set(["Combustível do caminhão conferido", "Combustível do gerador conferido", ...(data.accessories ?? [])])],
  } : null;
  await saveEventChange(button, "Orçamento salvo", data, assignment);
}

async function saveEventChange(button, message, data, assignment) {
  catalogSaving = true;
  button.disabled = true;
  const user = cloudUser;
  try {
    await cloudSaveTimer;
    if (cloudUser !== user) return;
    const updated = structuredClone(db);
    const index = updated.quotes.findIndex(quote => quote.id === data.id);
    if (index < 0) updated.quotes.unshift(data);
    else updated.quotes[index] = { ...updated.quotes[index], ...data };
    await saveEventAssignment(updated, data.id, assignment);
    if (cloudUser !== user) return;
    db = updated;
    closeDrawer();
    go("quotes");
    showToast(message);
  } catch (error) {
    showToast(error.code ? "O Firebase não confirmou o evento. Confira as regras da versão 1.0.0." : error.message);
  } finally {
    catalogSaving = false;
    button.disabled = false;
  }
}

function openDocument(id, type) {
  const q = db.quotes.find(item => item.id === id);
  if (!q) return;
  const client = clientOf(q);
  const generator = generatorOf(q);
  const totals = quoteTotals(q);
  const quoteBody = `<div class="document"><div class="document-header"><img src="assets/logo-horizontal.png" alt="DR Geradores"><div style="text-align:right"><strong>PROPOSTA COMERCIAL</strong><br><small>${q.number}</small></div></div><h3>Cliente e evento</h3><p><strong>${escapeHtml(client.name)}</strong><br>${escapeHtml(client.document || "")}<br>${escapeHtml(q.eventName)} · ${dateLabel(q.eventDate)}<br>${escapeHtml(q.eventAddress)}, ${escapeHtml(q.city)}</p><h3>Equipamentos e serviços</h3><table class="document-table"><thead><tr><th>Descrição</th><th>Especificação</th></tr></thead><tbody><tr><td>${escapeHtml(generator.name)}</td><td>${escapeHtml(q.voltage)} · ${escapeHtml(q.phase)} · ${q.hours}h</td></tr>${(q.accessories || []).map(item => `<tr><td>${escapeHtml(item)}</td><td>Incluso conforme checklist</td></tr>`).join("")}<tr><td>Transporte e instalação</td><td>${q.freightWaived ? "Frete cortesia" : "Incluso na proposta"}</td></tr>${q.emergency ? `<tr><td>Mobilização emergencial</td><td>Preparação e saída prioritária</td></tr>` : ""}</tbody></table><h3>Condições comerciais</h3><p class="template-text">${escapeHtml(db.settings.templates?.quote ?? defaultTemplates.quote)}</p><div class="document-total"><span>Valor total</span><strong>${money(totals.revenue)}</strong></div></div>`;
  const contractBody = `<div class="document"><div class="document-header"><img src="assets/logo-horizontal.png" alt="DR Geradores"><div style="text-align:right"><strong>CONTRATO DE LOCAÇÃO</strong><br><small>${q.number}</small></div></div><h3>Das partes</h3><p><strong>LOCADOR:</strong> DR Geradores.</p><p><strong>LOCATÁRIO:</strong> ${escapeHtml(client.name)}, documento ${escapeHtml(client.document || "não informado")}.</p><h3>Do objeto</h3><p>Locação de ${escapeHtml(generator.name)}, configurado em ${escapeHtml(q.voltage)} e ${escapeHtml(q.phase)}, para o evento ${escapeHtml(q.eventName)}, no endereço ${escapeHtml(q.eventAddress)}, ${escapeHtml(q.city)}.</p><h3>Do período e valor</h3><p>O serviço ocorrerá em ${dateLabel(q.eventDate)}, com previsão de ${q.hours} horas. O valor total contratado é de <strong>${money(totals.revenue)}</strong>.</p><h3>Condições</h3><p class="template-text">${escapeHtml(db.settings.templates?.contract ?? defaultTemplates.contract)}</p><div style="margin-top:55px;display:grid;grid-template-columns:1fr 1fr;gap:24px;text-align:center"><div style="border-top:1px solid #333;padding-top:8px">DR Geradores</div><div style="border-top:1px solid #333;padding-top:8px">${escapeHtml(client.name)}</div></div></div>`;
  openDrawer(type === "contract" ? "Contrato" : "Orçamento", `${type === "contract" ? contractBody : quoteBody}<div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Fechar</button><button class="primary-button" data-action="print-document">Imprimir / PDF</button></div>`);
}

function openChecklist(id) {
  const q = db.quotes.find(item => item.id === id);
  if (!q) return;
  const baseItems = ["Gerador testado", "Tensão configurada", ...(q.accessories || []), "Combustível conferido", "Ferramentas e EPIs", "Documentação", "Fotos antes da saída"];
  const unique = [...new Set(baseItems)];
  openDrawer("Checklist do evento", `<div class="panel" style="box-shadow:none"><h3 style="margin-top:0">${escapeHtml(q.eventName)}</h3><p>${escapeHtml(generatorOf(q).name)} · ${dateLabel(q.eventDate)}</p></div><p class="template-text">${escapeHtml(db.settings.templates?.checklist ?? defaultTemplates.checklist)}</p><div class="check-list">${unique.map((item, i) => `<div class="check-item"><input type="checkbox" id="check-${i}" data-action="toggle-check" data-id="${q.id}" value="${escapeHtml(item)}" ${q.checklistDone?.includes(item) ? "checked" : ""}><label for="check-${i}">${escapeHtml(item)}<small>${q.checklistDone?.includes(item) ? "Conferido" : "Pendente"}</small></label></div>`).join("")}</div><div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Fechar</button><button class="primary-button" data-action="save-checklist" data-id="${q.id}">Salvar checklist</button></div>`);
}

function openPayment(id) {
  const q = db.quotes.find(item => item.id === id);
  if (!q) return;
  const totals = quoteTotals(q);
  openDrawer("Registrar recebimento", `<div class="cost-box"><div class="cost-line"><span>Total</span><strong>${money(totals.revenue)}</strong></div><div class="cost-line"><span>Já recebido</span><strong>${money(q.paid)}</strong></div><div class="cost-line total"><span>Saldo atual</span><strong>${money(Math.max(totals.balance,0))}</strong></div></div><form id="paymentForm" class="form-grid" style="margin-top:18px"><div class="field"><label for="paymentAmount">Valor recebido agora</label><input type="number" id="paymentAmount" name="amount" min="0" step=".01" value="${Math.max(totals.balance,0)}" /></div><div class="field"><label for="paymentDate">Data do recebimento</label><input type="date" id="paymentDate" name="date" value="2026-11-10" /></div><div class="field"><label for="paymentMethod">Forma de pagamento</label><select id="paymentMethod" name="method"><option>PIX</option><option>Dinheiro</option><option>Transferência</option><option>Cartão</option><option>Boleto</option></select></div></form><div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Cancelar</button><button class="primary-button" data-action="save-payment" data-id="${q.id}">Confirmar</button></div>`);
}

function openClientForm(existing = null) {
  const c = existing || { name: "", document: "", phone: "", city: "", address: "" };
  openDrawer(existing ? "Editar cliente" : "Novo cliente", `<form id="clientForm" class="form-grid"><div class="field"><label for="clientName">Nome ou razão social</label><input id="clientName" name="name" value="${escapeHtml(c.name)}" required /></div><div class="field"><label for="clientDocument">CPF ou CNPJ</label><input id="clientDocument" name="document" value="${escapeHtml(c.document)}" /></div><div class="field"><label for="clientPhone">WhatsApp</label><input id="clientPhone" name="phone" inputmode="tel" value="${escapeHtml(c.phone)}" /></div><div class="field"><label for="clientCity">Cidade</label><input id="clientCity" name="city" value="${escapeHtml(c.city)}" /></div><div class="field"><label for="clientAddress">Endereço</label><textarea id="clientAddress" name="address">${escapeHtml(c.address)}</textarea></div></form><div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Cancelar</button><button class="primary-button" data-action="save-client" data-id="${c.id || ""}">Salvar cliente</button></div>`);
}

function openGeneratorForm(existing = null) {
  const g = existing || { name: "", kva: "", voltages: ["220 V"], phases: ["Trifásico"], litersHour: "", extraHour: "", status: "Disponível" };
  openDrawer(existing ? "Editar gerador" : "Novo gerador", `<form id="generatorForm" class="form-grid"><div class="field"><label for="generatorName">Identificação</label><input id="generatorName" name="name" value="${escapeHtml(g.name)}" placeholder="Ex.: Gerador 180 kVA - Unidade 02" /></div><div class="field-row"><div class="field"><label for="generatorKva">Potência kVA</label><input type="number" id="generatorKva" name="kva" value="${g.kva}" /></div><div class="field"><label for="generatorStatus">Situação</label><select id="generatorStatus" name="status"><option ${g.status === "Disponível" ? "selected" : ""}>Disponível</option><option ${g.status === "Reservado" ? "selected" : ""}>Reservado</option><option ${g.status === "Manutenção" ? "selected" : ""}>Manutenção</option></select></div></div><div class="field"><span>Tensões disponíveis</span><div class="choice-grid">${["220 V","380 V","440 V"].map((v,i) => `<div class="check-item"><input type="checkbox" id="gv-${i}" name="voltages" value="${v}" ${g.voltages.includes(v) ? "checked" : ""}><label for="gv-${i}">${v}</label></div>`).join("")}</div></div><div class="field"><span>Fases</span><div class="choice-grid">${["Bifásico","Trifásico"].map((v,i) => `<div class="check-item"><input type="checkbox" id="gp-${i}" name="phases" value="${v}" ${g.phases.includes(v) ? "checked" : ""}><label for="gp-${i}">${v}</label></div>`).join("")}</div></div><div class="field-row"><div class="field"><label for="litersHour">Consumo L/h</label><input type="number" id="litersHour" name="litersHour" step=".1" value="${g.litersHour}" /></div><div class="field"><label for="extraHour">Hora excedente</label><input type="number" id="extraHour" name="extraHour" step=".01" value="${g.extraHour}" /></div></div></form><div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Cancelar</button><button class="primary-button" data-action="save-generator" data-id="${g.id || ""}">Salvar gerador</button></div>`);
}

function openFreightSettings() {
  const s = db.settings;
  openDrawer("Frete e combustível", `<form id="settingsForm" class="form-grid"><div class="field"><label for="baseAddress">Endereço de saída</label><input id="baseAddress" name="baseAddress" value="${escapeHtml(s.baseAddress)}" /></div><div class="field-row"><div class="field"><label for="fuelPriceSetting">Diesel por litro</label><input type="number" id="fuelPriceSetting" name="fuelPrice" step=".01" value="${s.fuelPrice}" /></div><div class="field"><label for="truckAverage">Média do caminhão km/L</label><input type="number" id="truckAverage" name="truckKmPerLiter" step=".1" value="${s.truckKmPerLiter}" /></div></div><div class="field"><label for="kmPrice">Valor sugerido por km</label><input type="number" id="kmPrice" name="defaultKmPrice" step=".01" value="${s.defaultKmPrice}" /></div></form><div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Cancelar</button><button class="primary-button" data-action="save-settings">Salvar</button></div>`);
}

function settingsActions(action, label, id = "") {
  return `<div class="wizard-actions">
    <button class="secondary-button" data-action="close-drawer">Cancelar</button>
    <button class="primary-button" data-action="${action}" data-id="${escapeHtml(id)}">${label}</button>
  </div>`;
}

function openListSettings(kind) {
  const accessories = kind === "accessories";
  const title = accessories ? "Cabos e acessórios" : "Categorias de custos";
  const items = accessories ? db.settings.accessories ?? defaultAccessories : db.settings.costCategories ?? defaultCostCategories;
  openDrawer(title, `<form id="listSettingsForm" class="form-grid"><div class="field">
    <label for="settingItems">${title} (um item por linha)</label>
    <textarea id="settingItems" rows="9" maxlength="4000">${escapeHtml(items.join("\n"))}</textarea>
  </div></form>${settingsActions("save-list-settings", "Salvar lista", kind)}`);
}

async function saveListSettings(button, kind) {
  const field = document.querySelector("#settingItems");
  if (!field?.reportValidity()) return;
  const items = [...new Set(field.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean))];
  const key = kind === "accessories" ? "accessories" : "costCategories";
  if (key === "costCategories" && !items.length) {
    showToast("Informe pelo menos uma categoria.");
    return;
  }
  await saveCatalog(button, "Lista atualizada", state => { state.settings[key] = items; }, closeDrawer);
}

function openDocumentSettings() {
  const templates = { ...defaultTemplates, ...db.settings.templates };
  const fields = [["quote", "Condições da proposta"], ["contract", "Condições do contrato"], ["checklist", "Instruções do checklist"]];
  openDrawer("Modelos de documentos", `<form id="documentSettingsForm" class="form-grid">${fields.map(([key, label]) =>
    `<div class="field"><label for="template-${key}">${label}</label>
      <textarea id="template-${key}" name="${key}" rows="4" maxlength="4000" required>${escapeHtml(templates[key])}</textarea></div>`
  ).join("")}</form>${settingsActions("save-document-settings", "Salvar modelos")}`);
}

function openCostForm(id) {
  const cost = (db.extraCosts ?? []).find(entry => entry.id === id);
  const categories = [...new Set([...(db.settings.costCategories ?? defaultCostCategories), ...(cost?.category ? [cost.category] : [])])];
  openDrawer(cost ? "Editar custo interno" : "Novo custo interno", `<form id="costForm" class="form-grid">
    <div class="field"><label for="costEvent">Evento</label><select id="costEvent" name="quoteId">
      <option value="">Custo geral</option>${db.quotes.map(quote => `<option value="${escapeHtml(quote.id)}" ${cost?.quoteId === quote.id ? "selected" : ""}>${escapeHtml(quote.eventName)}</option>`).join("")}
    </select></div>
    <div class="field"><label for="costCategory">Categoria</label><select id="costCategory" name="category" required>
      ${categories.map(category => `<option ${cost?.category === category ? "selected" : ""}>${escapeHtml(category)}</option>`).join("")}
    </select></div>
    <div class="field"><label for="costDescription">Descrição</label><input id="costDescription" name="description" value="${escapeHtml(cost?.description ?? "")}" maxlength="150" required></div>
    <div class="field"><label for="costDate">Data</label><input id="costDate" name="date" type="date" value="${escapeHtml(cost?.date ?? isoDate(new Date()))}" required></div>
    <div class="field"><label for="costEstimated">Valor previsto (R$)</label><input id="costEstimated" name="estimated" type="number" inputmode="decimal" min="0" step="0.01" value="${cost?.estimated ?? ""}"></div>
    <div class="field"><label for="costActual">Valor real (R$)</label><input id="costActual" name="actual" type="number" inputmode="decimal" min="0" step="0.01" value="${cost?.actual ?? ""}"></div>
  </form>${settingsActions("save-cost", "Salvar custo", cost?.id)}`);
}

async function saveCostForm(button, id) {
  const form = document.querySelector("#costForm");
  if (!form?.reportValidity()) return;
  const fields = Object.fromEntries(new FormData(form));
  const description = fields.description.trim();
  if (!description || (fields.estimated === "" && fields.actual === "")) {
    showToast("Informe a descrição e pelo menos um valor.");
    return;
  }
  const cost = {
    id: id || crypto.randomUUID(),
    quoteId: fields.quoteId,
    category: fields.category,
    description,
    date: fields.date,
    estimated: fields.estimated === "" ? null : number(fields.estimated),
    actual: fields.actual === "" ? null : number(fields.actual),
  };
  await saveCatalog(button, "Custo interno salvo", state => {
    state.extraCosts = [...(state.extraCosts ?? []).filter(entry => entry.id !== cost.id), cost];
  }, () => { closeDrawer(); render(); });
}

function openVehicles() {
  const vehicles = db.vehicles || [];
  openDrawer("Veículos", `<div class="event-list">${vehicles.map(vehicle => `<article class="list-card">
    <h3>${escapeHtml(vehicle.name)}</h3><p>${escapeHtml(vehicle.plate)} · ${vehicle.kmPerLiter} km/L</p>
    <button class="text-button" data-action="edit-vehicle" data-id="${escapeHtml(vehicle.id)}">Editar veículo</button>
  </article>`).join("") || "<p>Nenhum veículo cadastrado.</p>"}</div>
  <button class="primary-button" data-action="edit-vehicle">Cadastrar veículo</button>`);
}

function openVehicleForm(id) {
  const vehicle = db.vehicles?.find(item => item.id === id);
  openDrawer(vehicle ? "Editar veículo" : "Cadastrar veículo", `<form id="vehicleForm" class="form-grid">
    <div class="field"><label for="vehicleName">Nome do veículo</label><input id="vehicleName" name="name" maxlength="100" value="${escapeHtml(vehicle?.name || "")}" required></div>
    <div class="field"><label for="vehiclePlate">Placa</label><input id="vehiclePlate" name="plate" maxlength="12" value="${escapeHtml(vehicle?.plate || "")}"></div>
    <div class="field"><label for="vehicleConsumption">Consumo médio (km/L)</label><input id="vehicleConsumption" name="kmPerLiter" type="number" min="0.1" step="0.1" value="${vehicle?.kmPerLiter ?? ""}" required></div>
    <div class="field"><label for="vehicleFuel">Combustível (R$/L)</label><input id="vehicleFuel" name="fuelPrice" type="number" min="0" step="0.01" value="${vehicle?.fuelPrice ?? db.settings.fuelPrice}" required></div>
  </form><div class="wizard-actions"><button class="secondary-button" data-action="vehicles">Voltar</button><button class="primary-button" data-action="save-vehicle" data-id="${escapeHtml(id || "")}">Salvar veículo</button></div>`);
}

function openEmergencySettings() {
  openDrawer("Taxa emergencial", `<p>Este valor será sugerido ao marcar atendimento emergencial em um novo orçamento.</p>
    <form id="emergencyForm" class="form-grid"><div class="field">
      <label for="defaultEmergencyFee">Taxa padrão (R$)</label>
      <input id="defaultEmergencyFee" name="fee" type="number" min="0" step="0.01" value="${db.settings.emergencyFee ?? 0}" required>
    </div></form>
    <div class="wizard-actions"><button class="secondary-button" data-action="close-drawer">Cancelar</button><button class="primary-button" data-action="save-emergency">Salvar taxa</button></div>`);
}

async function saveCatalog(button, message, change, onSaved) {
  if (catalogSaving) return;
  catalogSaving = true;
  button.disabled = true;
  const label = button.textContent;
  button.textContent = "Salvando…";
  try {
    if (await scheduleCloudSave(message, change) && button.isConnected) onSaved();
  } finally {
    catalogSaving = false;
    button.disabled = false;
    button.textContent = label;
  }
}

function setFirstAccess(enabled) {
  firstAccess = enabled;
  document.querySelector("#loginTitle").textContent = enabled ? "Criar senha" : "Entrar no sistema";
  loginForm.querySelector("button").textContent = enabled ? "Criar minha senha" : "Entrar";
  loginForm.elements.password.value = "";
  loginForm.elements.password.autocomplete = enabled ? "new-password" : "current-password";
  loginForm.elements.password.minLength = enabled ? 6 : 0;
  document.querySelector("#firstAccess").textContent = enabled ? "Voltar ao login" : "Primeiro acesso";
  authMessage.textContent = enabled ? "Informe o e-mail cadastrado pela DR Geradores." : "";
}

function authError(error) {
  const messages = {
    "auth/invalid-credential": "Confira o e-mail e a senha.",
    "auth/email-already-in-use": "Este e-mail já tem senha. Use Entrar ou Esqueci minha senha.",
    "auth/weak-password": "Escolha uma senha com pelo menos 6 caracteres.",
    "auth/operation-not-allowed": "O login por e-mail e senha precisa ser ativado no Firebase.",
    "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente novamente.",
    "auth/network-request-failed": "Confira sua conexão e tente novamente.",
    "auth/unauthorized-continue-uri": "O domínio do site precisa ser autorizado no Firebase.",
  };
  return messages[error.code] || "Não foi possível concluir. Tente novamente.";
}

document.querySelector("#firstAccess").addEventListener("click", () => setFirstAccess(!firstAccess));
document.querySelector("#resetPassword").addEventListener("click", async () => {
  const email = loginForm.elements.email;
  if (!email.reportValidity() || authBusy) return;
  authBusy = true;
  authControls(true);
  try {
    await resetPassword(email.value.trim().toLowerCase());
    authMessage.textContent = "Se houver uma conta com este e-mail, você receberá instruções para redefinir a senha.";
  } catch (error) {
    authMessage.textContent = error.code === "auth/user-not-found"
      ? "Se houver uma conta com este e-mail, você receberá instruções para redefinir a senha."
      : authError(error);
  } finally {
    authBusy = false;
    authControls(false);
  }
});

document.addEventListener("submit", async event => {
  const form = event.target;
  if (["operationForm", "driverFuelForm"].includes(form.id)) {
    event.preventDefault();
    if (profile?.role !== "driver" || !selectedJob || driverBusy) return;
    const data = new FormData(form);
    const fields = { ...Object.fromEntries(data), checks: data.getAll("checks") };
    const action = form.id === "driverFuelForm" ? "fuel" : event.submitter?.value;
    const area = document.querySelector("#driverJobs");
    const status = document.querySelector("#driverStatus");
    const session = authRun;
    const now = new Date().toISOString();
    driverBusy = true;
    const buttons = [...area.querySelectorAll("button")];
    buttons.forEach(button => { button.disabled = true; });
    status.textContent = "Salvando…";
    try {
      const updated = await recordDriverJob(selectedJob.id, job => updateOperation(job, action, fields, now));
      if (session !== authRun) return;
      selectedJob = updated;
      area.innerHTML = renderDriverJob(updated);
      status.textContent = "Registro salvo.";
    } catch (error) {
      if (session === authRun) status.textContent = error.code ? "Não foi possível salvar. Confira a conexão e as permissões do evento." : error.message;
    } finally {
      driverBusy = false;
      buttons.forEach(button => { button.disabled = false; });
    }
    return;
  }
  if (form === loginForm) {
    event.preventDefault();
    if (authBusy) return;
    authBusy = true;
    authControls(true);
    authMessage.textContent = "Aguarde…";
    const email = form.elements.email.value.trim().toLowerCase();
    const password = form.elements.password.value;
    try {
      if (firstAccess) {
        await registerPassword(email, password);
        setFirstAccess(false);
        authMessage.textContent = "Enviamos um e-mail de confirmação. Confirme e depois entre com sua senha.";
      } else {
        await loginWithPassword(email, password);
        form.elements.password.value = "";
      }
    } catch (error) {
      authMessage.textContent = authError(error);
    } finally {
      authBusy = false;
      authControls(false);
    }
    return;
  }
  if (form.id !== "teamForm" || profile?.role !== "admin") return;
  event.preventDefault();
  const status = form.querySelector("#teamStatus");
  const submit = form.querySelector('button[type="submit"]');
  const data = new FormData(form);
  const name = data.get("name").trim();
  const email = data.get("email").trim().toLowerCase();
  if (!name || email.includes("/")) {
    status.textContent = "Preencha um nome e um e-mail válido.";
    return;
  }
  submit.disabled = true;
  status.textContent = "Salvando cadastro…";
  try {
    await addTeamMember({ name, email, role: data.get("role") });
    form.reset();
    status.textContent = "Usuário cadastrado. Oriente a pessoa a usar Primeiro acesso.";
    await refreshTeamList();
  } catch (error) {
    status.textContent = error.code ? "Não foi possível salvar o cadastro no Firebase." : error.message;
  } finally {
    submit.disabled = false;
  }
});

document.addEventListener("click", async event => {
  if (catalogSaving) return;
  const button = event.target.closest("button, [data-action]");
  if (!button) return;
  if (button.dataset.driverAction && profile?.role === "driver") {
    if (driverBusy) return;
    if (button.dataset.driverAction === "list") await showDriverJobs();
    else await openDriverJob(button.dataset.id);
    return;
  }
  if (button.dataset.action === "logout") {
    logoutFromFirebase().catch(() => showToast("Não foi possível sair. Tente novamente."));
    return;
  }
  if (profile?.role !== "admin") return;
  if (button.dataset.route) { go(button.dataset.route); return; }
  const action = button.dataset.action;
  const id = button.dataset.id;
  if (!action) return;
  if (action === "new-quote") startWizard();
  if (action === "job-details") {
    try {
      const job = await readDriverJob(id);
      openDrawer("Operação do evento", job ? renderOperationLog(job, true) : "<p>Edite o orçamento e selecione motorista, caminhão e gerador para criar a ficha operacional.</p>");
    } catch {
      showToast("Não foi possível carregar a operação do evento. Confira as regras do Firebase.");
    }
  }
  if (action === "generators") go("generators");
  if (action === "account") {
    openDrawer("Conta conectada", `<div class="auth-user">${escapeHtml(profile.email)}</div><p>Administrador</p><button class="danger-button" style="width:100%" data-action="logout">Sair da conta</button>`);
  }
  if (action === "close-drawer") closeDrawer();
  if (action === "calendar-prev") { calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1); render(); }
  if (action === "calendar-next") { calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1); render(); }
  if (action === "calendar-select") { selectedCalendarDate = button.dataset.date; render(); }
  if (action === "quote-filter") { quoteFilter = button.dataset.filter; render(); }
  if (action === "open-quote") { const q = db.quotes.find(item => item.id === id); if (q) startWizard(q); }
  if (action === "document") openDocument(id, button.dataset.type);
  if (action === "checklist") openChecklist(id);
  if (action === "payment") openPayment(id);
  if (action === "edit-quote") { const q = db.quotes.find(item => item.id === id); if (q) startWizard(q); }
  if (action === "delete-quote") {
    const q = db.quotes.find(item => item.id === id);
    if (q && confirm(`Arquivar o orçamento ${q.number}?`)) await saveEventChange(button, "Orçamento arquivado", { ...q, status: "Cancelado" }, null);
  }
  if (action === "whatsapp") {
    const q = db.quotes.find(item => item.id === id); if (!q) return;
    const c = clientOf(q); const totals = quoteTotals(q);
    const message = `Olá, ${c.name}! Segue a proposta ${q.number} da DR Geradores para ${q.eventName}, no valor de ${money(totals.revenue)}. Qualquer dúvida, estamos à disposição.`;
    window.open(`https://wa.me/${String(c.phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
  }
  if (action === "wizard-back") {
    if (!wizard || wizard.step === 0) closeDrawer(); else { captureWizard(); wizard.step--; renderWizard(); }
  }
  if (action === "wizard-next") {
    captureWizard();
    if (wizard.step === 0 && !wizard.data.eventName) { showToast("Informe o nome do evento para continuar"); return; }
    if (wizard.step < 5) { wizard.step++; renderWizard(); } else await finishWizard(button);
  }
  if (action === "print-document") window.print();
  if (action === "save-checklist") { const q = db.quotes.find(item => item.id === id); if (q) { q.checklistDone = [...drawer.querySelectorAll('[data-action="toggle-check"]:checked')].map(input => input.value); saveDb("Checklist atualizado"); closeDrawer(); render(); } }
  if (action === "save-payment") {
    const q = db.quotes.find(item => item.id === id); const form = document.querySelector("#paymentForm"); if (!q || !form) return;
    q.paid = number(q.paid) + number(new FormData(form).get("amount"));
    const balance = quoteTotals(q).balance;
    q.paymentStatus = balance <= .01 ? "Pago" : q.paid > 0 ? "Parcial" : "Pendente";
    saveDb("Recebimento registrado"); closeDrawer(); render();
  }
  if (action === "add-client") openClientForm();
  if (action === "client-details") openClientForm(db.clients.find(c => c.id === id));
  if (action === "save-client") {
    const form = document.querySelector("#clientForm"); if (!form) return; const data = Object.fromEntries(new FormData(form));
    if (!data.name) { showToast("Informe o nome do cliente"); return; }
    if (id) Object.assign(db.clients.find(c => c.id === id), data); else db.clients.push({ id: `c${Date.now()}`, ...data });
    saveDb("Cliente salvo"); closeDrawer(); render();
  }
  if (action === "add-generator") openGeneratorForm();
  if (action === "generator-details") openGeneratorForm(db.generators.find(g => g.id === id));
  if (action === "save-generator") {
    const form = document.querySelector("#generatorForm");
    if (!form || !form.reportValidity()) return;
    const fields = new FormData(form);
    const generator = {
      id: id || crypto.randomUUID(),
      name: fields.get("name").trim(),
      status: fields.get("status"),
      kva: number(fields.get("kva")),
      litersHour: number(fields.get("litersHour")),
      extraHour: number(fields.get("extraHour")),
      voltages: fields.getAll("voltages"),
      phases: fields.getAll("phases"),
    };
    if (!generator.name || generator.kva <= 0 || !generator.voltages.length || !generator.phases.length) {
      showToast("Informe nome e potência e selecione tensão e fase.");
      return;
    }
    await saveCatalog(button, "Gerador salvo", state => {
      const index = state.generators.findIndex(item => item.id === generator.id);
      if (index === -1) state.generators.push(generator);
      else state.generators[index] = { ...state.generators[index], ...generator };
    }, () => { closeDrawer(); render(); });
  }
  if (action === "vehicles") openVehicles();
  if (action === "edit-vehicle") openVehicleForm(id);
  if (action === "save-vehicle") {
    const form = document.querySelector("#vehicleForm");
    if (!form?.reportValidity()) return;
    const data = new FormData(form);
    const vehicle = {
      id: id || crypto.randomUUID(),
      name: data.get("name").trim(),
      plate: data.get("plate").trim().toUpperCase(),
      kmPerLiter: number(data.get("kmPerLiter")),
      fuelPrice: number(data.get("fuelPrice")),
    };
    if (!vehicle.name) { showToast("Informe o nome do veículo."); return; }
    await saveCatalog(button, "Veículo salvo", state => {
      state.vehicles = [...(state.vehicles || []).filter(item => item.id !== vehicle.id), vehicle];
    }, openVehicles);
  }
  if (action === "freight-settings") openFreightSettings();
  if (action === "save-settings") {
    const form = document.querySelector("#settingsForm");
    if (!form?.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    if (number(data.truckKmPerLiter) <= 0 || number(data.fuelPrice) < 0 || number(data.defaultKmPrice) < 0) {
      showToast("Confira o consumo do caminhão e os valores do frete.");
      return;
    }
    await saveCatalog(button, "Configurações atualizadas", state => {
      Object.assign(state.settings, {
        baseAddress: data.baseAddress.trim(),
        fuelPrice: number(data.fuelPrice),
        truckKmPerLiter: number(data.truckKmPerLiter),
        defaultKmPrice: number(data.defaultKmPrice),
      });
    }, closeDrawer);
  }
  if (action === "add-cost") openCostForm(id);
  if (action === "save-cost") await saveCostForm(button, id);
  if (action === "accessories" || action === "cost-settings") openListSettings(action);
  if (action === "save-list-settings") await saveListSettings(button, id);
  if (action === "emergency-settings") openEmergencySettings();
  if (action === "save-emergency") {
    const form = document.querySelector("#emergencyForm");
    if (!form?.reportValidity()) return;
    const fee = number(new FormData(form).get("fee"));
    await saveCatalog(button, "Taxa emergencial salva", state => { state.settings.emergencyFee = fee; }, closeDrawer);
  }
  if (action === "document-settings") openDocumentSettings();
  if (action === "save-document-settings") {
    const form = document.querySelector("#documentSettingsForm");
    if (!form?.reportValidity()) return;
    const templates = Object.fromEntries(new FormData(form));
    await saveCatalog(button, "Modelos atualizados", state => { state.settings.templates = templates; }, closeDrawer);
  }
});

document.addEventListener("input", event => {
  if (event.target.id === "quoteSearch") { quoteSearch = event.target.value; render(); const input = document.querySelector("#quoteSearch"); input?.focus(); input?.setSelectionRange(quoteSearch.length, quoteSearch.length); }
});

function closeMenu() {
  setMenuOpen(false);
  menuButton.focus();
}

menuButton.addEventListener("click", () => {
  setMenuOpen(true);
  closeMenuButton.focus();
});
closeMenuButton.addEventListener("click", closeMenu);
desktopLayout.addEventListener("change", () => setMenuOpen(false));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && sideNav.classList.contains("open")) closeMenu();
});
document.querySelector("#newQuoteFab").addEventListener("click", () => {
  if (!catalogSaving) startWizard();
});
overlay.addEventListener("click", () => {
  if (catalogSaving) return;
  if (overlay.dataset.drawer) closeDrawer();
  else closeMenu();
});

initializeCloud();

async function showDriverJobs() {
  selectedJob = null;
  const run = authRun;
  const area = document.querySelector("#driverJobs");
  const status = document.querySelector("#driverStatus");
  area.replaceChildren();
  status.textContent = "Carregando eventos…";
  try {
    const jobs = await listDriverJobs(profile.email);
    if (run !== authRun) return;
    area.innerHTML = `<div class="page-head"><div><h1>Meus eventos</h1></div><button class="secondary-button" data-driver-action="list">Atualizar</button></div>
      <div class="event-list">${jobs.sort((a, b) => a.eventDate.localeCompare(b.eventDate)).map(job => `
        <button class="quick-card driver-job-card" data-driver-action="open" data-id="${escapeHtml(job.id)}">
          <strong>${escapeHtml(job.eventName)}</strong><span>${dateLabel(job.eventDate)} · ${escapeHtml(job.vehicleName)}</span>
          <small>${stageLabels[job.operation.stage]}</small>
        </button>`).join("") || '<p class="panel">Nenhum evento atribuído.</p>'}</div>`;
    status.textContent = "";
  } catch {
    if (run !== authRun) return;
    area.innerHTML = '<button class="secondary-button" data-driver-action="list">Tentar novamente</button>';
    status.textContent = "Não foi possível carregar seus eventos.";
  }
}

async function openDriverJob(id) {
  const run = authRun;
  const status = document.querySelector("#driverStatus");
  status.textContent = "Carregando evento…";
  try {
    const job = await readDriverJob(id);
    if (run !== authRun) return;
    if (!job) throw new Error("Evento indisponível.");
    selectedJob = job;
    document.querySelector("#driverJobs").innerHTML = renderDriverJob(job);
    status.textContent = "";
  } catch {
    if (run === authRun) status.textContent = "Não foi possível abrir este evento.";
  }
}
