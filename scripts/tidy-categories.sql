-- One-off category tidy. Download a backup in the app first, then run this in the Supabase SQL Editor.
begin;

create temp table merges (old text, new text) on commit drop;
insert into merges values ('main course','Dinner'), ('homemade bread','Baking'), ('sweets & desserts','Dessert');

create temp table keep (name text) on commit drop;
insert into keep values ('breakfast'),('quick breakfasts'),('lunch'),('dinner'),('starter'),('side dish'),('salad side'),
  ('snack'),('nosh'),('dessert'),('drinks'),('cocktail'),('cocktails'),('dip'),('sauce'),('baking'),('fruit salad'),('curry'),
  ('christmas'),('combos'),('copycat'),('fibre'),('iron'),('low appetite'),('pinch of nom'),('regulars'),('slop'),
  ('vegetarian'),('vegan'),('want to try (recipebox)');

-- make sure the categories being merged into exist
insert into public.categories (user_id, name)
select distinct c.user_id, m.new from public.categories c join merges m on lower(c.name) = m.old
where not exists (select 1 from public.categories t where t.user_id = c.user_id and lower(t.name) = lower(m.new));

-- move recipes across, and take off the categories being removed
update public.recipes r set category_ids = array(
  select distinct k.id
  from unnest(r.category_ids) as u(id)
  join public.categories c on c.id = u.id
  left join merges m on m.old = lower(c.name)
  join public.categories k on k.user_id = c.user_id and lower(k.name) = lower(coalesce(m.new, c.name))
  where lower(k.name) in (select name from keep) or lower(k.name) like '%cuisine'
);

delete from public.categories
where lower(name) not in (select name from keep) and lower(name) not like '%cuisine';

commit;

select c.name, count(r.id) as recipes from public.categories c
left join public.recipes r on c.id = any(r.category_ids)
group by c.id, c.name order by c.name;
