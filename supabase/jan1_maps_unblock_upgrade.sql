begin;

alter table public.orders
  add column if not exists customer_maps_url text;

alter table public.shops
  add column if not exists shop_maps_url text;

grant select (shop_maps_url) on public.shops to anon;

create or replace function public.place_order(
  p_shop_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_note text,
  p_payment_method text,
  p_voucher_code text,
  p_items jsonb,
  p_cancel_token uuid,
  p_order_type text,
  p_instructions text,
  p_customer_maps_url text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order jsonb;
begin
  if p_customer_maps_url is not null then
    if p_order_type <> 'delivery' then
      raise exception 'A customer map pin is only valid for delivery orders';
    end if;
    if p_customer_maps_url !~ '^https://maps\.google\.com/\?q=-?[0-9]+(\.[0-9]+)?,-?[0-9]+(\.[0-9]+)?$' then
      raise exception 'Invalid customer map pin';
    end if;
  end if;

  v_order := public.place_order(
    p_shop_id,
    p_customer_name,
    p_customer_phone,
    p_delivery_note,
    p_payment_method,
    p_voucher_code,
    p_items,
    p_cancel_token,
    p_order_type,
    p_instructions
  );

  if p_customer_maps_url is not null then
    update public.orders
    set customer_maps_url = p_customer_maps_url
    where id = (v_order->>'id')::uuid
      and shop_id = p_shop_id;
    if not found then raise exception 'Unable to save the customer map pin'; end if;
    v_order := v_order || jsonb_build_object('customer_maps_url', p_customer_maps_url);
  end if;

  return v_order;
end;
$$;

revoke all on function public.place_order(uuid,text,text,text,text,text,jsonb,uuid,text,text,text) from public;
grant execute on function public.place_order(uuid,text,text,text,text,text,jsonb,uuid,text,text,text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
