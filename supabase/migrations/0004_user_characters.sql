-- Phase 7 Extension: User-Owned Custom Characters
-- Allows authenticated users to create and manage their own private characters
-- while keeping built-in global characters (owner_user_id IS NULL) admin-managed.
-- Strict user isolation: User A can NEVER see, use, edit, or delete User B's characters.

alter table public.characters
  add column if not exists owner_user_id uuid references auth.users(id) on delete cascade;

create index if not exists idx_characters_owner_user_id
  on public.characters (owner_user_id);

-- Replace characters RLS policies with strict global + owner isolation
drop policy if exists characters_select_approved on public.characters;
create policy characters_select_approved on public.characters
  for select using (
    (owner_user_id is null and approved = true)
    or owner_user_id = auth.uid()
    or public.is_admin()
  );

drop policy if exists characters_admin_write on public.characters;
create policy characters_admin_write on public.characters
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists characters_owner_insert on public.characters;
create policy characters_owner_insert on public.characters
  for insert with check (owner_user_id = auth.uid() and approved = false);

drop policy if exists characters_owner_update on public.characters;
create policy characters_owner_update on public.characters
  for update using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid());

drop policy if exists characters_owner_delete on public.characters;
create policy characters_owner_delete on public.characters
  for delete using (owner_user_id = auth.uid());

-- Replace character_assets RLS policies to match owner isolation
drop policy if exists character_assets_select on public.character_assets;
create policy character_assets_select on public.character_assets
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.characters c
      where c.id = character_id
        and ((c.owner_user_id is null and c.approved = true) or c.owner_user_id = auth.uid())
    )
  );

drop policy if exists character_assets_admin_write on public.character_assets;
create policy character_assets_admin_write on public.character_assets
  for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists character_assets_owner_write on public.character_assets;
create policy character_assets_owner_write on public.character_assets
  for all
  using (
    exists (
      select 1 from public.characters c
      where c.id = character_id and c.owner_user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.characters c
      where c.id = character_id and c.owner_user_id = auth.uid()
    )
  );

-- Explicit authenticated grants (strictly filtered by RLS policies above)
grant insert, update, delete on public.characters to authenticated;
grant insert, update, delete on public.character_assets to authenticated;
