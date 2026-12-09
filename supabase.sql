-- ============================================================
--  قاعدة بيانات منيو الكافيه والأوردرات (Supabase)
--  شغّل الملف ده مرة واحدة من SQL Editor.
--  كل الوصول للجداول عبر الدوال اللي تحت — مفيش وصول مباشر.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- الجداول ----------
create table if not exists public.cafes (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  tagline text,
  phone text,
  pin text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.cafe_categories (
  id bigserial primary key,
  cafe_id uuid not null references public.cafes(id) on delete cascade,
  name text not null,
  sort int not null default 0
);

create table if not exists public.cafe_items (
  id bigserial primary key,
  cafe_id uuid not null references public.cafes(id) on delete cascade,
  category_id bigint not null references public.cafe_categories(id) on delete cascade,
  name text not null,
  price numeric(10,2) not null,
  price2 numeric(10,2),
  hidden boolean not null default false,
  sort int not null default 0
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id) on delete cascade,
  created_at timestamptz not null default now(),
  customer_name text not null,
  mode text not null check (mode in ('inside','outside')),
  table_label text,
  address text,
  note text,
  items jsonb not null,
  total numeric(10,2) not null,
  status text not null default 'new'
);

create index if not exists orders_cafe_time_idx on public.orders (cafe_id, created_at desc);
create index if not exists items_cat_idx on public.cafe_items (category_id);

alter table public.cafes enable row level security;
alter table public.cafe_categories enable row level security;
alter table public.cafe_items enable row level security;
alter table public.orders enable row level security;

-- مفيش أي policy: محدش يقدر يقرا أو يكتب في الجداول مباشرة.
-- كل حاجة بتحصل من خلال الدوال (security definer) اللي تحت.

-- ---------- المنيو للعميل ----------
create or replace function public.menu_public(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.cafes;
  res jsonb;
begin
  select * into c from public.cafes where slug = p_slug;
  if c.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select jsonb_build_object(
    'ok', true,
    'cafe', jsonb_build_object('name', c.name, 'tagline', c.tagline, 'phone', c.phone),
    'categories', coalesce(jsonb_agg(
        jsonb_build_object('id', cat.id, 'name', cat.name, 'items', sub.items)
        order by cat.sort, cat.id), '[]'::jsonb)
  )
  into res
  from public.cafe_categories cat
  left join lateral (
    select coalesce(jsonb_agg(
             jsonb_build_object('id', i.id, 'name', i.name, 'price', i.price, 'price2', i.price2)
             order by i.sort, i.id), '[]'::jsonb) as items
    from public.cafe_items i
    where i.category_id = cat.id and i.hidden = false
  ) sub on true
  where cat.cafe_id = c.id;

  return res;
end;
$$;

-- ---------- إرسال أوردر من العميل ----------
create or replace function public.place_order(
  p_slug text,
  p_customer text,
  p_mode text,
  p_table text,
  p_address text,
  p_note text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.cafes;
  o public.orders;
  it jsonb;
  rec record;
  v_qty int;
  v_total numeric := 0;
  v_items jsonb := '[]'::jsonb;
begin
  select * into c from public.cafes where slug = p_slug;
  if c.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if coalesce(btrim(p_customer), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'name_required');
  end if;
  if p_mode not in ('inside', 'outside') then
    return jsonb_build_object('ok', false, 'error', 'mode_required');
  end if;
  if p_mode = 'inside' and coalesce(btrim(p_table), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'table_required');
  end if;
  if p_mode = 'outside' and coalesce(btrim(p_address), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'address_required');
  end if;

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    v_qty := greatest(1, least(99, coalesce((it->>'qty')::int, 1)));
    select i.id, i.name, i.price into rec
      from public.cafe_items i
     where i.id = (it->>'id')::bigint and i.cafe_id = c.id and i.hidden = false;
    if rec.id is null then
      continue;
    end if;
    v_total := v_total + rec.price * v_qty;
    v_items := v_items || jsonb_build_object('id', rec.id, 'name', rec.name, 'price', rec.price, 'qty', v_qty);
  end loop;

  if jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_cart');
  end if;

  insert into public.orders (cafe_id, customer_name, mode, table_label, address, note, items, total)
  values (
    c.id,
    btrim(p_customer),
    p_mode,
    nullif(btrim(coalesce(p_table, '')), ''),
    nullif(btrim(coalesce(p_address, '')), ''),
    nullif(btrim(coalesce(p_note, '')), ''),
    v_items,
    v_total
  )
  returning * into o;

  return jsonb_build_object('ok', true, 'id', o.id, 'total', o.total, 'items', v_items, 'created_at', o.created_at);
end;
$$;

-- ---------- لوحة المدير (كل حاجة في دالة واحدة) ----------
create or replace function public.manager_api(
  p_slug text,
  p_pin text,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.cafes;
  v_id uuid;
  v_out jsonb;
begin
  select * into c from public.cafes where slug = p_slug;
  if c.id is null or p_pin is null or p_pin <> c.pin then
    return jsonb_build_object('ok', false, 'error', 'auth');
  end if;

  if p_action = 'bootstrap' then
    return jsonb_build_object(
      'ok', true,
      'cafe', jsonb_build_object('name', c.name, 'tagline', c.tagline, 'phone', c.phone),
      'categories', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'id', cat.id, 'name', cat.name,
                 'items', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'id', i.id, 'name', i.name, 'price', i.price,
                            'price2', i.price2, 'hidden', i.hidden)
                            order by i.sort, i.id), '[]'::jsonb)
                   from public.cafe_items i where i.category_id = cat.id)
               ) order by cat.sort, cat.id), '[]'::jsonb)
        from public.cafe_categories cat where cat.cafe_id = c.id),
      'orders', (
        select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at desc), '[]'::jsonb)
        from (select * from public.orders where cafe_id = c.id order by created_at desc limit 100) o)
    );
  end if;

  if p_action = 'orders' then
    return jsonb_build_object('ok', true, 'orders', (
      select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at desc), '[]'::jsonb)
      from (select * from public.orders where cafe_id = c.id order by created_at desc limit 100) o));
  end if;

  if p_action = 'order_status' then
    update public.orders
       set status = coalesce(p_payload->>'status', 'done')
     where id = (p_payload->>'id')::uuid and cafe_id = c.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'order_delete' then
    delete from public.orders
     where id = (p_payload->>'id')::uuid and cafe_id = c.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'item_save' then
    update public.cafe_items
       set name = coalesce(nullif(btrim(p_payload->>'name'), ''), name),
           price = coalesce((p_payload->>'price')::numeric, price),
           price2 = case when p_payload ? 'price2'
                         then nullif(p_payload->>'price2', '')::numeric
                         else price2 end,
           hidden = coalesce((p_payload->>'hidden')::boolean, hidden)
     where id = (p_payload->>'id')::bigint and cafe_id = c.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'item_add' then
    insert into public.cafe_items (cafe_id, category_id, name, price, price2, sort)
    values (
      c.id,
      (p_payload->>'category_id')::bigint,
      btrim(p_payload->>'name'),
      (p_payload->>'price')::numeric,
      nullif(p_payload->>'price2', '')::numeric,
      coalesce((select max(i.sort) + 1 from public.cafe_items i
                 where i.category_id = (p_payload->>'category_id')::bigint), 1)
    );
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'item_delete' then
    delete from public.cafe_items
     where id = (p_payload->>'id')::bigint and cafe_id = c.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'category_add' then
    insert into public.cafe_categories (cafe_id, name, sort)
    values (c.id, btrim(p_payload->>'name'),
            coalesce((select max(cat.sort) + 1 from public.cafe_categories cat where cat.cafe_id = c.id), 1));
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'cafe_save' then
    update public.cafes
       set name = coalesce(nullif(btrim(p_payload->>'name'), ''), name),
           tagline = p_payload->>'tagline',
           phone = p_payload->>'phone'
     where id = c.id;
    return jsonb_build_object('ok', true);
  end if;

  if p_action = 'pin_save' then
    if length(coalesce(p_payload->>'pin', '')) < 4 then
      return jsonb_build_object('ok', false, 'error', 'pin_short');
    end if;
    update public.cafes set pin = p_payload->>'pin' where id = c.id;
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');
end;
$$;

-- ---------- الصلاحيات ----------
grant execute on function public.menu_public(text) to anon, authenticated;
grant execute on function public.place_order(text, text, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function public.manager_api(text, text, text, jsonb) to anon, authenticated;

-- ============================================================
--  بيانات المنيو الأولى (كافيه فرايدي) — تتشغل مرة واحدة
-- ============================================================

insert into public.cafes (slug, name, tagline, pin)
values ('friday-cafe', 'كافيه فرايدي', 'قهوة، عصائر وحلويات', '5192')
on conflict (slug) do nothing;

do $$
declare v_cafe uuid;
begin
  select id into v_cafe from public.cafes where slug = 'friday-cafe';
  if v_cafe is null then raise exception 'cafe not found'; end if;
  if exists (select 1 from public.cafe_categories where cafe_id = v_cafe) then
    raise notice 'المنيو موجود بالفعل — مفيش إدخال تاني';
    return;
  end if;

  insert into public.cafe_categories (cafe_id, name, sort) values
    (v_cafe, 'ميلك شيك', 1),
    (v_cafe, 'مشروبات ساقعة', 2),
    (v_cafe, 'ايس كوفي', 3),
    (v_cafe, 'فرابيه', 4),
    (v_cafe, 'مشروبات سخنة', 5),
    (v_cafe, 'عصائر ميكس', 6),
    (v_cafe, 'عصائر فريش', 7),
    (v_cafe, 'موهيتو', 8),
    (v_cafe, 'حلويات', 9);

  insert into public.cafe_items (cafe_id, category_id, name, price, price2, sort)
  select v_cafe, cc.id, v.name, v.price::numeric, v.price2::numeric, v.sort
  from (values
    ('ميلك شيك', 'ميلك شوكليت', 85, null, 1),
    ('ميلك شيك', 'ميلك نوتيلا', 90, null, 2),
    ('ميلك شيك', 'ميلك مانجو', 85, null, 3),
    ('ميلك شيك', 'ميلك فراولة', 85, null, 4),
    ('ميلك شيك', 'ميلك نوت', 85, null, 5),
    ('ميلك شيك', 'ميلك فانيليا', 85, null, 6),
    ('ميلك شيك', 'ميلك فراولة نوت', 90, null, 7),
    ('ميلك شيك', 'ميلك أوريو شوكليت', 90, null, 8),
    ('ميلك شيك', 'ميلك أوريو فانيليا', 90, null, 9),
    ('ميلك شيك', 'ميلك أوريو مانجو', 90, null, 10),
    ('ميلك شيك', 'ميلك أوريو بندق', 95, null, 11),
    ('ميلك شيك', 'ميلك كيندر', 95, null, 12),
    ('ميلك شيك', 'ميلك بستاشيو', 95, null, 13),
    ('ميلك شيك', 'ميلك ريد هازلنوت', 95, null, 14),
    ('ميلك شيك', 'ميلك هوهوز', 95, null, 15),
    ('ميلك شيك', 'ميلك نوبيزكر', 95, null, 16),
    ('ميلك شيك', 'ميلك كيت كات', 95, null, 17),
    ('ميلك شيك', 'ميلك باونتي', 95, null, 18),
    ('ميلك شيك', 'ميلك سنيكرز', 95, null, 19),
    ('ميلك شيك', 'ميلك فانيليا موكا', 90, null, 20),
    ('مشروبات ساقعة', 'مياه', 10, null, 1),
    ('مشروبات ساقعة', 'بيبسي / سفن', 35, null, 2),
    ('مشروبات ساقعة', 'ريد بول', 70, null, 3),
    ('ايس كوفي', 'ايس كوفي', 80, null, 1),
    ('ايس كوفي', 'ايس لاتيه', 80, null, 2),
    ('ايس كوفي', 'اسبانيش لاتيه', 95, null, 3),
    ('ايس كوفي', 'ايس كراميل', 95, null, 4),
    ('ايس كوفي', 'ايس كراميل مملح', 95, null, 5),
    ('ايس كوفي', 'ايس دارك موكا', 95, null, 6),
    ('ايس كوفي', 'ايس وايت موكا', 95, null, 7),
    ('ايس كوفي', 'ايس لاتيه فانيليا', 95, null, 8),
    ('ايس كوفي', 'ايس لاتيه بندق', 95, null, 9),
    ('ايس كوفي', 'ايس لاتيه كوكنز', 95, null, 10),
    ('ايس كوفي', 'اسبانيش ماتشا', 95, null, 11),
    ('ايس كوفي', 'ايس ماتشا فانيليا', 95, null, 12),
    ('ايس كوفي', 'ايس ماتشا فراولة', 95, null, 13),
    ('فرابيه', 'فرابيه كلاسيك', 90, null, 1),
    ('فرابيه', 'فرابيه كراميل', 95, null, 2),
    ('فرابيه', 'فرابيه كراميل مملح', 95, null, 3),
    ('فرابيه', 'فرابيه دارك موكا', 95, null, 4),
    ('فرابيه', 'فرابيه وايت موكا', 95, null, 5),
    ('فرابيه', 'فرابيه بندق', 95, null, 6),
    ('فرابيه', 'فرابيه فانيليا', 95, null, 7),
    ('فرابيه', 'فرابيه كوكنز', 95, null, 8),
    ('فرابيه', 'فرابيه لوتس', 95, null, 9),
    ('فرابيه', 'فرابيه كيندر', 95, null, 10),
    ('فرابيه', 'فرابيه أوريو', 95, null, 11),
    ('مشروبات سخنة', 'شاي', 20, null, 1),
    ('مشروبات سخنة', 'أعشاب', 20, null, 2),
    ('مشروبات سخنة', 'شاي بحليب', 40, null, 3),
    ('مشروبات سخنة', 'قهوة تركي', 45, 50, 4),
    ('مشروبات سخنة', 'قهوة فرنساوي', 45, null, 5),
    ('مشروبات سخنة', 'قهوة بندق', 50, null, 6),
    ('مشروبات سخنة', 'قهوة نوتيلا', 55, null, 7),
    ('مشروبات سخنة', 'قهوة كراميل', 55, null, 8),
    ('مشروبات سخنة', 'قهوة فانيليا', 55, null, 9),
    ('مشروبات سخنة', 'إسبريسو سنجل', 35, null, 10),
    ('مشروبات سخنة', 'إسبريسو دبل', 50, null, 11),
    ('مشروبات سخنة', 'نسكافيه', 60, 50, 12),
    ('مشروبات سخنة', 'كابتشينو', 60, null, 13),
    ('مشروبات سخنة', 'لاتيه', 60, null, 14),
    ('مشروبات سخنة', 'مالت وايت', 50, null, 15),
    ('مشروبات سخنة', 'هوت سبانيش لاتيه', 80, null, 16),
    ('مشروبات سخنة', 'هوت شوكليت', 65, 55, 17),
    ('مشروبات سخنة', 'هوت وايت شوكليت', 65, 55, 18),
    ('مشروبات سخنة', 'هوت لوتس', 65, 50, 19),
    ('مشروبات سخنة', 'هوت سبانيش ماتشا', 80, null, 20),
    ('مشروبات سخنة', 'أصل سدر', 50, 40, 21),
    ('مشروبات سخنة', 'موكا', 60, null, 22),
    ('مشروبات سخنة', 'أمريكانو كوفي', 50, null, 23),
    ('مشروبات سخنة', 'سحلب سادة', 55, null, 24),
    ('مشروبات سخنة', 'سحلب مكسرات', 65, null, 25),
    ('مشروبات سخنة', 'سحلب مكسرات وموالح', 75, null, 26),
    ('عصائر ميكس', 'فراولة مانجو موز', 85, null, 1),
    ('عصائر ميكس', 'فراولة صناع', 75, null, 2),
    ('عصائر ميكس', 'فراولة أناناس', 85, null, 3),
    ('عصائر ميكس', 'برقوق نوت', 85, null, 4),
    ('عصائر ميكس', 'نوت ليمون صناع', 85, null, 5),
    ('عصائر ميكس', 'نوت مانجو', 85, null, 6),
    ('عصائر ميكس', 'أناناس برتقال', 85, null, 7),
    ('عصائر ميكس', 'برتقال كيوي', 95, null, 8),
    ('عصائر ميكس', 'ليمون صناع', 60, null, 9),
    ('عصائر ميكس', 'ليمون أناناس', 80, null, 10),
    ('عصائر ميكس', 'برتقال كيوي ليمون صناع', 95, null, 11),
    ('عصائر ميكس', 'كيوي موز أناناس', 95, null, 12),
    ('عصائر ميكس', 'كيوي صناع', 95, null, 13),
    ('عصائر ميكس', 'كيوي مانجو موز', 95, null, 14),
    ('عصائر ميكس', 'برقوق عنب أحمر', 85, null, 15),
    ('عصائر ميكس', 'برقوق مانجو', 85, null, 16),
    ('عصائر ميكس', 'أفوكادو', 130, null, 17),
    ('عصائر ميكس', 'أفوكادو مانجو', 140, null, 18),
    ('عصائر ميكس', 'أفوكادو كيوي', 140, null, 19),
    ('عصائر فريش', 'مانجو', 75, null, 1),
    ('عصائر فريش', 'بطيخ', 70, null, 2),
    ('عصائر فريش', 'خوخ', 80, null, 3),
    ('عصائر فريش', 'موز', 65, null, 4),
    ('عصائر فريش', 'جوافة', 65, null, 5),
    ('عصائر فريش', 'أناناس', 80, null, 6),
    ('عصائر فريش', 'فراولة', 75, null, 7),
    ('عصائر فريش', 'نوت', 85, null, 8),
    ('عصائر فريش', 'برتقال', 65, null, 9),
    ('عصائر فريش', 'ليمون', 55, null, 10),
    ('عصائر فريش', 'كيوي', 95, null, 11),
    ('عصائر فريش', 'برقوق', 80, null, 12),
    ('موهيتو', 'موهيتو كلاسيك', 70, null, 1),
    ('موهيتو', 'موهيتو برتقال', 70, null, 2),
    ('موهيتو', 'موهيتو بلو كراسو', 70, null, 3),
    ('موهيتو', 'موهيتو فراولة', 70, null, 4),
    ('موهيتو', 'موهيتو خوخ', 70, null, 5),
    ('موهيتو', 'موهيتو باشون', 70, null, 6),
    ('موهيتو', 'موهيتو أناناس', 70, null, 7),
    ('موهيتو', 'موهيتو نوت', 70, null, 8),
    ('موهيتو', 'موهيتو بيا كولادا', 70, null, 9),
    ('موهيتو', 'صودا كراش', 70, null, 10),
    ('موهيتو', 'حبي كول', 70, null, 11),
    ('حلويات', 'بان كيك ١٢ قطعة', 50, null, 1),
    ('حلويات', 'بان كيك بستاشيو ١٢ قطعة', 60, null, 2),
    ('حلويات', 'ميني وافل', 50, null, 3),
    ('حلويات', 'ميني وافل بستاشيو', 60, null, 4),
    ('حلويات', 'براوني', 45, null, 5),
    ('حلويات', 'كرواسون جبنة', 95, null, 6),
    ('حلويات', 'مولتن كيك', 110, null, 7),
    ('حلويات', 'دوناتس', 15, null, 8)
  ) as v(cat, name, price, price2, sort)
  join public.cafe_categories cc on cc.cafe_id = v_cafe and cc.name = v.cat;
end $$;
