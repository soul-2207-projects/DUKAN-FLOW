begin;

alter table public.shops
  add column if not exists delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0);
alter table public.orders
  add column if not exists delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0);

create or replace function public.place_order(
  p_shop_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_note text,
  p_payment_method text,
  p_voucher_code text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_shop public.shops%rowtype;
  v_item jsonb;
  v_variant public.product_variants%rowtype;
  v_quantity integer;
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := 0;
  v_delivery_fee numeric(12,2) := 0;
  v_total numeric(12,2);
  v_voucher public.vouchers%rowtype;
  v_order public.orders%rowtype;
  v_pending integer;
  v_order_code text;
  v_items jsonb := '[]'::jsonb;
  v_loyalty_spend numeric(12,2);
  v_loyalty_orders integer;
  v_applied_voucher_code text;
begin
  if p_customer_phone is null or p_customer_phone !~ '^[0-9]{10}$' then
    raise exception 'Invalid customer phone';
  end if;
  if p_payment_method is null or p_payment_method not in ('COD','UPI') then
    raise exception 'Invalid payment method';
  end if;

  select * into v_shop from public.shops
  where id = p_shop_id and subscription_status in ('trial','active')
  for update;
  if not found then raise exception 'Shop is unavailable'; end if;
  if not v_shop.is_open then raise exception 'Shop is currently closed'; end if;
  v_delivery_fee := greatest(0, coalesce(v_shop.delivery_fee, 0));

  if exists (
    select 1 from public.blocked_phones
    where shop_id = p_shop_id and phone = p_customer_phone
  ) then
    raise exception 'This phone number is blocked';
  end if;

  select count(*) into v_pending from public.orders
  where shop_id = p_shop_id and customer_phone = p_customer_phone
    and status = 'pending' and created_at > now() - interval '1 hour';
  if v_pending >= 3 then raise exception 'Order limit reached. Please try again later'; end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Cart is empty';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := nullif(v_item->>'quantity','')::integer;
    if v_quantity is null or v_quantity < 1 or v_quantity > 100 then raise exception 'Invalid quantity'; end if;
    select * into v_variant from public.product_variants
    where id = (v_item->>'variant_id')::uuid and shop_id = p_shop_id;
    if not found or not v_variant.in_stock then raise exception 'Product is unavailable'; end if;
    if v_variant.stock_qty is not null and v_variant.stock_qty < v_quantity then raise exception 'Insufficient stock'; end if;
    v_subtotal := v_subtotal + v_variant.price * v_quantity;
    v_items := v_items || jsonb_build_object(
      'variant_id', v_variant.id,
      'product_id', v_variant.product_id,
      'name', (select name from public.products where id = v_variant.product_id),
      'variant_label', v_variant.label,
      'quantity', v_quantity,
      'price', v_variant.price
    );
  end loop;

  if p_voucher_code is not null and btrim(p_voucher_code) <> '' then
    select v.* into v_voucher
    from public.vouchers v
    where v.shop_id = p_shop_id
      and upper(v.code) = upper(btrim(p_voucher_code))
    order by v.created_at desc, v.id
    limit 1
    for update;

    if not found then raise exception 'Invalid voucher code.'; end if;
    if not v_voucher.is_active and v_voucher.used_count < v_voucher.max_uses then
      raise exception 'This voucher is currently deactivated.'; end if;
    if v_voucher.used_count >= v_voucher.max_uses then
      raise exception 'Voucher usage limit reached (%/% used).', v_voucher.used_count, v_voucher.max_uses;
    end if;
    if v_voucher.customer_phone is not null
       and v_voucher.customer_phone is distinct from p_customer_phone then
      raise exception 'This voucher is valid only for the assigned customer phone number.';
    end if;
    if v_subtotal < v_voucher.min_order_amount then
      raise exception 'Minimum order of ₹% required (add ₹% more).',
        v_voucher.min_order_amount, v_voucher.min_order_amount - v_subtotal;
    end if;

    v_discount := least(v_voucher.discount_amount, v_subtotal);
    v_applied_voucher_code := v_voucher.code;
  end if;

  v_total := greatest(0, v_subtotal - v_discount) + v_delivery_fee;
  v_order_code := 'DF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));

  insert into public.orders(
    shop_id, order_code, customer_name, customer_phone, delivery_note,
    payment_method, status, items, subtotal_amount, discount_amount, delivery_fee, total_amount, voucher_code
  ) values (
    p_shop_id, v_order_code, p_customer_name, p_customer_phone, p_delivery_note,
    p_payment_method, 'pending', v_items, v_subtotal, v_discount, v_delivery_fee, v_total, v_applied_voucher_code
  ) returning * into v_order;

  if v_voucher.id is not null and v_applied_voucher_code is not null then
    update public.vouchers
    set used_count = used_count + 1,
        is_active = case when used_count + 1 >= max_uses then false else is_active end
    where id = v_voucher.id;
  end if;

  select coalesce(sum(total_amount),0), count(*) into v_loyalty_spend, v_loyalty_orders
  from public.orders
  where shop_id = p_shop_id and customer_phone = p_customer_phone and status = 'completed';
  update public.orders set loyalty_progress =
    least(100, round((v_loyalty_spend / nullif(greatest(v_loyalty_spend,500),0)) * 100)::int)
  where id = v_order.id;

  return jsonb_build_object(
    'order_code', v_order.order_code,
    'created_at', v_order.created_at,
    'items', v_order.items,
    'subtotal_amount', v_subtotal,
    'discount_amount', v_discount,
    'delivery_fee', v_delivery_fee,
    'total_amount', v_total,
    'voucher_code', v_applied_voucher_code,
    'payment_method', p_payment_method,
    'loyalty_progress', least(100, round((v_loyalty_spend / nullif(greatest(v_loyalty_spend,500),0)) * 100)::int),
    'loyalty_orders', v_loyalty_orders
  );
end;
$$;

grant execute on function public.place_order(uuid,text,text,text,text,text,jsonb) to anon, authenticated;

commit;
