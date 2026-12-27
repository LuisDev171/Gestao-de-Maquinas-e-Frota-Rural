/* Gestão de Máquinas e Frota Rural | dados, regras e sincronização.
   Tudo é salvo primeiro no aparelho (funciona sem internet) e sincroniza com a nuvem (Supabase) quando há login e sinal. */
var Frota = (function () {
  var K = "agro-frota-v1", D, CFG = window.AGRO_CONFIG || {}, DIA = 86400000;
  var TIPOS_M = ["Trator", "Colheitadeira", "Pulverizador", "Caminhão", "Caminhonete", "Implemento", "Gerador", "Outro"];
  var REG = { horimetro: "Leitura", abastecimento: "Abastecimento", manutencao: "Manutenção" };
  var ROLES = { dono: "Dono", gerente: "Gerente", campo: "Operador" };
  var AV_H = 25, AV_KM = 500, AV_DIAS = 30;
  var estado = { sync: "", msg: "", rodando: false };

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
  }
  function novo() { return { cfg: { nome: "" }, maquinas: [], registros: [], outbox: [], lastSync: "", sess: null, modo: "" }; }
  function carregar() { try { var x = JSON.parse(localStorage.getItem(K)); if (x && x.cfg && Array.isArray(x.maquinas) && Array.isArray(x.registros)) { x.outbox = x.outbox || []; return x; } } catch (e) {} return novo(); }
  function salvar() { try { localStorage.setItem(K, JSON.stringify(D)); return true; } catch (e) { return false; } }
  D = carregar();

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pad(n) { return String(n).padStart(2, "0"); }
  function iso(ts) { var d = new Date(ts); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function hoje() { return iso(Date.now()); }
  function mais(data, dias) { return iso(new Date(data + "T12:00:00").getTime() + dias * DIA); }
  function dias(a, b) { return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / DIA); }
  function valida(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || "") && iso(new Date(s + "T12:00:00")) === s; }
  function dataBr(s) { return valida(s) ? s.slice(8) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : ""; }
  function curta(s) { return valida(s) ? s.slice(8) + "/" + s.slice(5, 7) : ""; }
  function num(v) { var t = String(v == null ? "" : v).trim(); if (t.indexOf(",") >= 0) t = t.replace(/\./g, "").replace(",", "."); else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); var n = parseFloat(t); return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0; }
  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function rs(v) { return "R$ " + r2(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fmt(v, c) { return Number(v).toLocaleString("pt-BR", { maximumFractionDigits: c == null ? 1 : c }); }

  /* ---------- perfil e permissões ---------- */
  function perfil() { return D.sess && D.sess.perfil ? D.sess.perfil : { role: "dono", nome: "", propriedade_id: "local" }; }
  function role() { return perfil().role; }
  function gestao() { var r = role(); return r === "dono" || r === "gerente"; }
  function pode(acao) { if (acao === "campo") return true; return gestao(); } // custo, manutenção, cadastro, exclusão
  function propId() { return perfil().propriedade_id; }
  function nuvemConfigurada() { return !!(CFG.url && CFG.anon); }
  function logado() { return !!(D.sess && D.sess.token); }
  function modo() { return D.modo; }
  function setModo(m) { D.modo = m; salvar(); }
  function marca(tabela, id) { if (!D.outbox.some(function (o) { return o.t === tabela && o.id === id; })) D.outbox.push({ t: tabela, id: id }); }
  function agora() { return new Date().toISOString(); }

  /* ---------- situação de cada máquina, calculada a partir do histórico ---------- */
  var cache = null, cv = -1, ver = 0;
  function tocou() { ver++; }
  function ordem(a, b) { if (a.data !== b.data) return a.data < b.data ? -1 : 1; if ((a.leitura || 0) !== (b.leitura || 0)) return (a.leitura || 0) - (b.leitura || 0); return a.updated_at < b.updated_at ? -1 : a.updated_at > b.updated_at ? 1 : 0; }
  function maquinas(f) {
    f = f || {};
    return D.maquinas.filter(function (m) { return !m.deleted && (!f.status || m.status === f.status); }).sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR"); });
  }
  function maq(id) { return D.maquinas.find(function (m) { return m.id === id; }); }
  function regs(id) { return D.registros.filter(function (r) { return !r.deleted && r.maquina_id === id; }).sort(ordem); }
  function limiteAviso(m) { return m.unidade === "km" ? AV_KM : AV_H; }
  function calc() {
    if (cache && cv === ver) return cache;
    var out = {};
    D.maquinas.forEach(function (m) {
      if (m.deleted) return;
      var R = regs(m.id), atual = m.leitura_inicial, ultData = "", comb = 0, manut = 0, litrosTot = 0, ab = [], ultPrev = null;
      R.forEach(function (r) {
        if (r.leitura > 0) { if (r.leitura >= atual) atual = r.leitura; if (!ultData || r.data > ultData) ultData = r.data; }
        if (r.tipo === "abastecimento") { comb += r.valor; litrosTot += r.litros; if (r.leitura > 0 && r.litros > 0) ab.push(r); }
        if (r.tipo === "manutencao") { manut += r.valor; if (r.subtipo === "preventiva" && r.leitura > 0 && (!ultPrev || r.leitura >= ultPrev.leitura)) ultPrev = r; }
      });
      var uso = r2(atual - m.leitura_inicial), consumo = null;
      ab.sort(function (a, b) { return a.leitura - b.leitura; });
      if (ab.length >= 2) { var lt = 0; for (var i = 1; i < ab.length; i++) lt += ab[i].litros; var span = ab[ab.length - 1].leitura - ab[0].leitura; if (span > 0) consumo = m.unidade === "km" ? r2(span / lt) : r2(lt / span); }
      var total = r2(comb + manut), custoUn = uso > 0 ? r2(total / uso) : null;
      var prox = null, faltam = null, rev = "sem";
      if (m.intervalo > 0) {
        prox = ultPrev ? (ultPrev.proxima > 0 ? ultPrev.proxima : ultPrev.leitura + m.intervalo) : m.base_revisao + m.intervalo;
        faltam = r2(prox - atual); rev = faltam <= 0 ? "vencida" : faltam <= limiteAviso(m) ? "proxima" : "ok";
      }
      var dsl = ultData ? dias(ultData, hoje()) : null;
      out[m.id] = { atual: atual, ultData: ultData, uso: uso, consumo: consumo, comb: r2(comb), manut: r2(manut), total: total, custoUn: custoUn, litros: r2(litrosTot), prox: prox, faltam: faltam, rev: rev, ultPrev: ultPrev, diasSemLeitura: dsl, semLeitura: m.status === "ativa" && dsl !== null && dsl > AV_DIAS };
    });
    cache = out; cv = ver; return out;
  }
  function pos(id) { return calc()[id]; }

  function alertas() {
    var L = [];
    maquinas({ status: "ativa" }).forEach(function (m) {
      var p = pos(m.id), u = m.unidade;
      if (p.rev === "vencida") L.push({ tipo: "vencida", maquina_id: m.id, nome: m.nome, texto: "Revisão vencida há " + fmt(-p.faltam, 0) + " " + u, ordem: p.faltam });
      else if (p.rev === "proxima") L.push({ tipo: "proxima", maquina_id: m.id, nome: m.nome, texto: "Revisão em " + fmt(p.faltam, 0) + " " + u + " (aos " + fmt(p.prox, 0) + " " + u + ")", ordem: p.faltam });
      if (p.semLeitura) L.push({ tipo: "semleitura", maquina_id: m.id, nome: m.nome, texto: p.diasSemLeitura === null ? "Nenhuma leitura registrada" : "Sem leitura há " + p.diasSemLeitura + " dias", ordem: p.diasSemLeitura === null ? 9999 : p.diasSemLeitura });
    });
    var pr = { vencida: 0, proxima: 1, semleitura: 2 };
    return L.sort(function (a, b) { return pr[a.tipo] - pr[b.tipo] || a.ordem - b.ordem; });
  }
  function resumo() {
    var ym = hoje().slice(0, 7), r = { ativas: maquinas({ status: "ativa" }).length, vencidas: 0, proximas: 0, custoMes: 0, combMes: 0, manutMes: 0 };
    maquinas({ status: "ativa" }).forEach(function (m) { var p = pos(m.id); if (p.rev === "vencida") r.vencidas++; if (p.rev === "proxima") r.proximas++; });
    D.registros.forEach(function (x) { if (x.deleted || x.data.slice(0, 7) !== ym) return; var m = maq(x.maquina_id); if (!m || m.deleted) return; if (x.tipo === "abastecimento") r.combMes += x.valor; if (x.tipo === "manutencao") r.manutMes += x.valor; });
    r.combMes = r2(r.combMes); r.manutMes = r2(r.manutMes); r.custoMes = r2(r.combMes + r.manutMes); return r;
  }

  /* ---------- cadastro e registros ---------- */
  function dadosMaq(d) {
    var un = d.unidade === "km" ? "km" : "h", ini = num(d.leitura_inicial), iv = Math.round(num(d.intervalo));
    return { nome: String(d.nome || "").trim().slice(0, 50), tipo: TIPOS_M.indexOf(d.tipo) >= 0 ? d.tipo : "Outro", identificacao: String(d.identificacao || "").trim().slice(0, 30), ano: String(d.ano || "").trim().slice(0, 4), unidade: un, leitura_inicial: ini, intervalo: iv,
      base_revisao: String(d.base_revisao == null ? "" : d.base_revisao).trim() === "" ? ini : num(d.base_revisao), obs: String(d.obs || "").trim().slice(0, 200) };
  }
  function checaMaq(x, id) {
    if (!x.nome) return "Digite o nome da máquina.";
    if (x.ano && (!/^\d{4}$/.test(x.ano) || +x.ano < 1950 || +x.ano > 2100)) return "Ano inválido.";
    if (x.leitura_inicial > 99999999) return "Leitura inicial grande demais.";
    if (x.intervalo > 1000000) return "Intervalo de revisão grande demais.";
    if (x.base_revisao > x.leitura_inicial && x.intervalo > 0 && false) return "";
    var dup = maquinas().some(function (m) { return m.id !== id && m.nome.toLowerCase() === x.nome.toLowerCase(); }); if (dup) return "Já existe uma máquina chamada " + x.nome + ".";
    return "";
  }
  function maqAdd(d) {
    if (!pode("editar")) return { erro: "Só dono ou gerente cadastra máquinas." };
    var x = dadosMaq(d), er = checaMaq(x, ""); if (er) return { erro: er };
    var m = { id: uuid(), propriedade_id: propId(), nome: x.nome, tipo: x.tipo, identificacao: x.identificacao, ano: x.ano, unidade: x.unidade, leitura_inicial: x.leitura_inicial, base_revisao: x.base_revisao, intervalo: x.intervalo, status: "ativa", obs: x.obs, deleted: false, updated_at: agora() };
    D.maquinas.push(m); marca("maquinas", m.id); tocou(); salvar(); return { maquina: m };
  }
  function maqUpd(id, d) {
    if (!pode("editar")) return { erro: "Seu perfil não pode editar máquinas." }; var m = maq(id); if (!m) return { erro: "Máquina não encontrada." };
    var x = dadosMaq(d), er = checaMaq(x, id); if (er) return { erro: er };
    ["nome", "tipo", "identificacao", "ano", "unidade", "leitura_inicial", "base_revisao", "intervalo", "obs"].forEach(function (k) { m[k] = x[k]; });
    m.updated_at = agora(); marca("maquinas", id); tocou(); salvar(); return { maquina: m };
  }
  function maqStatus(id, st) {
    if (!pode("editar")) return false; var m = maq(id); if (!m) return false; m.status = st === "baixada" ? "baixada" : "ativa"; m.updated_at = agora(); marca("maquinas", id); tocou(); salvar(); return true;
  }
  function maqDel(id) {
    if (!pode("editar")) return false; var m = maq(id); if (!m) return false; m.deleted = true; m.updated_at = agora(); marca("maquinas", id);
    D.registros.forEach(function (r) { if (r.maquina_id === id && !r.deleted) { r.deleted = true; r.updated_at = agora(); marca("registros", r.id); } }); tocou(); salvar(); return true;
  }
  function checaReg(m, d) {
    var tipo = d.tipo; if (!REG[tipo]) return "Escolha o tipo do registro.";
    if (tipo === "manutencao" && !pode("manutencao")) return "Só dono ou gerente registra manutenção.";
    if (!valida(d.data)) return "Escolha a data."; if (d.data > hoje()) return "A data não pode ser no futuro.";
    if (m.status !== "ativa") return "A máquina está baixada. Reative para registrar.";
    var c = { leitura: 0, litros: 0, valor: 0, subtipo: "", descricao: "", proxima: 0, responsavel: String(d.responsavel || "").trim().slice(0, 40), obs: String(d.obs || "").trim().slice(0, 200) };
    var un = m.unidade, lt = String(d.leitura == null ? "" : d.leitura).trim();
    if (lt !== "") { c.leitura = num(lt); if (!(c.leitura > 0) || c.leitura > 99999999) return "Leitura inválida."; }
    if (tipo === "horimetro" && !c.leitura) return "Digite a leitura do " + (un === "km" ? "odômetro" : "horímetro") + ".";
    if (c.leitura) {
      var lo = m.leitura_inicial, hi = Infinity, hid = "";
      regs(m.id).forEach(function (r) { if (!(r.leitura > 0) || (d.ignorar && d.ignorar === r.id)) return; if (r.data <= d.data) { if (r.leitura > lo) lo = r.leitura; } else if (r.leitura < hi) hi = r.leitura; });
      if (c.leitura < lo) return "A leitura não pode ser menor que " + fmt(lo, 1) + " " + un + " (a anterior).";
      if (c.leitura > hi) return "A leitura não pode ser maior que " + fmt(hi, 1) + " " + un + ", que já foi registrada em data posterior.";
    }
    if (tipo === "abastecimento") { c.litros = num(d.litros); if (!(c.litros > 0 && c.litros <= 5000)) return "Digite os litros (até 5000)."; }
    var v = String(d.valor == null ? "" : d.valor).trim(); if (v !== "") { if (!pode("valor")) return "Só dono ou gerente informa valores."; c.valor = r2(num(v)); if (c.valor > 99999999) return "Valor grande demais."; }
    if (tipo === "manutencao") {
      c.subtipo = d.subtipo === "corretiva" ? "corretiva" : "preventiva"; c.descricao = String(d.descricao || "").trim().slice(0, 100); if (!c.descricao) return "Descreva o serviço feito.";
      if (c.subtipo === "preventiva" && !c.leitura) return "Informe a leitura em que a revisão foi feita.";
      var px = String(d.proxima == null ? "" : d.proxima).trim(); if (px !== "") { c.proxima = num(px); if (c.subtipo !== "preventiva") c.proxima = 0; else if (!(c.proxima > c.leitura)) return "A próxima revisão precisa ser depois da leitura atual."; }
    }
    return c;
  }
  function regAdd(d) {
    var m = maq(d.maquina); if (!m || m.deleted) return { erro: "Escolha a máquina." };
    var c = checaReg(m, d); if (typeof c === "string") return { erro: c };
    var r = { id: uuid(), propriedade_id: propId(), maquina_id: m.id, tipo: d.tipo, data: d.data, leitura: c.leitura, litros: c.litros, valor: c.valor, subtipo: c.subtipo, descricao: c.descricao, proxima: c.proxima, responsavel: c.responsavel, obs: c.obs, deleted: false, updated_at: agora() };
    D.registros.push(r); marca("registros", r.id); tocou(); salvar(); return { registro: r };
  }
  function regDel(id) { if (!pode("editar")) return false; var r = D.registros.find(function (x) { return x.id === id; }); if (!r) return false; r.deleted = true; r.updated_at = agora(); marca("registros", id); tocou(); salvar(); return true; }

  function planilha(L) { return "\ufeff" + L.map(function (r) { return r.map(function (c) { c = String(c); if (/^[=+\-@]/.test(c)) c = "'" + c; return '"' + c.replace(/"/g, '""') + '"'; }).join(";"); }).join("\r\n"); }
  function vir(n) { return n == null || n === "" ? "" : String(n).replace(".", ","); }
  function csvMaquinas() {
    var L = [["Máquina", "Tipo", "Identificação", "Ano", "Unidade", "Situação", "Leitura atual", "Uso desde o cadastro", "Consumo médio", "Próxima revisão", "Falta para a revisão", "Combustível (R$)", "Manutenção (R$)", "Custo total (R$)", "Custo por unidade (R$)"]];
    maquinas().forEach(function (m) { var p = pos(m.id); L.push([m.nome, m.tipo, m.identificacao, m.ano, m.unidade, m.status === "ativa" ? "Ativa" : "Baixada", vir(p.atual), vir(p.uso), vir(p.consumo), vir(p.prox), vir(p.faltam), vir(p.comb), vir(p.manut), vir(p.total), vir(p.custoUn)]); });
    return planilha(L);
  }
  function csvRegistros() {
    var L = [["Data", "Máquina", "Tipo", "Leitura", "Litros", "Valor (R$)", "Serviço", "Descrição", "Próxima revisão", "Responsável", "Observação"]];
    D.registros.filter(function (r) { var m = maq(r.maquina_id); return !r.deleted && m && !m.deleted; }).sort(ordem).forEach(function (r) { L.push([dataBr(r.data), maq(r.maquina_id).nome, REG[r.tipo], vir(r.leitura || ""), vir(r.litros || ""), vir(r.valor || ""), r.subtipo === "preventiva" ? "Preventiva" : r.subtipo === "corretiva" ? "Corretiva" : "", r.descricao, vir(r.proxima || ""), r.responsavel, r.obs]); });
    return planilha(L);
  }

  /* ---------- nuvem ---------- */
  function ping(m) { estado.msg = m; if (Frota.onEstado) Frota.onEstado(); }
  function http(met, caminho, corpo, extra, semAuth) {
    var h = { "apikey": CFG.anon, "Content-Type": "application/json" };
    if (!semAuth && D.sess) h.Authorization = "Bearer " + D.sess.token;
    Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
    return fetch(CFG.url.replace(/\/$/, "") + caminho, { method: met, headers: h, body: corpo ? JSON.stringify(corpo) : undefined }).then(function (r) {
      return r.text().then(function (tx) { var j = null; try { j = tx ? JSON.parse(tx) : null; } catch (e) {} if (!r.ok) { var er = new Error((j && (j.msg || j.message || j.error_description || j.error)) || ("Erro " + r.status)); er.status = r.status; throw er; } return j; });
    });
  }
  function comRenovacao(f) {
    return f().catch(function (e) {
      if (e.status === 401 && D.sess && D.sess.refresh) return renovar().then(f);
      throw e;
    });
  }
  function renovar() {
    return http("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: D.sess.refresh }, null, true).then(function (j) { D.sess.token = j.access_token; D.sess.refresh = j.refresh_token || D.sess.refresh; salvar(); }).catch(function (e) { D.sess = null; salvar(); throw e; });
  }
  function carregarPerfil() {
    return http("GET", "/rest/v1/perfis?id=eq." + encodeURIComponent(D.sess.user.id) + "&select=nome,role,propriedade_id").then(function (l) {
      if (!l || !l[0]) throw new Error("Seu usuário ainda não está ligado a uma propriedade.");
      D.sess.perfil = l[0]; salvar();
      return http("GET", "/rest/v1/propriedades?id=eq." + l[0].propriedade_id + "&select=nome").then(function (p) { if (p && p[0]) { D.cfg.nome = p[0].nome; salvar(); } });
    });
  }
  function entrar(email, senha) {
    if (!nuvemConfigurada()) return Promise.reject(new Error("A nuvem ainda não foi configurada."));
    return http("POST", "/auth/v1/token?grant_type=password", { email: email, password: senha }, null, true).then(function (j) {
      D.sess = { token: j.access_token, refresh: j.refresh_token, user: { id: j.user.id, email: j.user.email } }; D.modo = "nuvem"; salvar();
      return carregarPerfil();
    }).then(function () { return sincronizar(); });
  }
  function criarConta(email, senha, nome) {
    if (!nuvemConfigurada()) return Promise.reject(new Error("A nuvem ainda não foi configurada."));
    return http("POST", "/auth/v1/signup", { email: email, password: senha, data: { nome: nome || "" } }, null, true).then(function (j) {
      if (!j || !j.access_token) throw new Error("Conta criada. Confirme o e-mail e depois entre.");
      D.sess = { token: j.access_token, refresh: j.refresh_token, user: { id: j.user.id, email: j.user.email } }; D.modo = "nuvem"; salvar();
      return carregarPerfil();
    }).then(function () { return sincronizar(); });
  }
  function sair() { D.sess = null; D.modo = ""; D.lastSync = ""; D.outbox = []; D.maquinas = []; D.registros = []; tocou(); salvar(); }
  function pendentes() { return D.outbox.length; }

  function empurrar(tabela) {
    var ids = D.outbox.filter(function (o) { return o.t === tabela; }).map(function (o) { return o.id; });
    if (!ids.length) return Promise.resolve();
    var lista = D[tabela].filter(function (r) { return ids.indexOf(r.id) >= 0; });
    var feitos = [];
    function lote(i) {
      if (i >= lista.length) return Promise.resolve();
      var parte = lista.slice(i, i + 50);
      return comRenovacao(function () { return http("POST", "/rest/v1/" + tabela + "?on_conflict=id", parte.map(function (r) { var c = {}; Object.keys(r).forEach(function (k) { if (k !== "updated_at") c[k] = r[k]; }); return c; }), { Prefer: "resolution=merge-duplicates,return=minimal" }); })
        .then(function () { parte.forEach(function (r) { feitos.push(r.id); }); return lote(i + 50); });
    }
    return lote(0).then(function () { D.outbox = D.outbox.filter(function (o) { return !(o.t === tabela && feitos.indexOf(o.id) >= 0); }); salvar(); });
  }
  function puxar(tabela) {
    var q = "/rest/v1/" + tabela + "?select=*&order=updated_at.asc&limit=1000" + (D.lastSync ? "&updated_at=gt." + encodeURIComponent(D.lastSync) : "");
    return comRenovacao(function () { return http("GET", q); }).then(function (linhas) {
      var maior = D.lastSync;
      (linhas || []).forEach(function (r) {
        if (r.updated_at > maior) maior = r.updated_at;
        if (D.outbox.some(function (o) { return o.t === tabela && o.id === r.id; })) return;
        if (tabela === "registros") { r.leitura = Number(r.leitura); r.litros = Number(r.litros); r.valor = Number(r.valor); r.proxima = Number(r.proxima); }
        if (tabela === "maquinas") { r.leitura_inicial = Number(r.leitura_inicial); r.base_revisao = Number(r.base_revisao); r.intervalo = Number(r.intervalo); }
        var i = D[tabela].findIndex(function (x) { return x.id === r.id; });
        if (i >= 0) D[tabela][i] = r; else D[tabela].push(r);
        tocou();
      });
      return { maior: maior, n: (linhas || []).length };
    });
  }
  function sincronizar() {
    if (!nuvemConfigurada() || !logado() || estado.rodando) return Promise.resolve(false);
    if (typeof navigator !== "undefined" && navigator.onLine === false) { estado.sync = "offline"; ping("Sem internet. Os dados ficam salvos neste aparelho."); return Promise.resolve(false); }
    estado.rodando = true; estado.sync = "sincronizando"; ping("Sincronizando...");
    return empurrar("maquinas").then(function () { return empurrar("registros"); })
      .then(function () { return puxar("maquinas"); }).then(function (a) { return puxar("registros").then(function (b) { var m = a.maior > b.maior ? a.maior : b.maior; if (m > D.lastSync) D.lastSync = m; salvar(); }); })
      .then(function () { tocou(); estado.sync = "ok"; estado.rodando = false; ping("Sincronizado"); return true; })
      .catch(function (e) { estado.rodando = false; estado.sync = "erro"; ping(e.status === 401 ? "Sessão expirada. Entre de novo." : "Não sincronizou: " + e.message); return false; });
  }


  /* ---------- exemplos (só modo local) ---------- */
  function demo() {
    function dd(n) { return iso(Date.now() - n * DIA); }
    function M(nome, tipo, ident, ano, un, ini, iv, base) { return maqAdd({ nome: nome, tipo: tipo, identificacao: ident, ano: ano, unidade: un, leitura_inicial: ini, intervalo: iv, base_revisao: base }).maquina; }
    function A(m, d, leit, l, v, resp) { return regAdd({ maquina: m.id, tipo: "abastecimento", data: dd(d), leitura: leit, litros: l, valor: v, responsavel: resp || "" }); }
    function L(m, d, leit, resp) { return regAdd({ maquina: m.id, tipo: "horimetro", data: dd(d), leitura: leit, responsavel: resp || "" }); }
    function P(m, d, leit, desc, v, prox) { return regAdd({ maquina: m.id, tipo: "manutencao", subtipo: "preventiva", data: dd(d), leitura: leit, descricao: desc, valor: v, proxima: prox || "" }); }
    function C(m, d, leit, desc, v) { return regAdd({ maquina: m.id, tipo: "manutencao", subtipo: "corretiva", data: dd(d), leitura: leit, descricao: desc, valor: v }); }
    var t = M("Trator John Deere 6110J", "Trator", "JD-6110", "2019", "h", 4120, 250, 4120);
    P(t, 100, 4150, "Revisão de 250 h: óleo, filtros e graxa", 1850, 4400); A(t, 95, 4152, 200, 1240, "Seu Jair"); A(t, 70, 4215, 690, 4278, "Seu Jair"); A(t, 45, 4290, 820, 5084, "Marcos"); A(t, 20, 4350, 650, 4030, "Marcos");
    C(t, 15, 4358, "Troca de mangueira hidráulica", 620); L(t, 2, 4398, "Seu Jair");
    var c = M("Colheitadeira New Holland CR", "Colheitadeira", "NH-CR", "2017", "h", 2400, 300, 2400);
    A(c, 90, 2520, 1800, 11160, "Marcos"); P(c, 60, 2600, "Revisão de 300 h: correias, filtros e óleo do motor", 4200); A(c, 40, 2680, 3000, 18600, "Marcos"); A(c, 10, 2790, 4000, 24800, "Marcos"); L(c, 1, 2915, "Marcos");
    var p = M("Pulverizador Jacto Uniport", "Pulverizador", "JAC-3030", "2021", "h", 1500, 250, 1500);
    P(p, 50, 1640, "Revisão de 250 h e troca de bicos", 2300, 1890); A(p, 30, 1672, 150, 930, "Seu Jair"); A(p, 5, 1730, 340, 2108, "Seu Jair");
    var k = M("Caminhão Mercedes 1519", "Caminhão", "ABC-1D23", "2014", "km", 182000, 10000, 180000);
    A(k, 40, 184500, 120, 744, "Zé"); A(k, 18, 186100, 190, 1178, "Zé"); A(k, 3, 188200, 260, 1612, "Zé");
    var s = M("Trator Massey Ferguson 275", "Trator", "MF-275", "2008", "h", 7000, 250, 7300);
    P(s, 120, 7300, "Revisão de 250 h", 1400, 7550); A(s, 60, 7390, 300, 1860, "Marcos"); A(s, 41, 7480, 900, 5580, "Marcos");
    D.cfg.nome = D.cfg.nome || "Fazenda Santa Luzia"; salvar();
  }
  function limparTudo() { D = novo(); tocou(); salvar(); }

  return { TIPOS_M: TIPOS_M, REG: REG, ROLES: ROLES, AV_H: AV_H, AV_KM: AV_KM, AV_DIAS: AV_DIAS, esc: esc, hoje: hoje, valida: valida, dataBr: dataBr, curta: curta, num: num, rs: rs, fmt: fmt, mais: mais, dias: dias,
    D: function () { return D; }, salvar: salvar, estado: estado, perfil: perfil, role: role, pode: pode, nuvemConfigurada: nuvemConfigurada, logado: logado, modo: modo, setModo: setModo,
    maquinas: maquinas, maq: maq, regs: regs, pos: pos, alertas: alertas, resumo: resumo,
    maqAdd: maqAdd, maqUpd: maqUpd, maqStatus: maqStatus, maqDel: maqDel, regAdd: regAdd, regDel: regDel, csvMaquinas: csvMaquinas, csvRegistros: csvRegistros,
    entrar: entrar, criarConta: criarConta, sair: sair, sincronizar: sincronizar, pendentes: pendentes, demo: demo, limparTudo: limparTudo, onEstado: null,
    exportar: function () { return JSON.stringify({ cfg: D.cfg, maquinas: D.maquinas, registros: D.registros }); },
    importar: function (t) { var x = JSON.parse(t); if (!x || !Array.isArray(x.maquinas) || !Array.isArray(x.registros)) throw new Error("arquivo inválido"); D.maquinas = x.maquinas; D.registros = x.registros; D.cfg = x.cfg || D.cfg; D.outbox = []; D.maquinas.forEach(function (a) { marca("maquinas", a.id); }); D.registros.forEach(function (e) { marca("registros", e.id); }); tocou(); salvar(); } };
})();
