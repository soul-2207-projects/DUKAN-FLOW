begin;

drop function if exists public.get_customer_orders_by_tokens(uuid, uuid[]);
drop function if exists public.get_customer_orders_by_tokens(uuid, text[]);

create or replace function public.get_customer_orders_by_tokens(p_shop_id uuid, p_tokens text[])
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_orders jsonb;
begin
  if p_shop_id is null or p_tokens is null then return '[]'::jsonb; end if;
  if cardinality(p_tokens) > 20 then raise exception 'At most 20 saved orders can be requested.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'order_code', o.order_code,
    'created_at', o.created_at,
    'items', o.items,
    'delivery_note', o.delivery_note,
    'order_type', o.order_type,
    'instructions', o.instructions,
    'subtotal_amount', o.subtotal_amount,
    'discount_amount', o.discount_amount,
    'delivery_fee', o.delivery_fee,
    'total_amount', o.total_amount,
    'status', o.status,
    'cancelled_by', o.cancelled_by,
    'cancelled_at', o.cancelled_at
  ) order by o.created_at desc), '[]'::jsonb)
  into v_orders
  from public.orders o
  where o.shop_id = p_shop_id and o.cancel_token::text = any(p_tokens);

  return v_orders;
end;
$$;

revoke all on function public.get_customer_orders_by_tokens(uuid, text[]) from public;
grant execute on function public.get_customer_orders_by_tokens(uuid, text[]) to anon, authenticated;

notify pgrst, 'reload schema';

commit;