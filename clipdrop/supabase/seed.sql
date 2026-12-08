-- =============================================================================
-- DEMO / DEVELOPMENT SEED DATA — do not run against production.
-- Stores, brands and prices are fictional. Fee and courier pay values below are
-- DEMO DEFAULTS (values_are_demo_defaults = true) until an admin saves real ones.
-- Demo user accounts are NOT created here; see dev/create-demo-users.ts.
-- =============================================================================

update public.platform_settings set
  delivery_fee_cents = 399,          -- demo default
  rush_fee_cents = 599,              -- demo default
  tax_rate_bps = 890,                -- demo default (8.9%)
  driver_base_pay_cents = 600,       -- demo default, NOT a production pay rate
  driver_rush_bonus_cents = 300,     -- demo default
  values_are_demo_defaults = true
where id;

insert into public.stores (id, name, address_line, city, state, postal_code, lat, lng, phone, image_url, timezone) values
  ('5e000000-0000-4000-8000-000000000001', 'Fade Supply Co.', '1015 Peachtree St NE', 'Atlanta', 'GA', '30309', 33.7834, -84.3831, '(404) 555-0141', '/stores/storefront-charcoal.svg', 'America/New_York'),
  ('5e000000-0000-4000-8000-000000000002', 'Sharp Line Barber Supply', '880 Ralph David Abernathy Blvd SW', 'Atlanta', 'GA', '30310', 33.7366, -84.4127, '(404) 555-0172', '/stores/storefront-crimson.svg', 'America/New_York'),
  ('5e000000-0000-4000-8000-000000000003', 'Crown & Blade Pro Supply', '215 E Ponce de Leon Ave', 'Decatur', 'GA', '30030', 33.7748, -84.2963, '(404) 555-0119', '/stores/storefront-gold.svg', 'America/New_York'),
  ('5e000000-0000-4000-8000-000000000004', 'Northside Barber Depot', '3340 Peachtree Rd NE', 'Atlanta', 'GA', '30326', 33.8461, -84.3683, '(404) 555-0188', '/stores/storefront-charcoal.svg', 'America/New_York');

-- Hours (0 = Sunday). Sharp Line is open 24/7 so the demo always has an open store.
insert into public.store_hours (store_id, day_of_week, open_time, close_time)
select '5e000000-0000-4000-8000-000000000001'::uuid, d, case when d = 0 then '10:00' else '08:00' end::time,
       case when d = 0 then '18:00' else '21:00' end::time from generate_series(0, 6) d
union all
select '5e000000-0000-4000-8000-000000000002'::uuid, d, '00:00'::time, '24:00'::time from generate_series(0, 6) d
union all
select '5e000000-0000-4000-8000-000000000003'::uuid, d, '09:00'::time, case when d = 6 then '17:00' else '19:00' end::time
from generate_series(1, 6) d
union all
select '5e000000-0000-4000-8000-000000000004'::uuid, d, '07:00'::time, '23:00'::time from generate_series(0, 6) d;

create temporary table seed_products (
  n int, name text, brand text, category public.product_category, description text, image_url text, price_cents int
);

insert into seed_products values
  (1, 'Pro Cordless Clipper', 'Fadeline', 'clippers', 'Brushless 7,200 SPM motor, adjustable steel taper blade and 4-hour runtime. Built for all-day fades.', '/products/clipper.svg', 14999),
  (2, 'Taper Clipper (Corded)', 'Fadeline', 'clippers', 'Classic corded taper clipper with a powerful magnetic motor and fine-tooth blade for blending.', '/products/clipper-corded.svg', 8999),
  (3, 'Zero-Gap Outliner Trimmer', 'Steelcraft', 'clippers', 'T-blade trimmer for crisp line-ups and detail work. Zero-gapped out of the box.', '/products/trimmer.svg', 11999),
  (4, 'Finishing Foil Shaver', 'Fadeline', 'clippers', 'Dual-foil shaver for bald fades and smooth finishes. Hypoallergenic gold foils.', '/products/foil-shaver.svg', 7999),
  (5, 'Magnetic Guard Set — 8 pc', 'Fadeline', 'guards', 'Magnetic premium guards from 1/16" to 1". Snap on securely, color-coded by length.', '/products/guards.svg', 2499),
  (6, 'Fade Guards 0.5 & 1.5', 'Fadeline', 'guards', 'Half-size guards for seamless blending between standard lengths.', '/products/guards.svg', 999),
  (7, 'Guard Organizer Tray', 'Crown Pro', 'guards', 'Weighted tray keeps guards sorted and in reach at your station.', '/products/guards.svg', 1499),
  (8, 'Shavette Straight Razor', 'Steelcraft', 'razors', 'Stainless steel shavette for clean necklines and hot-towel shaves. Uses single-edge blades.', '/products/straight-razor.svg', 1999),
  (9, 'Single-Edge Blades — 100 ct', 'Steelcraft', 'razors', 'Individually wrapped single-edge blades. One per client, every time.', '/products/blades.svg', 1499),
  (10, 'Double-Edge Blades — 100 ct', 'Steelcraft', 'razors', 'Platinum-coated double-edge blades, snap to fit shavette holders.', '/products/blades.svg', 1299),
  (11, 'Disinfectant Concentrate — 64 oz', 'SaniBlue', 'disinfectant', 'Hospital-grade concentrate for jars and tool soaks. Makes up to 32 gallons.', '/products/disinfectant-jar.svg', 1899),
  (12, '5-in-1 Clipper Spray — 15 oz', 'SaniBlue', 'disinfectant', 'Disinfects, cleans, lubricates, cools and prevents rust between clients.', '/products/spray-can.svg', 899),
  (13, 'Surface Wipes — 160 ct', 'SaniBlue', 'disinfectant', 'Fast-acting wipes for chairs, stations and capes.', '/products/wipes.svg', 1199),
  (14, 'Disinfectant Jar — 32 oz', 'SaniBlue', 'disinfectant', 'Clear glass jar with lift-out basket for combs and tools.', '/products/disinfectant-jar.svg', 1699),
  (15, 'Pro Cutting Cape — Black', 'CapeWorks', 'capes', 'Water-resistant, lightweight cape with snap neck closure. Hair slides right off.', '/products/cape.svg', 2999),
  (16, 'Neck Strips — 5 × 100', 'CapeWorks', 'capes', 'Stretchable sanitary neck strips. 500 strips total.', '/products/neck-strips.svg', 999),
  (17, 'Shampoo & Chemical Cape', 'CapeWorks', 'capes', 'Vinyl cape for color, relaxers and wash services.', '/products/cape.svg', 2499),
  (18, 'Black Nitrile Gloves — M (100)', 'NitriShield', 'gloves', 'Powder-free 5 mil nitrile gloves. Textured fingertips for grip.', '/products/gloves.svg', 1399),
  (19, 'Black Nitrile Gloves — L (100)', 'NitriShield', 'gloves', 'Powder-free 5 mil nitrile gloves. Textured fingertips for grip.', '/products/gloves.svg', 1399),
  (20, 'Hair Building Fibers — Black', 'EdgeUp', 'enhancements', 'Keratin fibers that fill thin spots and sharpen hairlines instantly.', '/products/fibers.svg', 2199),
  (21, 'Precision Edge Pencil', 'EdgeUp', 'enhancements', 'Waterproof pencil for crisp line-ups and beard shaping.', '/products/edge-pencil.svg', 699),
  (22, 'Line-Up Enhancement Spray', 'EdgeUp', 'enhancements', 'Sweat-resistant color spray for sharp, natural-looking edges.', '/products/spray-can.svg', 1799),
  (23, 'Beard Filler Kit', 'EdgeUp', 'enhancements', 'Brush-on beard filler with three shades and a spoolie.', '/products/fibers.svg', 2499),
  (24, 'Carbon Fade Comb Set', 'Tortoise & Co', 'combs', 'Heat-resistant carbon combs in four tooth widths, anti-static.', '/products/comb.svg', 1199),
  (25, 'Wide-Tooth Shaping Comb', 'Tortoise & Co', 'combs', 'Detangling and shaping comb for curls and coils.', '/products/comb.svg', 599),
  (26, 'Cutting Combs — 12 pk', 'Tortoise & Co', 'combs', 'Bulk pack of flexible cutting combs for every station.', '/products/comb.svg', 1499),
  (27, 'Soft Fade Brush', 'Bristle Bros', 'brushes', 'Soft boar bristle brush to clear clippings and reveal your fade lines.', '/products/brush.svg', 999),
  (28, 'Neck Duster', 'Bristle Bros', 'brushes', 'Extra-soft duster to keep clients clean and comfortable.', '/products/neck-duster.svg', 1299),
  (29, 'Clipper Cleaning Brushes — 3 pk', 'Bristle Bros', 'brushes', 'Stiff nylon brushes for blades and housings.', '/products/brush.svg', 699),
  (30, '360 Wave Brush — Medium', 'Bristle Bros', 'brushes', 'Medium boar bristles for training and finishing waves.', '/products/brush.svg', 1499);

insert into public.products (id, name, brand, category, description, image_url)
select ('9d000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, name, brand, category, description, image_url
from seed_products;

-- Inventory: each store carries most products with small price differences.
-- A few items are deliberately sold out to demonstrate availability handling.
insert into public.store_products (store_id, product_id, price_cents, stock_qty, is_available)
select s.id,
       ('9d000000-0000-4000-8000-' || lpad(p.n::text, 12, '0'))::uuid,
       greatest(100, p.price_cents + ((p.n * 7 + s.k * 13) % 5 - 2) * 50),
       case when (p.n + s.k) % 11 = 0 then 0 else 4 + ((p.n * 3 + s.k * 5) % 22) end,
       true
from seed_products p
cross join (values ('5e000000-0000-4000-8000-000000000001'::uuid, 1),
                   ('5e000000-0000-4000-8000-000000000002'::uuid, 2),
                   ('5e000000-0000-4000-8000-000000000003'::uuid, 3),
                   ('5e000000-0000-4000-8000-000000000004'::uuid, 4)) as s(id, k)
where not (s.k = 3 and p.n in (2, 17, 30));   -- Crown & Blade doesn't carry these
drop table seed_products;
