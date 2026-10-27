create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  text text not null default '',
  sent_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id)
);

create table public.answers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid not null,
  text text not null default '',
  sent_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  constraint answers_question_owner_fkey
    foreign key (question_id, owner_id)
    references public.questions (id, owner_id)
    on delete cascade
);

create index answers_question_sent_at_idx
  on public.answers (question_id, sent_at, id);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid,
  answer_id uuid,
  original_filename text not null,
  mime_type text,
  byte_size bigint check (byte_size is null or byte_size >= 0),
  storage_path text generated always as (owner_id::text || '/' || id::text) stored,
  availability text not null default 'pending'
    check (availability in ('pending', 'available', 'unavailable', 'failed')),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  constraint attachments_one_parent check (
    (question_id is not null and answer_id is null)
    or (question_id is null and answer_id is not null)
  ),
  constraint attachments_question_owner_fkey
    foreign key (question_id, owner_id)
    references public.questions (id, owner_id)
    on delete cascade,
  constraint attachments_answer_owner_fkey
    foreign key (answer_id, owner_id)
    references public.answers (id, owner_id)
    on delete cascade
);

create index attachments_question_id_idx on public.attachments (question_id);
create index attachments_answer_id_idx on public.attachments (answer_id);
create unique index attachments_storage_path_idx on public.attachments (storage_path);

create table public.links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  question_id uuid,
  answer_id uuid,
  url text not null check (url ~* '^https?://'),
  display_label text,
  created_at timestamptz not null default now(),
  constraint links_one_parent check (
    (question_id is not null and answer_id is null)
    or (question_id is null and answer_id is not null)
  ),
  constraint links_question_owner_fkey
    foreign key (question_id, owner_id)
    references public.questions (id, owner_id)
    on delete cascade,
  constraint links_answer_owner_fkey
    foreign key (answer_id, owner_id)
    references public.answers (id, owner_id)
    on delete cascade
);

create index links_question_id_idx on public.links (question_id);
create index links_answer_id_idx on public.links (answer_id);

create table public.import_references (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  source_namespace text not null,
  source_message_id text not null,
  question_id uuid,
  answer_id uuid,
  source_fingerprint text,
  created_at timestamptz not null default now(),
  constraint import_references_one_parent check (
    (question_id is not null and answer_id is null)
    or (question_id is null and answer_id is not null)
  ),
  constraint import_references_owner_source_message_key
    unique (owner_id, source_namespace, source_message_id),
  constraint import_references_question_owner_fkey
    foreign key (question_id, owner_id)
    references public.questions (id, owner_id)
    on delete cascade,
  constraint import_references_answer_owner_fkey
    foreign key (answer_id, owner_id)
    references public.answers (id, owner_id)
    on delete cascade
);

create index import_references_question_id_idx
  on public.import_references (question_id);
create index import_references_answer_id_idx
  on public.import_references (answer_id);

create table public.import_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  package_fingerprint text not null,
  package_version text not null,
  status text not null check (status in ('review', 'completed', 'failed')),
  counts jsonb not null default '{}'::jsonb,
  review_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, package_fingerprint)
);

create index questions_owner_sent_at_idx
  on public.questions (owner_id, sent_at desc, id);
create index answers_owner_id_idx on public.answers (owner_id);

create trigger questions_set_updated_at
  before update on public.questions
  for each row execute function public.set_updated_at();
create trigger answers_set_updated_at
  before update on public.answers
  for each row execute function public.set_updated_at();
create trigger import_runs_set_updated_at
  before update on public.import_runs
  for each row execute function public.set_updated_at();

alter table public.questions enable row level security;
alter table public.answers enable row level security;
alter table public.attachments enable row level security;
alter table public.links enable row level security;
alter table public.import_references enable row level security;
alter table public.import_runs enable row level security;

create policy "Owners can manage their questions"
  on public.questions for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "Owners can manage their answers"
  on public.answers for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "Owners can manage their attachments"
  on public.attachments for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "Owners can manage their links"
  on public.links for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "Owners can manage their import references"
  on public.import_references for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "Owners can manage their import runs"
  on public.import_runs for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.questions,
  public.answers,
  public.attachments,
  public.links,
  public.import_references,
  public.import_runs
  to authenticated;
revoke all on
  public.questions,
  public.answers,
  public.attachments,
  public.links,
  public.import_references,
  public.import_runs
  from anon, public;

insert into storage.buckets (id, name, public)
values ('attachments', 'attachments', false)
on conflict (id) do update set public = false;

create policy "Owners can read their attachment objects"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Owners can upload their attachment objects"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Owners can update their attachment objects"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Owners can delete their attachment objects"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
