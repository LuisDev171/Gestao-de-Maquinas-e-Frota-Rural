-- Gestão de Máquinas e Frota Rural | esquema do banco (Supabase / Postgres)
-- Como usar: Supabase > SQL Editor > cole tudo > Run.
-- Cada propriedade é isolada: ninguém enxerga dados de outra propriedade (RLS).

create table if not exists public.propriedades (
  id uuid primary key default gen_random_uuid(),
  nome text not null default 'Minha propriedade',
  criado_em timestamptz not null default now()
);

create table if not exists public.perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  propriedade_id uuid not null references public.propriedades(id) on delete cascade,
  nome text not null default '',
  role text not null default 'dono' check (role in ('dono','gerente','campo')),
  criado_em timestamptz not null default now()
);

create table if not exists public.maquinas (
  id uuid primary key,
  propriedade_id uuid not null references public.propriedades(id) on delete cascade,
  nome text not null,
  tipo text not null default 'Outro',
  identificacao text not null default '',
  ano text not null default '',
  unidade text not null default 'h' check (unidade in ('h','km')),
  leitura_inicial numeric(12,2) not null default 0 check (leitura_inicial >= 0),
  base_revisao numeric(12,2) not null default 0 check (base_revisao >= 0),
  intervalo numeric(12,2) not null default 0 check (intervalo >= 0),
  status text not null default 'ativa' check (status in ('ativa','baixada')),
  obs text not null default '',
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Leitura atual, consumo, custo por hora e próxima revisão NÃO são gravados: o app calcula a partir destes registros.
create table if not exists public.registros (
  id uuid primary key,
  propriedade_id uuid not null references public.propriedades(id) on delete cascade,
  maquina_id uuid not null,
  tipo text not null check (tipo in ('horimetro','abastecimento','manutencao')),
  data date not null,
  leitura numeric(12,2) not null default 0 check (leitura >= 0),
  litros numeric(10,2) not null default 0 check (litros >= 0),
  valor numeric(14,2) not null default 0 check (valor >= 0),
  subtipo text not null default '' check (subtipo in ('','preventiva','corretiva')),
  descricao text not null default '',
  proxima numeric(12,2) not null default 0 check (proxima >= 0),
  responsavel text not null default '',
  obs text not null default '',
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

create index if not exists maquinas_sync on public.maquinas (propriedade_id, updated_at);
create index if not exists registros_sync on public.registros (propriedade_id, updated_at);
create index if not exists registros_maq on public.registros (maquina_id, data);

-- Funções auxiliares (security definer evita recursão nas políticas)
create or replace function public.minha_propriedade() returns uuid
language sql stable security definer set search_path = public as
$$ select propriedade_id from public.perfis where id = auth.uid() $$;

create or replace function public.meu_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.perfis where id = auth.uid() $$;

-- updated_at sempre vem do servidor (resolve relógio errado no celular)
create or replace function public.carimbo() returns trigger language plpgsql as
$$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists maquinas_carimbo on public.maquinas;
create trigger maquinas_carimbo before insert or update on public.maquinas for each row execute function public.carimbo();
drop trigger if exists registros_carimbo on public.registros;
create trigger registros_carimbo before insert or update on public.registros for each row execute function public.carimbo();

-- Novo usuário: cria a propriedade dele (dono) ou entra numa existente se foi convidado.
-- Convite: ao criar o usuário no painel, preencha "User Metadata" com
--   {"propriedade_id":"<uuid>","role":"campo","nome":"João"}
create or replace function public.novo_usuario() returns trigger
language plpgsql security definer set search_path = public as
$$
declare pid uuid; r text; n text;
begin
  n := coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1));
  if (new.raw_user_meta_data->>'propriedade_id') is not null then
    pid := (new.raw_user_meta_data->>'propriedade_id')::uuid;
    r := coalesce(new.raw_user_meta_data->>'role','campo');
    if r not in ('gerente','campo') then r := 'campo'; end if;   -- convite nunca cria dono
    if not exists (select 1 from public.propriedades where id = pid) then
      raise exception 'propriedade do convite não existe';
    end if;
  else
    insert into public.propriedades (nome) values ('Propriedade de ' || n) returning id into pid;
    r := 'dono';
  end if;
  insert into public.perfis (id, propriedade_id, nome, role) values (new.id, pid, n, r);
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users for each row execute function public.novo_usuario();

-- RLS
alter table public.propriedades enable row level security;
alter table public.perfis enable row level security;
alter table public.maquinas enable row level security;
alter table public.registros enable row level security;

drop policy if exists prop_ler on public.propriedades;
create policy prop_ler on public.propriedades for select using (id = public.minha_propriedade());
drop policy if exists prop_editar on public.propriedades;
create policy prop_editar on public.propriedades for update using (id = public.minha_propriedade() and public.meu_role() = 'dono');

drop policy if exists perfis_ler on public.perfis;
create policy perfis_ler on public.perfis for select using (propriedade_id = public.minha_propriedade());

drop policy if exists mq_ler on public.maquinas;
create policy mq_ler on public.maquinas for select using (propriedade_id = public.minha_propriedade());
-- Só dono e gerente cadastram e editam máquinas.
drop policy if exists mq_inserir on public.maquinas;
create policy mq_inserir on public.maquinas for insert with check (propriedade_id = public.minha_propriedade() and public.meu_role() in ('dono','gerente'));
drop policy if exists mq_editar on public.maquinas;
create policy mq_editar on public.maquinas for update using (propriedade_id = public.minha_propriedade() and public.meu_role() in ('dono','gerente'))
  with check (propriedade_id = public.minha_propriedade());

drop policy if exists rg_ler on public.registros;
create policy rg_ler on public.registros for select using (propriedade_id = public.minha_propriedade());
-- O operador (campo) registra leitura e abastecimento, mas não manutenção nem valores.
drop policy if exists rg_inserir on public.registros;
create policy rg_inserir on public.registros for insert with check (
  propriedade_id = public.minha_propriedade()
  and (public.meu_role() in ('dono','gerente') or (public.meu_role() = 'campo' and tipo in ('horimetro','abastecimento') and valor = 0)));
drop policy if exists rg_editar on public.registros;
create policy rg_editar on public.registros for update using (propriedade_id = public.minha_propriedade() and public.meu_role() in ('dono','gerente'))
  with check (propriedade_id = public.minha_propriedade());

-- Nunca apagamos de verdade: a exclusão é "deleted = true", para sincronizar com os aparelhos.
-- Sem política de DELETE = ninguém consegue apagar linhas pela API.
