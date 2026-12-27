(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = Frota.esc, rs = Frota.rs, fmt = Frota.fmt, app = $("#app");
  var S = { tab: "frota", mid: null, form: null, reg: null, q: "", fSit: "", toastT: null, syncT: null, auth: "entrar" };
  var REV = { vencida: ["Revisão vencida", "red"], proxima: ["Revisão próxima", "amb"], ok: ["Em dia", "ok"], sem: ["Sem controle", ""] };

  function toast(m) { var t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(S.toastT); S.toastT = setTimeout(function () { t.hidden = true; }, 3500); }
  function marca(tab) { $$("#abas button").forEach(function (b) { if (b.dataset.tab === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }); }
  function ir(tab) { S.tab = tab; S.mid = S.form = null; if (tab !== "registrar") S.reg = null; marca(tab); pinta(); window.scrollTo(0, 0); }
  function precisaLogin() { return Frota.nuvemConfigurada() && !Frota.logado() && Frota.modo() !== "local"; }
  function un(m) { return m.unidade === "km" ? "km" : "h"; }
  function ult(m, p) { return fmt(p.atual, 1) + " " + un(m); }

  function pinta() {
    $("#negocio").textContent = Frota.D().cfg.nome || (Frota.logado() ? "" : "Neste aparelho");
    var n = Frota.alertas().length, b = $("#abas [data-tab=alertas]"); b.textContent = n ? "Alertas (" + n + ")" : "Alertas";
    chip();
    if (precisaLogin()) return telaLogin();
    if (S.form) return formMaq();
    if (S.mid) return telaMaq(Frota.maq(S.mid));
    ({ frota: telaFrota, registrar: telaRegistrar, alertas: telaAlertas, ajustes: telaAjustes })[S.tab]();
  }
  function chip() {
    var b = $("#sync"), e = Frota.estado;
    if (!Frota.logado()) { b.hidden = true; return; }
    var n = Frota.pendentes(), txt = e.sync === "sincronizando" ? "Sincronizando" : e.sync === "offline" ? "Sem internet" + (n ? " · " + n + " a enviar" : "") : e.sync === "erro" ? "Erro ao sincronizar" : n ? n + " a enviar" : "Sincronizado";
    b.hidden = false; b.className = "sync " + (e.sync || (n ? "offline" : "ok")); b.textContent = txt; b.title = e.msg || "";
  }
  Frota.onEstado = function () { chip(); if (!precisaLogin() && !S.form && !$("#app input:focus,#app select:focus,#app textarea:focus")) pinta(); };
  function agendaSync() { clearTimeout(S.syncT); if (Frota.logado()) S.syncT = setTimeout(function () { Frota.sincronizar(); }, 600); }

  /* ---------- login ---------- */
  function telaLogin() {
    var cria = S.auth === "criar";
    app.innerHTML = '<section class="bloco login"><h1>' + (cria ? "Criar conta da fazenda" : "Entrar") + '</h1><p class="sub">' + (cria ? "A primeira conta vira Dono e cria a propriedade. Operadores e gerentes são convidados depois." : "Use o e-mail e a senha que o dono cadastrou para você.") + '</p><p class="erro" id="erro" role="alert"></p>' +
      (cria ? '<label>Seu nome<input id="l-nome" autocomplete="name"></label>' : "") +
      '<label>E-mail<input id="l-email" type="email" autocomplete="username" inputmode="email"></label><label>Senha<input id="l-senha" type="password" autocomplete="' + (cria ? "new-password" : "current-password") + '"></label>' +
      '<button type="button" class="btn primary block" data-entrar>' + (cria ? "Criar conta" : "Entrar") + '</button><button type="button" class="btn leve block" data-troca>' + (cria ? "Já tenho conta" : "Primeira vez? Criar conta") + '</button><button type="button" class="btn leve block" data-local>Usar só neste aparelho</button><p class="dica">No modo "só neste aparelho" os dados não vão para a nuvem e não aparecem em outros celulares.</p></section>';
  }
  function fazLogin() {
    var em = $("#l-email").value.trim(), se = $("#l-senha").value, er = $("#erro"); er.textContent = "";
    if (!/^\S+@\S+\.\S+$/.test(em)) { er.textContent = "Digite um e-mail válido."; return; } if (se.length < 6) { er.textContent = "A senha precisa de pelo menos 6 caracteres."; return; }
    var b = $("[data-entrar]"); b.disabled = true; b.textContent = "Aguarde...";
    var p = S.auth === "criar" ? Frota.criarConta(em, se, ($("#l-nome") || {}).value) : Frota.entrar(em, se);
    p.then(function () { S.tab = "frota"; marca("frota"); pinta(); toast("Pronto, você está dentro."); }).catch(function (e) { er.textContent = e.message === "Invalid login credentials" ? "E-mail ou senha incorretos." : e.message; b.disabled = false; b.textContent = S.auth === "criar" ? "Criar conta" : "Entrar"; });
  }

  /* ---------- frota ---------- */
  function itemMaq(m) {
    var p = Frota.pos(m.id), baixa = m.status !== "ativa", r = baixa ? ["Baixada", ""] : REV[p.rev];
    var sub = esc(m.tipo) + (m.identificacao ? " · " + esc(m.identificacao) : "") + " · " + ult(m, p);
    var extra = !baixa && p.rev === "vencida" ? "vencida há " + fmt(-p.faltam, 0) + " " + un(m) : !baixa && p.rev !== "sem" ? "faltam " + fmt(p.faltam, 0) + " " + un(m) : "";
    return '<div class="row"><button type="button" class="item" data-maq="' + m.id + '"><span class="tx"><b>' + esc(m.nome) + '</b><small>' + sub + '</small></span><span class="tx" style="flex:none;text-align:right"><span class="tag ' + r[1] + '">' + r[0] + '</span>' + (extra ? '<small>' + extra + '</small>' : "") + '</span></button></div>';
  }
  function listaMaq() {
    var q = S.q.trim().toLowerCase(), L = Frota.maquinas().filter(function (m) { return (!S.fSit || (S.fSit === "baixada" ? m.status === "baixada" : m.status === "ativa" && Frota.pos(m.id).rev === S.fSit)) && (!q || m.nome.toLowerCase().indexOf(q) >= 0 || (m.identificacao || "").toLowerCase().indexOf(q) >= 0 || m.tipo.toLowerCase().indexOf(q) >= 0); });
    var pr = { vencida: 0, proxima: 1, ok: 2, sem: 3 }; L.sort(function (a, b) { var pa = a.status === "ativa" ? pr[Frota.pos(a.id).rev] : 9, pb = b.status === "ativa" ? pr[Frota.pos(b.id).rev] : 9; return pa - pb || a.nome.localeCompare(b.nome, "pt-BR"); });
    return L.length ? L.map(itemMaq).join("") : '<div class="vazio"><p>Nenhuma máquina encontrada.</p></div>';
  }
  function telaFrota() {
    var r = Frota.resumo(), g = Frota.pode("editar"), vazio = !Frota.D().maquinas.filter(function (m) { return !m.deleted; }).length;
    app.innerHTML = '<section class="cards"><div class="num"><b>' + r.ativas + '</b><span>máquinas ativas</span></div><div class="num ' + (r.vencidas ? "bad" : "ok") + '"><b>' + r.vencidas + '</b><span>revisões vencidas</span></div>' +
      (g ? '<div class="num"><b>' + rs(r.custoMes) + '</b><span>custo neste mês (combustível + manutenção)</span></div>' : '<div class="num ' + (r.proximas ? "" : "ok") + '"><b>' + r.proximas + '</b><span>revisões próximas</span></div>') + '</section>' +
      '<div class="topo2"><h1>Frota</h1>' + (g ? '<button type="button" class="btn primary" data-novamaq>Nova máquina</button>' : "") + '</div>' +
      (vazio ? '<div class="vazio"><b>' + (g ? "Cadastre a primeira máquina" : "Nenhuma máquina cadastrada") + '</b><p>' + (g ? "Informe o horímetro e de quantas em quantas horas é a revisão. O app avisa quando a revisão estiver chegando." : "Peça ao dono ou gerente para cadastrar as máquinas.") + '</p>' + (g ? '<div class="bt" style="justify-content:center"><button type="button" class="btn primary" data-novamaq>Nova máquina</button>' + (Frota.logado() ? "" : '<button type="button" class="btn" data-demo>Ver com exemplos</button>') + '</div>' : "") + '</div>' :
        '<div class="filtros"><label>Situação<select id="fs"><option value="">Todas</option><option value="vencida"' + (S.fSit === "vencida" ? " selected" : "") + '>Revisão vencida</option><option value="proxima"' + (S.fSit === "proxima" ? " selected" : "") + '>Revisão próxima</option><option value="ok"' + (S.fSit === "ok" ? " selected" : "") + '>Em dia</option><option value="baixada"' + (S.fSit === "baixada" ? " selected" : "") + '>Baixadas</option></select></label></div><div class="busca2"><input id="busca" type="search" placeholder="Buscar máquina, placa ou tipo" value="' + esc(S.q) + '" aria-label="Buscar"></div><div id="lista">' + listaMaq() + '</div>');
  }
  function stat(t, v, s) { return '<div class="num"><b>' + v + '</b><span>' + t + (s ? " · " + s : "") + '</span></div>'; }
  function regTxt(r, m) {
    var u = un(m), t = r.tipo === "horimetro" ? "Leitura " + fmt(r.leitura, 1) + " " + u : r.tipo === "abastecimento" ? "Abastecimento " + fmt(r.litros, 1) + " L" + (r.leitura ? " · " + fmt(r.leitura, 1) + " " + u : "") : (r.subtipo === "preventiva" ? "Preventiva" : "Corretiva") + " · " + esc(r.descricao) + (r.leitura ? " · " + fmt(r.leitura, 1) + " " + u : "");
    return t;
  }
  function telaMaq(m) {
    if (!m || m.deleted) { S.mid = null; return pinta(); }
    var p = Frota.pos(m.id), g = Frota.pode("editar"), u = un(m), baixa = m.status !== "ativa", R = Frota.regs(m.id).slice().reverse();
    var rev = baixa ? ["Baixada", ""] : REV[p.rev];
    app.innerHTML = '<div class="bar"><button type="button" class="btn" data-voltar>← Voltar</button></div><section class="bloco cab"><div class="topo2"><h1>' + esc(m.nome) + '</h1><span class="tag ' + rev[1] + '">' + rev[0] + '</span></div><p>' + esc(m.tipo) + (m.identificacao ? " · " + esc(m.identificacao) : "") + (m.ano ? " · " + esc(m.ano) : "") + '</p>' + (m.obs ? '<p>' + esc(m.obs) + '</p>' : "") + '</section>' +
      '<section class="cards">' + stat(u === "km" ? "odômetro atual" : "horímetro atual", fmt(p.atual, 1) + " " + u, p.ultData ? Frota.curta(p.ultData) : "") +
      stat("uso desde o cadastro", fmt(p.uso, 1) + " " + u) + (p.consumo != null ? stat("consumo médio", fmt(p.consumo, 1) + (u === "km" ? " km/L" : " L/h")) : stat("consumo médio", "—", "precisa de 2 abastecimentos com leitura")) + '</section>' +
      (m.intervalo > 0 ? '<section class="bloco"><h2>Próxima revisão</h2><p>Aos <b>' + fmt(p.prox, 0) + ' ' + u + '</b> (a cada ' + fmt(m.intervalo, 0) + ' ' + u + ')</p><p class="' + (p.rev === "vencida" ? "negv" : "") + '" style="font-weight:800;margin-top:4px">' + (p.faltam <= 0 ? "Vencida há " + fmt(-p.faltam, 0) + " " + u : "Faltam " + fmt(p.faltam, 0) + " " + u) + '</p></section>' : "") +
      (g ? '<section class="bloco"><h2>Custos</h2><div class="lin" style="border:0;padding-top:0"><span>Combustível</span><b>' + rs(p.comb) + '</b></div><div class="lin"><span>Manutenção</span><b>' + rs(p.manut) + '</b></div><div class="lin"><span>Total</span><b>' + rs(p.total) + '</b></div><div class="lin"><span>Custo por ' + (u === "km" ? "km" : "hora") + '</span><b>' + (p.custoUn != null ? rs(p.custoUn) : "—") + '</b></div><p class="dica">Soma só o que foi lançado com valor. Não inclui depreciação, juros, seguro nem o salário do operador.</p></section>' : "") +
      (!baixa ? '<div class="acoes"><button type="button" class="btn primary" data-reg="horimetro">Registrar leitura</button><button type="button" class="btn" data-reg="abastecimento">Registrar abastecimento</button>' + (g ? '<button type="button" class="btn" data-reg="manutencao">Registrar manutenção</button>' : "") + '</div>' : "") +
      '<h2 class="sec" style="margin-top:18px">Histórico</h2>' + (R.length ? R.slice(0, 80).map(function (r) { return '<div class="row"><div class="item" style="cursor:default"><span class="tx"><b>' + regTxt(r, m) + '</b><small>' + Frota.curta(r.data) + (r.responsavel ? " · " + esc(r.responsavel) : "") + (g && r.valor ? " · " + rs(r.valor) : "") + (r.obs ? " · " + esc(r.obs) : "") + '</small></span>' + (g ? '<button type="button" class="mini" data-delreg="' + r.id + '" aria-label="Excluir este registro">Excluir</button>' : "") + '</div></div>'; }).join("") : '<div class="vazio"><p>Nenhum registro ainda.</p></div>') +
      (g ? '<div class="acoes" style="margin-top:14px"><button type="button" class="btn leve" data-editarmaq>Editar máquina</button><button type="button" class="btn leve" data-baixar>' + (baixa ? "Reativar máquina" : "Dar baixa (vendida ou parada)") + '</button><button type="button" class="btn leve perigo" data-delmaq>Excluir máquina</button></div>' : "");
  }
  function formMaq() {
    var f = S.form, m = f.id ? Frota.maq(f.id) : null, g = function (k, d) { return m ? m[k] : d; };
    app.innerHTML = '<div class="bar"><button type="button" class="btn" data-cancelar>← Voltar</button></div><section class="bloco"><h1 style="margin-bottom:12px">' + (m ? "Editar máquina" : "Nova máquina") + '</h1><p class="erro" id="erro" role="alert"></p>' +
      '<label>Nome<input id="m-nome" maxlength="50" value="' + esc(g("nome", "")) + '" placeholder="Trator John Deere 6110"></label>' +
      '<div class="dupla"><label>Tipo<select id="m-tipo">' + Frota.TIPOS_M.map(function (t) { return '<option' + (g("tipo", "Trator") === t ? " selected" : "") + '>' + t + '</option>'; }).join("") + '</select></label><label>Mede em<select id="m-un"><option value="h"' + (g("unidade", "h") === "h" ? " selected" : "") + '>Horas (horímetro)</option><option value="km"' + (g("unidade", "h") === "km" ? " selected" : "") + '>Quilômetros</option></select></label></div>' +
      '<div class="dupla"><label>Placa ou série<input id="m-ident" maxlength="30" value="' + esc(g("identificacao", "")) + '"></label><label>Ano<input id="m-ano" inputmode="numeric" maxlength="4" value="' + esc(g("ano", "")) + '"></label></div>' +
      '<div class="dupla"><label>Leitura hoje<input id="m-ini" inputmode="decimal" value="' + esc(m ? String(m.leitura_inicial).replace(".", ",") : "") + '"></label><label>Revisão a cada<input id="m-iv" inputmode="numeric" value="' + esc(m ? String(m.intervalo) : "250") + '"></label></div>' +
      '<label>Leitura da última revisão<input id="m-base" inputmode="decimal" value="' + esc(m ? String(m.base_revisao).replace(".", ",") : "") + '" placeholder="Em branco = igual à leitura de hoje"></label>' +
      '<label>Observação<textarea id="m-obs" rows="2" maxlength="200">' + esc(g("obs", "")) + '</textarea></label><button type="button" class="btn primary block" data-salvarmaq>Salvar máquina</button></section>';
  }

  /* ---------- registrar ---------- */
  function telaRegistrar() {
    var ativas = Frota.maquinas({ status: "ativa" }), g = Frota.pode("manutencao"), r = S.reg || {};
    if (!ativas.length) { app.innerHTML = '<div class="topo2"><h1>Registrar</h1></div><div class="vazio"><b>Nenhuma máquina ativa</b><p>' + (Frota.pode("editar") ? "Cadastre uma máquina na aba Frota." : "Peça ao dono ou gerente para cadastrar as máquinas.") + '</p></div>'; return; }
    var mid = r.maq && ativas.some(function (x) { return x.id === r.maq; }) ? r.maq : ativas[0].id, m = Frota.maq(mid), tipo = r.tipo || "horimetro", p = Frota.pos(mid), u = un(m), v = function (k, d) { return esc(r[k] == null ? (d || "") : r[k]); };
    if (tipo === "manutencao" && !g) tipo = "horimetro";
    app.innerHTML = '<div class="topo2"><h1>Registrar</h1></div><section class="bloco"><p class="erro" id="erro" role="alert"></p>' +
      '<label>Máquina<select id="r-maq">' + ativas.map(function (x) { return '<option value="' + x.id + '"' + (x.id === mid ? " selected" : "") + '>' + esc(x.nome) + '</option>'; }).join("") + '</select></label>' +
      '<label>O que registrar<select id="r-tipo"><option value="horimetro"' + (tipo === "horimetro" ? " selected" : "") + '>Leitura do ' + (u === "km" ? "odômetro" : "horímetro") + '</option><option value="abastecimento"' + (tipo === "abastecimento" ? " selected" : "") + '>Abastecimento</option>' + (g ? '<option value="manutencao"' + (tipo === "manutencao" ? " selected" : "") + '>Manutenção</option>' : "") + '</select></label>' +
      '<div class="dupla"><label>Data<input id="r-data" type="date" value="' + v("data", Frota.hoje()) + '" max="' + Frota.hoje() + '"></label><label>' + (u === "km" ? "Odômetro" : "Horímetro") + ' (' + u + ')<input id="r-leit" inputmode="decimal" value="' + v("leitura") + '" placeholder="Última: ' + fmt(p.atual, 1) + '"></label></div>' +
      (tipo === "abastecimento" ? '<label>Litros<input id="r-litros" inputmode="decimal" value="' + v("litros") + '"></label>' : "") +
      (tipo === "manutencao" ? '<div class="seg"><button type="button" data-sub="preventiva" aria-pressed="' + ((r.subtipo || "preventiva") === "preventiva") + '">Preventiva</button><button type="button" data-sub="corretiva" aria-pressed="' + (r.subtipo === "corretiva") + '">Corretiva</button></div><label>Serviço feito<input id="r-desc" maxlength="100" value="' + v("descricao") + '" placeholder="Troca de óleo e filtros"></label>' + ((r.subtipo || "preventiva") === "preventiva" ? '<label>Próxima revisão aos (' + u + ')<input id="r-prox" inputmode="decimal" value="' + v("proxima") + '" placeholder="Em branco = leitura + ' + fmt(m.intervalo, 0) + '"></label>' : "") : "") +
      (Frota.pode("valor") && tipo !== "horimetro" ? '<label>Valor (R$)<input id="r-valor" inputmode="decimal" value="' + v("valor") + '"></label>' : "") +
      '<label>Quem fez<input id="r-resp" maxlength="40" value="' + v("responsavel", Frota.perfil().nome || "") + '"></label><label>Observação<input id="r-obs" maxlength="200" value="' + v("obs") + '"></label><button type="button" class="btn primary block" data-salvarreg>Salvar registro</button></section>';
  }
  function lerReg() {
    var g = function (i) { var e = $(i); return e ? e.value : undefined; };
    var sub = $("[data-sub][aria-pressed=true]"), r = S.reg || {};
    return { maquina: g("#r-maq"), tipo: g("#r-tipo"), data: g("#r-data"), leitura: g("#r-leit"), litros: g("#r-litros"), valor: g("#r-valor"), descricao: g("#r-desc"), proxima: g("#r-prox"), responsavel: g("#r-resp"), obs: g("#r-obs"), subtipo: sub ? sub.dataset.sub : (r.subtipo || "preventiva") };
  }
  function guardaReg() { if (S.tab === "registrar" && $("#r-maq")) { var x = lerReg(); S.reg = { maq: x.maquina, tipo: x.tipo, data: x.data, leitura: x.leitura, litros: x.litros, valor: x.valor, descricao: x.descricao, proxima: x.proxima, responsavel: x.responsavel, obs: x.obs, subtipo: x.subtipo }; } }

  /* ---------- alertas ---------- */
  function telaAlertas() {
    var A = Frota.alertas(), grupo = function (t, k, cls) { var L = A.filter(function (a) { return a.tipo === k; }); return L.length ? '<h2 class="sec ' + (cls || "") + '">' + t + '</h2>' + L.map(function (a) { return '<div class="row"><button type="button" class="item" data-maq="' + a.maquina_id + '"><span class="tx"><b>' + esc(a.nome) + '</b><small>' + esc(a.texto) + '</small></span></button></div>'; }).join("") : ""; };
    app.innerHTML = '<div class="topo2"><h1>Alertas</h1></div>' + (A.length ? grupo("Revisão vencida", "vencida", "bad") + grupo("Revisão chegando", "proxima") + grupo("Sem leitura há mais de " + Frota.AV_DIAS + " dias", "semleitura") : '<div class="vazio"><b>Tudo em ordem</b><p>Nenhuma revisão vencida ou perto de vencer, e as leituras estão em dia.</p></div>');
  }

  /* ---------- ajustes ---------- */
  function telaAjustes() {
    var D = Frota.D(), p = Frota.perfil(), nuvem = Frota.logado(), vazio = !D.maquinas.filter(function (m) { return !m.deleted; }).length;
    app.innerHTML = '<div class="topo2"><h1>Ajustes</h1></div>' +
      (nuvem ? '<section class="bloco"><h2>Conta</h2><p><b>' + esc(D.sess.user.email) + '</b></p><p>Perfil: ' + esc(Frota.ROLES[p.role] || p.role) + '</p><p class="sync-i">' + esc(Frota.estado.msg || "") + (Frota.pendentes() ? " " + Frota.pendentes() + " alteração(ões) esperando envio." : "") + '</p><div class="acoes"><button type="button" class="btn primary" data-sync>Sincronizar agora</button><button type="button" class="btn leve" data-sair>Sair</button></div></section>' :
        '<section class="bloco"><h2>Dados neste aparelho</h2><p>' + (Frota.nuvemConfigurada() ? "Você está usando só neste aparelho." : "A nuvem ainda não foi configurada. Veja o README para ligar o Supabase.") + '</p>' + (Frota.nuvemConfigurada() ? '<button type="button" class="btn block" data-entrarnuvem>Entrar na nuvem</button>' : "") + '</section>') +
      (Frota.pode("editar") && !nuvem ? '<section class="bloco"><h2>Propriedade</h2><label>Nome da fazenda<input id="x-nome" maxlength="50" value="' + esc(D.cfg.nome) + '"></label><button type="button" class="btn block" data-salvarnome>Salvar nome</button></section>' : "") +
      '<section class="bloco"><h2>Planilhas</h2><div class="acoes"><button type="button" class="btn" data-csv="maquinas">Baixar resumo das máquinas (CSV)</button><button type="button" class="btn" data-csv="registros">Baixar todos os registros (CSV)</button></div></section>' +
      (!nuvem ? '<section class="bloco"><h2>Cópia de segurança</h2><div class="acoes"><button type="button" class="btn" data-exportar>Baixar cópia dos dados</button><label class="btn" style="margin:0;cursor:pointer">Restaurar cópia<input id="x-imp" type="file" accept="application/json,.json" hidden></label>' + (vazio ? '<button type="button" class="btn leve" data-demo>Carregar exemplos</button>' : '<button type="button" class="btn leve perigo" data-limpar>Apagar tudo deste aparelho</button>') + '</div></section>' : "") +
      '<p class="dica">O app calcula a revisão, o consumo e o custo a partir do que é registrado. Se uma leitura ou um abastecimento não for lançado, os números ficam diferentes da realidade. Os intervalos de revisão são os que você informa: confira sempre o manual da máquina.</p>';
  }

  /* ---------- ações ---------- */
  function baixarArq(nome, txt, tipo) { var b = new Blob([txt], { type: tipo }), u = URL.createObjectURL(b), a = document.createElement("a"); a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); }
  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-tab],[data-maq],[data-novamaq],[data-editarmaq],[data-baixar],[data-delmaq],[data-delreg],[data-reg],[data-voltar],[data-cancelar],[data-salvarmaq],[data-salvarreg],[data-sub],[data-demo],[data-limpar],[data-exportar],[data-csv],[data-sync],[data-sair],[data-entrar],[data-troca],[data-local],[data-entrarnuvem],[data-salvarnome]"); if (!el) return;
    var d = el.dataset, r, has = function (k) { return el.hasAttribute(k); };
    if (d.tab) return ir(d.tab);
    if (d.maq) { S.mid = d.maq; pinta(); return window.scrollTo(0, 0); }
    if (has("data-novamaq")) { S.form = {}; pinta(); return window.scrollTo(0, 0); }
    if (has("data-editarmaq")) { S.form = { id: S.mid }; pinta(); return window.scrollTo(0, 0); }
    if (has("data-voltar")) { S.mid = null; return pinta(); }
    if (has("data-cancelar")) { S.form = null; return pinta(); }
    if (d.reg) { S.reg = { maq: S.mid, tipo: d.reg }; S.tab = "registrar"; S.mid = null; marca("registrar"); pinta(); return window.scrollTo(0, 0); }
    if (d.sub) { guardaReg(); S.reg.subtipo = d.sub; return pinta(); }
    if (has("data-salvarmaq")) {
      var gv = function (i) { return $(i).value; }, dd = { nome: gv("#m-nome"), tipo: gv("#m-tipo"), unidade: gv("#m-un"), identificacao: gv("#m-ident"), ano: gv("#m-ano"), leitura_inicial: gv("#m-ini"), intervalo: gv("#m-iv"), base_revisao: gv("#m-base"), obs: gv("#m-obs") };
      r = S.form.id ? Frota.maqUpd(S.form.id, dd) : Frota.maqAdd(dd); if (r.erro) { $("#erro").textContent = r.erro; return; }
      S.form = null; S.mid = r.maquina.id; pinta(); toast("Máquina salva."); return agendaSync();
    }
    if (has("data-salvarreg")) {
      var x = lerReg(); r = Frota.regAdd(x); if (r.erro) { $("#erro").textContent = r.erro; return; }
      var mid = x.maquina; S.reg = null; S.tab = "frota"; marca("frota"); S.mid = mid; pinta(); toast("Registro salvo."); window.scrollTo(0, 0); return agendaSync();
    }
    if (has("data-baixar")) { var m = Frota.maq(S.mid); if (confirm(m.status === "ativa" ? "Dar baixa nesta máquina? Ela sai dos alertas e não aceita novos registros." : "Reativar esta máquina?")) { Frota.maqStatus(S.mid, m.status === "ativa" ? "baixada" : "ativa"); pinta(); agendaSync(); } return; }
    if (has("data-delmaq")) { if (confirm("Excluir esta máquina e todo o histórico dela?")) { Frota.maqDel(S.mid); S.mid = null; pinta(); toast("Máquina excluída."); agendaSync(); } return; }
    if (d.delreg) { if (confirm("Excluir este registro?")) { Frota.regDel(d.delreg); pinta(); toast("Registro excluído."); agendaSync(); } return; }
    if (has("data-demo")) { Frota.demo(); pinta(); return toast("Exemplos carregados."); }
    if (has("data-limpar")) { if (confirm("Apagar todos os dados deste aparelho? Isso não pode ser desfeito.")) { Frota.limparTudo(); pinta(); toast("Dados apagados."); } return; }
    if (has("data-exportar")) return baixarArq("frota-copia.json", Frota.exportar(), "application/json");
    if (d.csv) return baixarArq(d.csv === "maquinas" ? "maquinas.csv" : "registros.csv", d.csv === "maquinas" ? Frota.csvMaquinas() : Frota.csvRegistros(), "text/csv;charset=utf-8");
    if (has("data-sync")) { toast("Sincronizando..."); return Frota.sincronizar().then(function (ok) { pinta(); toast(ok ? "Sincronizado." : (Frota.estado.msg || "Não sincronizou.")); }); }
    if (has("data-sair")) { if (confirm("Sair da conta? Alterações ainda não enviadas serão perdidas neste aparelho.")) { Frota.sair(); S.mid = null; pinta(); } return; }
    if (has("data-troca")) { S.auth = S.auth === "criar" ? "entrar" : "criar"; return pinta(); }
    if (has("data-entrar")) return fazLogin();
    if (has("data-local")) { Frota.setModo("local"); S.tab = "frota"; return pinta(); }
    if (has("data-entrarnuvem")) { Frota.setModo(""); return pinta(); }
    if (has("data-salvarnome")) { Frota.D().cfg.nome = $("#x-nome").value.trim().slice(0, 50); Frota.salvar(); pinta(); return toast("Nome salvo."); }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.id === "fs") { S.fSit = t.value; return pinta(); }
    if (t.id === "r-maq" || t.id === "r-tipo") { guardaReg(); if (t.id === "r-maq") { S.reg.leitura = ""; } return pinta(); }
    if (t.id === "x-imp" && t.files && t.files[0]) { var fr = new FileReader(); fr.onload = function () { try { Frota.importar(fr.result); pinta(); toast("Cópia restaurada."); } catch (er) { toast("Arquivo inválido."); } }; fr.readAsText(t.files[0]); }
  });
  document.addEventListener("input", function (e) { if (e.target.id === "busca") { S.q = e.target.value; $("#lista").innerHTML = listaMaq(); } });
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.target.id === "l-senha" || e.target.id === "l-email")) { e.preventDefault(); fazLogin(); } });
  window.addEventListener("online", function () { Frota.sincronizar(); });
  setInterval(function () { if (!S.form && S.tab !== "registrar") Frota.sincronizar(); }, 60000);
  ir("frota"); if (Frota.logado()) Frota.sincronizar();
})();
