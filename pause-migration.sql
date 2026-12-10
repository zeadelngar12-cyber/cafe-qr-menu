-- ============================================================
--  مفتاح إيقاف استقبال الطلبات مؤقتاً — لكل مقهى لوحده
--  آمن لو اتشغّل أكتر من مرة (بيعمل skip لو الشغل موجود).
--  بيعدّل: cafes (عمودين) + menu_public + place_order + manager_api
-- ============================================================

alter table public.cafes add column if not exists orders_paused boolean not null default false;
alter table public.cafes add column if not exists paused_message text;

-- 1) منيو العميل: يعرّف العميل إن الطلبات متوقفة + رسالة صاحب الكافيه
do $$
declare
  d text;
  a text;
  b text;
begin
  d := pg_get_functiondef('public.menu_public(text)'::regprocedure);
  if position($p$'paused', c.orders_paused$p$ in d) > 0 then
    raise notice 'menu_public: already patched';
  else
    a := $a$'cafe', jsonb_build_object('name', c.name, 'tagline', c.tagline, 'phone', c.phone),$a$;
    b := $b$'cafe', jsonb_build_object('name', c.name, 'tagline', c.tagline, 'phone', c.phone,
      'paused', c.orders_paused, 'pause_msg', c.paused_message),$b$;
    if position(a in d) = 0 then
      raise exception 'menu_public: anchor not found';
    end if;
    execute replace(d, a, b);
    raise notice 'menu_public: patched';
  end if;
end $$;

-- 2) إرسال الطلب: السيرفر نفسه يرفض الطلب وقت الإيقاف (مش بس إخفاء الزرار)
do $$
declare
  d text;
  a text;
  b text;
begin
  d := pg_get_functiondef('public.place_order(text,text,text,text,text,text,text,jsonb)'::regprocedure);
  if position($p$'error', 'paused'$p$ in d) > 0 then
    raise notice 'place_order: already patched';
  else
    a := $a$if c.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;$a$;
    b := $b$if c.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if c.orders_paused then return jsonb_build_object('ok', false, 'error', 'paused', 'message', c.paused_message); end if;$b$;
    if position(a in d) = 0 then
      raise exception 'place_order: anchor not found';
    end if;
    execute replace(d, a, b);
    raise notice 'place_order: patched';
  end if;
end $$;

-- 3) لوحة المدير: حالة الإيقاف في بيانات الدخول + أمر pause_set
do $$
declare
  d text;
  a text;
  b text;
  c_anchor text;
  c_new text;
begin
  d := pg_get_functiondef('public.manager_api(text,text,text,jsonb)'::regprocedure);

  if position($p$'pause_set'$p$ in d) > 0 then
    raise notice 'manager_api: already patched';
  else
    c_anchor := $a$'cafe', jsonb_build_object('name', c.name, 'tagline', c.tagline, 'phone', c.phone),$a$;
    c_new := $b$'cafe', jsonb_build_object('name', c.name, 'tagline', c.tagline, 'phone', c.phone,
        'paused', c.orders_paused, 'pause_msg', c.paused_message),$b$;
    if position(c_anchor in d) = 0 then
      raise exception 'manager_api: cafe anchor not found';
    end if;
    d := replace(d, c_anchor, c_new);

    a := $a$  return jsonb_build_object('ok', false, 'error', 'unknown_action');$a$;
    b := $b$  if p_action = 'pause_set' then
    update public.cafes
       set orders_paused = case when (p_payload->>'paused') in ('true', 'false')
                                then (p_payload->>'paused')::boolean else orders_paused end,
           paused_message = nullif(btrim(coalesce(p_payload->>'message', '')), '')
     where id = c.id;
    select * into c from public.cafes where id = c.id;
    return jsonb_build_object('ok', true, 'paused', c.orders_paused, 'message', c.paused_message);
  end if;

  return jsonb_build_object('ok', false, 'error', 'unknown_action');$b$;
    if position(a in d) = 0 then
      raise exception 'manager_api: unknown_action anchor not found';
    end if;
    d := replace(d, a, b);
    execute d;
    raise notice 'manager_api: patched';
  end if;
end $$;

-- تحقق سريع
select
  (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'cafes'
       and column_name in ('orders_paused', 'paused_message')) as pause_columns,
  position($p$'paused', c.orders_paused$p$ in pg_get_functiondef('public.menu_public(text)'::regprocedure)) > 0 as menu_ok,
  position($p$'error', 'paused'$p$ in pg_get_functiondef('public.place_order(text,text,text,text,text,text,text,jsonb)'::regprocedure)) > 0 as order_ok,
  position($p$'pause_set'$p$ in pg_get_functiondef('public.manager_api(text,text,text,jsonb)'::regprocedure)) > 0 as manager_ok;
