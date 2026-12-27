# Gestão de Máquinas e Frota Rural

Horímetro, abastecimento e manutenção de tratores, colheitadeiras, caminhões e implementos. O app avisa quando a revisão está chegando e calcula o consumo e o custo por hora de cada máquina. Funciona sem internet e sincroniza entre aparelhos.

![Frota](prints/1-frota.jpg)

## O que faz
- **Cadastro de máquinas** com tipo, placa ou série, ano, leitura atual e de quanto em quanto a revisão deve ser feita. Mede em **horas** (horímetro) ou em **quilômetros**.
- **Leitura do horímetro** e **abastecimento** em poucos toques, direto do botão da máquina. O app **não aceita leitura menor que a anterior** e confere também as leituras registradas em datas posteriores.
- **Manutenção** preventiva ou corretiva, com serviço feito, valor e a leitura da próxima revisão (se ficar em branco, vale leitura + intervalo).
- **Aviso de revisão:** "Em dia", "Revisão próxima" (faltam 25 h ou 500 km) e "Revisão vencida há X h". As máquinas com revisão vencida aparecem primeiro na lista.
- **Consumo médio** (L/h, ou km/L para veículos) pelo método tanque a tanque: litros abastecidos entre a primeira e a última leitura registrada em abastecimentos.
- **Custo por hora (ou por km):** combustível + manutenção lançados ÷ uso desde o cadastro. Custo total do mês na tela inicial.
- **Alertas:** revisão vencida, revisão chegando e máquina sem leitura há mais de 30 dias.
- **Perfis:** `dono` e `gerente` fazem tudo e veem valores. `campo` (operador) registra **leitura e abastecimento**, sem valores. Não cadastra máquina, não registra manutenção, não edita e não exclui.
- **Dar baixa** em máquina vendida ou parada, sem perder o histórico.
- **Planilhas CSV** das máquinas e de todos os registros.
- **Offline primeiro**, com sincronização por Supabase (opcional).

## Como a situação da máquina é calculada
A leitura atual, o consumo, o custo e a próxima revisão **não ficam gravados no cadastro**: são calculados a partir do histórico de registros. Por isso corrigir ou excluir um registro errado refaz tudo, e dois aparelhos nunca brigam por um campo "situação".

## Usar só neste aparelho
Abra `index.html` por um servidor estático (por exemplo `python3 -m http.server`) ou publique no GitHub Pages. Sem configurar a nuvem, o app roda no modo local e guarda os dados no navegador. Em **Ajustes > Carregar exemplos** você vê o app preenchido.

## Ligar a nuvem (Supabase)
1. Crie um projeto gratuito em supabase.com.
2. Em **SQL Editor**, cole `supabase/schema.sql` e execute.
3. Em **Authentication > Providers > Email**, desligue o cadastro aberto se quiser que só o dono convide pessoas.
4. Em **Project Settings > API**, copie a *Project URL* e a chave *anon* para `js/config.js`:
   ```js
   window.AGRO_CONFIG = { url: "https://SEU-PROJETO.supabase.co", anon: "SUA_CHAVE_ANON" };
   ```
5. No app, **Primeira vez? Criar conta**. A primeira conta vira **dono**.
6. Para convidar um operador, crie o usuário em **Authentication > Users** com este *user metadata*:
   ```json
   { "propriedade_id": "ID-DA-PROPRIEDADE", "role": "campo", "nome": "Seu Jair" }
   ```
   O convidado nunca vira dono. O ID da propriedade está na tabela `propriedades`.

A chave `anon` pode ficar no código. A proteção está nas regras de linha (RLS) do `schema.sql`: cada propriedade só vê os próprios dados, e o perfil campo não consegue cadastrar máquina, registrar manutenção nem gravar valores.

## Sincronização
Cada registro tem um `id` único. Alterações vão para uma fila e são enviadas em lotes, depois o app baixa o que mudou. Se duas pessoas editarem o mesmo registro, vale a última edição que chegar ao servidor. Exclusões são lógicas (`deleted = true`).

## Testes
`tests/test_frota.py` roda 46 verificações no Chromium (Playwright): validação de leituras (menor, retroativa, futura), consumo, custo por hora, revisão próxima e vencida, máquina em km, baixa, exclusão, alertas, CSV, XSS, login, perfis, offline, sessão expirada e bloqueio de manutenção para o perfil campo no servidor. A parte de nuvem usa `tests/mock_supabase.py`, que imita o Supabase com as mesmas regras.

```
pip install playwright && playwright install chromium
python3 tests/test_frota.py
```

O `schema.sql` e as regras por perfil também foram testados em um Postgres 16 local.

## Limites (leia antes de usar)
- **Não foi testado em um Supabase de verdade.** Os testes usaram servidor simulado e Postgres local. Na primeira configuração, confira login, uma leitura e a sincronização com dois aparelhos.
- **Os números dependem do que é lançado.** Se um abastecimento ou uma manutenção não for registrado, o consumo e o custo por hora ficam errados.
- **O intervalo de revisão é o que você informa.** O app não conhece o manual da máquina nem a garantia: confira sempre o manual do fabricante.
- **O custo por hora não inclui** depreciação, juros, seguro, pneus, salário do operador nem peças compradas e não lançadas.
- O perfil campo não vê valores na tela, mas o servidor ainda entregaria os valores de custo a quem pedisse direto na API. Esconder de verdade exige separar os valores em outra tabela.
- Última edição vence em conflito de edição; não há fusão campo a campo.
- A leitura é digitada à mão: o app não lê telemetria nem o computador de bordo.

## Estrutura
```
index.html  css/  js/ (config.js, data.js, app.js)  sw.js  manifest.webmanifest  icons/
supabase/schema.sql   tests/   prints/
```
