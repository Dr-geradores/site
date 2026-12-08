const nextStep = {
  assigned: "preparing", preparing: "departed", departed: "arrived",
  arrived: "running", running: "stopped", stopped: "packed", packed: "returned",
};

export const stageLabels = {
  assigned: "Aguardando início", preparing: "Preparando saída", departed: "Em deslocamento",
  arrived: "No evento", running: "Gerador ligado", stopped: "Gerador desligado",
  packed: "Pronto para voltar", returned: "Caminhão devolvido",
};

export function updateOperation(job, action, fields, now) {
  const old = job.operation;
  const operation = structuredClone(old);
  if (!job.active || old.stage === "returned") throw new Error("Este evento não está aberto para lançamentos.");
  const liters = fields.liters == null || fields.liters === "" ? NaN : Number(fields.liters);
  const odometer = fields.odometer == null || fields.odometer === "" ? NaN : Number(fields.odometer);
  const valid = value => Number.isFinite(value) && value >= 0;
  if (action === "fuel") {
    if (old.stage === "assigned") throw new Error("Inicie o evento antes de registrar o abastecimento.");
    const price = Number(fields.price);
    if (!["truck", "generator"].includes(fields.target) || !(liters > 0) || !valid(liters) ||
        fields.price == null || fields.price === "" || !valid(price)) {
      throw new Error("Informe litros e preço por litro.");
    }
    if (operation.fuel.length >= 120) throw new Error("O evento atingiu o limite de abastecimentos.");
    operation.fuel.push({ target: fields.target, liters, price, at: now });
    return operation;
  }

  if (action === "checklist") {
    const key = old.stage === "preparing" ? "departureChecks" : old.stage === "stopped" ? "returnChecks" : "";
    if (!key) throw new Error("Este checklist já foi concluído.");
    operation[key] = job.checklist.map((_, index) => index).filter(index => fields.checks.includes(String(index)));
    return operation;
  }

  if (nextStep[old.stage] !== action) throw new Error("A etapa mudou. Confira o estado atual do evento.");
  if (action === "preparing") operation.startedAt = now;
  if (action === "departed" || action === "packed") {
    if (!job.checklist.every((_, i) => fields.checks.includes(String(i)))) {
      throw new Error("Confira todos os itens do checklist antes de continuar.");
    }
    if (action === "departed") operation.departureChecks = job.checklist.map((_, i) => i);
    else operation.returnChecks = job.checklist.map((_, i) => i);
  }
  if (action === "departed" || action === "returned") {
    if (!valid(odometer) || (action === "returned" && odometer < old.departure.odometer)) {
      throw new Error("Confira a quilometragem do caminhão.");
    }
    operation[action === "departed" ? "departure" : "returned"] = { at: now, odometer };
  }
  if (action === "arrived") operation.arrival = now;
  if (action === "running" || action === "stopped") {
    if (!valid(liters)) throw new Error("Informe o nível de combustível em litros.");
    const timestamp = Date.parse(fields.time);
    const previous = Date.parse(action === "running" ? old.arrival : old.generatorOn.at);
    if (!Number.isFinite(timestamp) || timestamp < previous || timestamp > Date.parse(now) + 60000) {
      throw new Error("Confira a data e o horário do gerador.");
    }
    operation[action === "running" ? "generatorOn" : "generatorOff"] = { at: new Date(timestamp).toISOString(), liters };
  }
  operation.stage = action;
  return operation;
}

const stageActions = {
  assigned: "Iniciar evento", preparing: "Confirmar saída da empresa", departed: "Registrar chegada ao evento",
  arrived: "Registrar gerador ligado", running: "Registrar gerador desligado",
  stopped: "Concluir checklist de retorno", packed: "Confirmar devolução do caminhão",
};

function escape(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

const stamp = value => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const decimal = value => Number(value).toLocaleString("pt-BR");
const currency = value => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function renderOperationLog(job, admin = false) {
  const op = job.operation;
  const lines = [];
  if (op.startedAt) lines.push(["Início da preparação", stamp(op.startedAt)]);
  if (op.departure) lines.push(["Saída da empresa", `${stamp(op.departure.at)} · ${decimal(op.departure.odometer)} km`]);
  if (op.arrival) lines.push(["Chegada ao evento", stamp(op.arrival)]);
  if (op.generatorOn) lines.push(["Gerador ligado", `${stamp(op.generatorOn.at)} · ${decimal(op.generatorOn.liters)} L`]);
  if (op.generatorOff) lines.push(["Gerador desligado", `${stamp(op.generatorOff.at)} · ${decimal(op.generatorOff.liters)} L`]);
  if (op.returned) {
    lines.push(["Devolução do caminhão", `${stamp(op.returned.at)} · ${decimal(op.returned.odometer)} km`]);
    lines.push(["Distância percorrida", `${decimal(op.returned.odometer - op.departure.odometer)} km`]);
  }
  const fuel = op.fuel.map(entry => `<li>${entry.target === "truck" ? "Caminhão" : "Gerador"}
    · ${stamp(entry.at)} · ${decimal(entry.liters)} L × ${currency(entry.price)}/L</li>`).join("");
  const totals = admin && op.fuel.length ? ["truck", "generator"].map(target => {
    const cost = op.fuel.reduce((sum, entry) => sum + (entry.target === target ? entry.liters * entry.price : 0), 0);
    return `<p>${target === "truck" ? "Combustível do caminhão" : "Combustível do gerador"}: <strong>${currency(cost)}</strong></p>`;
  }).join("") : "";
  const checklists = [
    ["Checklist de saída", op.departureChecks],
    ["Checklist de retorno", op.returnChecks],
  ].filter(([, checks]) => checks?.length).map(([label, checks]) =>
    `<h4>${label}</h4><ul>${checks.map(index => `<li>${escape(job.checklist[index])}</li>`).join("")}</ul>`
  ).join("");
  return `<section class="panel"><h3>Registros do evento</h3>
    ${lines.length ? `<dl class="operation-log">${lines.map(([title, text]) => `<dt>${title}</dt><dd>${text}</dd>`).join("")}</dl>` : "<p>Nenhuma etapa registrada.</p>"}
    <h4>Abastecimentos</h4>${fuel ? `<ul>${fuel}</ul>` : "<p>Nenhum abastecimento registrado.</p>"}${totals}${checklists}
  </section>`;
}

export function renderDriverJob(job, now = new Date()) {
  const op = job.operation;
  const checklist = op.stage === "preparing" || op.stage === "stopped";
  const checks = op.stage === "preparing" ? op.departureChecks : op.returnChecks;
  const km = op.stage === "preparing" || op.stage === "packed";
  const generator = op.stage === "arrived" || op.stage === "running";
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const fields = [
    checklist ? `<fieldset class="check-list driver-checks"><legend>${op.stage === "preparing" ? "Checklist de saída" : "Checklist de retorno"}</legend>
      ${job.checklist.map((label, index) => `<label class="check-item"><input type="checkbox" name="checks" value="${index}" ${checks?.includes(index) ? "checked" : ""}>${escape(label)}</label>`).join("")}
      <button class="secondary-button" type="submit" name="operation" value="checklist" formnovalidate>Salvar checklist</button></fieldset>` : "",
    km ? `<div class="field"><label for="jobOdometer">Quilometragem no painel (km)</label><input id="jobOdometer" name="odometer" inputmode="numeric" type="number" min="${op.stage === "packed" ? op.departure.odometer : 0}" step="1" required></div>` : "",
    generator ? `<div class="field"><label for="jobTime">Data e horário</label><input id="jobTime" name="time" type="datetime-local" value="${local}" required></div>
      <div class="field"><label for="jobLevel">Combustível no gerador (litros)</label><input id="jobLevel" name="liters" inputmode="decimal" type="number" min="0" step="0.01" required></div>` : "",
  ].join("");
  return `<button class="secondary-button" data-driver-action="list">Meus eventos</button>
    <div class="page-head"><div><h1>${escape(job.eventName)}</h1><p>${escape(job.address)}</p></div></div>
    <section class="panel"><strong>${stageLabels[op.stage]}</strong><p>Caminhão: ${escape(job.vehicleName)}<br>Gerador: ${escape(job.generatorName)}</p></section>
    ${op.stage !== "returned" ? `<section class="panel"><form id="operationForm" class="form-grid">${fields}
      <button class="primary-button" type="submit" name="operation" value="${nextStep[op.stage]}">${stageActions[op.stage]}</button></form></section>` : ""}
    ${!["assigned", "returned"].includes(op.stage) ? `<details class="panel driver-fuel"><summary>Registrar abastecimento</summary>
      <form id="driverFuelForm" class="form-grid">
        <div class="field"><label for="fuelTarget">Abastecer</label><select id="fuelTarget" name="target"><option value="generator">Gerador</option><option value="truck">Caminhão</option></select></div>
        <div class="field"><label for="jobFuelLiters">Litros abastecidos</label><input id="jobFuelLiters" name="liters" inputmode="decimal" type="number" min="0.01" step="0.01" required></div>
        <div class="field"><label for="jobFuelPrice">Preço do diesel (R$/L)</label><input id="jobFuelPrice" name="price" inputmode="decimal" type="number" min="0" step="0.01" required></div>
        <button class="primary-button" type="submit">Salvar abastecimento</button>
      </form></details>` : ""}
    ${renderOperationLog(job)}`;
}
