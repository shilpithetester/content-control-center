-- Evidence source registry (Phase 4): curated library of official guidance (ICMR-NIN, NIH; CDC registered, no documents yet).
-- Guidance documents are verbatim excerpts of official publications, stored with their URL, issuing body, date and a content fingerprint.
-- Each excerpt sentence was checked against the downloaded official source (supabase/guidance/verify-excerpts.mjs) before being added.
-- Agents never fetch these pages at run time: they read the stored excerpt, and the evidence review / Agent 04 re-check it against this table.
-- Additive only: no existing row is changed or deleted.

alter table public.evidence_sources drop constraint if exists evidence_sources_connector_type_check;
alter table public.evidence_sources add constraint evidence_sources_connector_type_check
  check (connector_type in ('pubmed', 'medlineplus', 'curated_library'));

create table if not exists public.guidance_documents (
  doc_key text primary key check (doc_key ~ '^[a-z][a-z0-9_]{2,79}$'),
  source_code text not null references public.evidence_sources(code),
  title text not null check (length(btrim(title)) between 3 and 200),
  issuing_body text not null check (length(btrim(issuing_body)) between 2 and 200),
  document_title text not null check (length(btrim(document_title)) between 2 and 200),
  section text not null default '' check (length(section) <= 200),
  publication_date text not null check (publication_date ~ '^\d{4}(-\d{2}(-\d{2})?)?$'),
  url text not null check (url ~ '^https://[a-z0-9.-]+/'),
  region text not null default 'GLOBAL' check (length(btrim(region)) between 2 and 40),
  audience text not null default '' check (length(audience) <= 200),
  keywords text[] not null check (coalesce(array_length(keywords, 1), 0) between 1 and 30),
  content_text text not null check (length(btrim(content_text)) between 50 and 6000),
  content_sha256 text not null default '', -- set by the trigger from content_text on every insert/update
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'WITHDRAWN')),
  verification_note text not null default '' check (length(verification_note) <= 600),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create index if not exists guidance_documents_source_idx on public.guidance_documents (source_code, status);
comment on table public.guidance_documents is 'Curated official guidance excerpts (ICMR-NIN, NIH, CDC...). Withdraw a document with status = WITHDRAWN; rows cannot be deleted.';

create table if not exists public.guidance_document_changes (
  id bigint generated always as identity primary key,
  doc_key text not null,
  action text not null check (action in ('INSERT', 'UPDATE')),
  old_row jsonb,
  new_row jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists guidance_document_changes_key_idx on public.guidance_document_changes (doc_key, changed_at desc);

-- Rules: no deletes, the key never changes, the document must belong to a curated_library source,
-- and its URL host must be one of that source's approved domains.
create or replace function public.guidance_documents_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare src record; host text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Guidance documents cannot be deleted; set status = WITHDRAWN instead';
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    if new.doc_key is distinct from old.doc_key then raise exception 'Guidance document key cannot be changed'; end if;
  end if;
  select connector_type, allowed_domains into src from public.evidence_sources where code = new.source_code;
  if src.connector_type is distinct from 'curated_library' then
    raise exception 'Guidance documents must belong to a curated_library source (got %)', new.source_code;
  end if;
  host := lower(substring(new.url from '^https://([^/]+)/'));
  if host is null or not (host = any(src.allowed_domains)) then
    raise exception 'Guidance document URL host % is not an approved domain of source %', host, new.source_code;
  end if;
  new.content_sha256 := encode(sha256(convert_to(new.content_text, 'UTF8')), 'hex');
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  insert into public.guidance_document_changes (doc_key, action, old_row, new_row, changed_by)
  values (new.doc_key, tg_op, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  return new;
end $$;

drop trigger if exists trg_guidance_documents_guard on public.guidance_documents;
create trigger trg_guidance_documents_guard before insert or update or delete on public.guidance_documents
  for each row execute function public.guidance_documents_guard();

alter table public.guidance_documents enable row level security;
alter table public.guidance_document_changes enable row level security;
drop policy if exists guidance_documents_read on public.guidance_documents;
create policy guidance_documents_read on public.guidance_documents for select to authenticated using (true);
revoke execute on function public.guidance_documents_guard() from public, anon, authenticated;

-- Guidance sources. CDC is registered but switched off: cdc.gov refuses automated downloads, so no excerpt could be
-- verified against the official page yet. Switch it on once CDC documents have been added.
insert into public.evidence_sources (code, name, connector_type, role, enabled, priority, max_documents, min_documents, allowed_domains, region, notes) values
 ('icmr_nin', 'ICMR-National Institute of Nutrition guidance (India)', 'curated_library', 'GUIDANCE', true, 5, 2, 0,
  array['www.nin.res.in', 'nin.res.in'], 'IN', 'Dietary Guidelines for Indians (2024) excerpts. Indian population guidance.'),
 ('nih_guidance', 'U.S. National Institutes of Health guidance (NHLBI, NIDDK and others)', 'curated_library', 'GUIDANCE', true, 15, 2, 0,
  array['www.nhlbi.nih.gov', 'www.niddk.nih.gov', 'ods.od.nih.gov', 'www.niams.nih.gov', 'www.nih.gov'], 'US', 'NIH institute health-topic guidance excerpts.'),
 ('cdc_guidance', 'U.S. Centers for Disease Control and Prevention guidance', 'curated_library', 'GUIDANCE', false, 25, 2, 0,
  array['www.cdc.gov'], 'US', 'Registered, no documents yet: cdc.gov blocks automated download, so excerpts must be added from a verified copy before enabling.')
on conflict (code) do nothing;

-- Seed documents (generated from supabase/guidance/documents.json).
insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$icmr_nin_dgi_2024_salt$g$,
  $g$icmr_nin$g$,
  $g$Dietary Guidelines for Indians 2024: Guideline 11, Restrict salt intake$g$,
  $g$ICMR-National Institute of Nutrition (Indian Council of Medical Research)$g$,
  $g$Dietary Guidelines for Indians (2024)$g$,
  $g$Guideline 11, printed pages 73-74$g$,
  $g$2024$g$,
  $g$https://www.nin.res.in/dietaryguidelines/pdfjs/locale/DGI_2024.pdf$g$,
  $g$IN$g$,
  $g$General population in India$g$,
  array[$g$salt$g$, $g$sodium$g$, $g$potassium$g$, $g$blood pressure$g$, $g$hypertension$g$, $g$processed foods$g$, $g$heart disease$g$, $g$stroke$g$],
  $g$Increased salt (sodium chloride-NaCl) intake poses a health risk and may lead to hypertension and related heart diseases and stroke. All foods contain sodium. Sodium requirements can be met with minimal added salt intake. Maintenance of sodium balance depends on kidney function. High intake of salt is associated with high blood pressure and related vascular and heart diseases. High intake of salt may also increase the risk of stomach cancer. Habitual diets provide about 300-400mg of sodium per day. Cereals, pulses, vegetables, milk, animal and sea foods are the major sources of sodium. Foods like beans, lentils, banana, dry fruits and coconut water are good sources of potassium. High sodium and low potassium intakes are reported to be independently associated with an increased risk of developing high blood pressure. For optimal health benefits, individuals need to decrease their sodium intake and increase their potassium intake, leading to a decreased Na:K ratio. The current Indian as well as WHO recommendation for sodium intake is 2300mg per day, which translates to around 5000mg or 5g (1 teaspoon) of common salt per day. Though all foods contain some amount of sodium, the contribution to total dietary intakes from food sources is less than 10% and a major amount comes from added salt either through cooking or processing. Hence, sodium intake can be restricted easily by changing food habits. There is a strong association between salt intake and blood pressure. Restriction of dietary salt decreases the risk of hypertension. Potassium-rich foods such as fresh vegetables and fruits decrease blood pressure. Salt intake in our population generally exceeds the requirement. It should not be more than 5g per day. Processed foods such as snack foods, savouries, soups, sauces, ketchup, salted butter, cheese, canned foods, papads, and salted dry fish, salted nuts/dry fruits contribute to higher intake of salt. Preserved meats/vegetables and ready-to-eat foods contain a lot of salt and sodium.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 fc4bb5b1ee92a4d3).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$icmr_nin_dgi_2024_physical_activity$g$,
  $g$icmr_nin$g$,
  $g$Dietary Guidelines for Indians 2024: Guideline 10, Be physically active and exercise regularly$g$,
  $g$ICMR-National Institute of Nutrition (Indian Council of Medical Research)$g$,
  $g$Dietary Guidelines for Indians (2024)$g$,
  $g$Guideline 10, printed pages 69-72$g$,
  $g$2024$g$,
  $g$https://www.nin.res.in/dietaryguidelines/pdfjs/locale/DGI_2024.pdf$g$,
  $g$IN$g$,
  $g$Children, adolescents, adults and elderly people in India$g$,
  array[$g$physical activity$g$, $g$exercise$g$, $g$walking$g$, $g$brisk walk$g$, $g$yoga$g$, $g$strength training$g$, $g$diabetes$g$, $g$blood pressure$g$, $g$obesity$g$, $g$back$g$, $g$sedentary$g$],
  $g$Flexibility / Yoga: Includes all the above three categories of activities along with flexibility and breathing exercises as well as physical and mental relaxation exercises. If one follows sedentary life style, it is wise to consult a doctor before starting an exercise program. Exercise intensity and duration should be increased gradually over a period of time. Shortness of breath, pain, nausea, vomiting, and headache are warning signs that your body needs rest. Children and adolescents (>5-19 years): It is recommended to do a minimum of 60 minutes per day of moderate-to-vigorous intensity activity. Adults (>19-60 years): It is recommended to do a minimum of 30-60 minutes of moderate-intensity aerobic physical activity per day for at least five days in a week; or 15 minutes of vigorous-intensity aerobic physical activity per day for at least five days in a week depending on age and health condition; or an equivalent combination of moderate and vigorous-intensity activity. Muscle strengthening exercises, activating all muscle groups should be performed for a minimum of two days in a week. Elderly (>60 years): The recommendations for this group are similar to that of adults. People with illnesses or chronic diseases like heart disease, high blood pressure, diabetes, asthma, osteoporosis and obesity should consult a physician before taking up an exercise program. Men and women over 40 years of age should also consult a doctor or healthcare provider before starting a vigorous physical activity program. A minimum 30-45 minutes brisk walk / physical activity of moderate intensity among adults helps in maintaining good health. Physical activity controls body weight, reduces fat mass, increases muscle mass and improves immune function. Being physically active can reduce the risk of chronic diseases such as diabetes, high blood pressure, heart disease, osteoporosis, arthritis and certain types of cancer. Even among people with chronic diseases, physical activity helps in maintaining health. Yoga is a holistic, structured and planned physical activity that also includes breathing exercises as well as physical and mental relaxation (meditation).$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 fc4bb5b1ee92a4d3).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$icmr_nin_dgi_2024_iron$g$,
  $g$icmr_nin$g$,
  $g$Dietary Guidelines for Indians 2024: Guideline 6, iron and anaemia in vegetables and fruits$g$,
  $g$ICMR-National Institute of Nutrition (Indian Council of Medical Research)$g$,
  $g$Dietary Guidelines for Indians (2024)$g$,
  $g$Guideline 6 (Eat plenty of vegetables and legumes), printed page 48$g$,
  $g$2024$g$,
  $g$https://www.nin.res.in/dietaryguidelines/pdfjs/locale/DGI_2024.pdf$g$,
  $g$IN$g$,
  $g$General population in India$g$,
  array[$g$iron$g$, $g$anaemia$g$, $g$anemia$g$, $g$hemoglobin$g$, $g$vitamin c$g$, $g$green leafy vegetables$g$, $g$deficiency$g$, $g$fatigue$g$],
  $g$Iron is an essential element necessary for the formation of hemoglobin, the red pigment present in the red cells of blood. Hemoglobin plays an important role in the transportation of oxygen to the tissues. Reduction in hemoglobin in blood leads to anemia, a condition characterized by paleness and easy fatigue and increased susceptibility to infections. Iron is available in plenty in green leafy vegetables, but the absorption is limited. Vitamin C rich foods like guava or orange must be consumed after meals to improve iron absorption. Vitamin C is abundantly available in fresh citrus fruits, guava, amla and certain vegetables such as tomatoes. It also promotes iron absorption.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 fc4bb5b1ee92a4d3).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$nhlbi_dash_eating_plan$g$,
  $g$nih_guidance$g$,
  $g$DASH Eating Plan$g$,
  $g$National Heart, Lung, and Blood Institute (NHLBI), U.S. National Institutes of Health$g$,
  $g$DASH Eating Plan (NHLBI health topic)$g$,
  $g$Overview$g$,
  $g$2026-02-25$g$,
  $g$https://www.nhlbi.nih.gov/education/dash-eating-plan$g$,
  $g$US$g$,
  $g$General adult population$g$,
  array[$g$dash$g$, $g$blood pressure$g$, $g$hypertension$g$, $g$salt$g$, $g$sodium$g$, $g$diet$g$, $g$vegetables$g$, $g$fruits$g$, $g$whole grains$g$, $g$heart$g$],
  $g$DASH (Dietary Approaches to Stop Hypertension) is a flexible and balanced eating plan that helps create a heart-healthy eating style for life. The DASH eating plan requires no special foods and instead provides daily and weekly nutritional goals. This plan recommends: Eating vegetables, fruits, and whole grains. Including fat-free or low-fat dairy products, fish, poultry, beans, nuts, and vegetable oils. Limiting foods that are high in saturated fat, such as fatty meats, full-fat dairy products, and tropical oils such as coconut, palm kernel, and palm oils. Limiting sugar-sweetened beverages and sweet. 1,500 milligrams (mg) sodium lowers blood pressure even further than 2,300 mg sodium daily. When following the DASH eating plan, it is important to choose foods that are: Low in saturated and trans fats. Rich in potassium, calcium, magnesium, fiber, and protein. Lower in sodium. The number of servings you should have each day depends on your daily calorie needs.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 4da1b36ff520743d).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$nhlbi_high_blood_pressure_lifestyle$g$,
  $g$nih_guidance$g$,
  $g$High Blood Pressure Treatment: healthy lifestyle changes$g$,
  $g$National Heart, Lung, and Blood Institute (NHLBI), U.S. National Institutes of Health$g$,
  $g$High Blood Pressure: Treatment (NHLBI health topic)$g$,
  $g$Healthy lifestyle changes$g$,
  $g$2024-04-30$g$,
  $g$https://www.nhlbi.nih.gov/health/high-blood-pressure/treatment$g$,
  $g$US$g$,
  $g$Adults with high blood pressure$g$,
  array[$g$blood pressure$g$, $g$hypertension$g$, $g$salt$g$, $g$sodium$g$, $g$dash$g$, $g$physical activity$g$, $g$walking$g$, $g$weight$g$, $g$sleep$g$, $g$stress$g$, $g$alcohol$g$, $g$smoking$g$],
  $g$If you have high blood pressure, your provider may recommend that you adopt a heart-healthy lifestyle to help lower and control high blood pressure. Choose heart-healthy foods such as those in the DASH eating plan. NHLBI-funded research has shown that DASH combined with a low-salt eating plan can be as effective as medicines in lowering high blood pressure. Get regular physical activity. Studies have shown that physical activity can help lower and control high blood pressure levels. Even a small amount of physical activity may help, like walking for 10 minutes each day. Aim for a healthy weight. If you are an adult who is living with overweight or obesity, losing 5% to 10% of your weight over 6 months can improve your health. Even losing just 3% to 5% of your weight can improve blood pressure. Manage stress. Learning how to manage stress and cope with problems can improve your mental and physical health. Get enough good-quality sleep. The recommended amount for adults is 7 to 9 hours of sleep per day. Changing habits can be hard. To help make heart-healthy changes that last a lifetime, try making one change at a time.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 91cdf1c67f6d2dbc).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$nhlbi_how_much_sleep$g$,
  $g$nih_guidance$g$,
  $g$How Much Sleep Is Enough?$g$,
  $g$National Heart, Lung, and Blood Institute (NHLBI), U.S. National Institutes of Health$g$,
  $g$How Sleep Works: How Much Sleep Is Enough? (NHLBI health topic)$g$,
  $g$Recommended hours of sleep$g$,
  $g$2022-03-24$g$,
  $g$https://www.nhlbi.nih.gov/health/sleep/how-much-sleep$g$,
  $g$US$g$,
  $g$Children, teens and adults$g$,
  array[$g$sleep$g$, $g$teens$g$, $g$teenagers$g$, $g$adolescents$g$, $g$children$g$, $g$adults$g$, $g$naps$g$, $g$hours$g$],
  $g$Experts recommend that adults sleep between 7 and 9 hours a night. Adults who sleep less than 7 hours a night may have more health issues than those who sleep 7 or more hours a night. How much sleep children should get depends on their age. Sleep experts consider naps to be appropriate for children under age 7. Babies 4 months to 1 year old should sleep 12 to 16 hours per day. Children 1 to 2 years old should sleep 11 to 14 hours per day. Children 3 to 5 years old should sleep 10 to 13 hours per day. Children 6 to 12 years old should sleep 9 to 12 hours per day. Teens 13 to 18 years old should sleep 8 to 10 hours per day. Talk to your doctor or your child's doctor if you think you or your child is sleeping too much or too little.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 d97d7df351266bf9).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$nhlbi_iron_deficiency_anemia$g$,
  $g$nih_guidance$g$,
  $g$Iron-Deficiency Anemia$g$,
  $g$National Heart, Lung, and Blood Institute (NHLBI), U.S. National Institutes of Health$g$,
  $g$Anemia: Iron-Deficiency Anemia (NHLBI health topic)$g$,
  $g$Symptoms, causes, prevention and diagnosis$g$,
  $g$2022-03-24$g$,
  $g$https://www.nhlbi.nih.gov/health/anemia/iron-deficiency-anemia$g$,
  $g$US$g$,
  $g$Children and adults$g$,
  array[$g$iron$g$, $g$anemia$g$, $g$anaemia$g$, $g$deficiency$g$, $g$women$g$, $g$menstrual$g$, $g$fatigue$g$, $g$vitamin c$g$, $g$foods$g$, $g$pregnancy$g$],
  $g$Iron-deficiency anemia is a type of anemia that develops if you do not have enough iron in your body. It is the most common type of anemia. People with mild or moderate iron-deficiency anemia may not have any symptoms. More serious iron-deficiency anemia may cause common symptoms of anemia, such as tiredness, shortness of breath, or chest pain. Other symptoms include: Fatigue. Dizziness or lightheadedness. Cold hands and feet. Pale skin. Your body needs iron to make healthy red blood cells. When you lose blood, you lose iron. Heavy menstrual periods or bleeding during childbirth. It is also always a good idea to help the body keep iron levels where they need to be by maintaining a healthy diet that includes good sources of iron and vitamin C. Good sources of iron include beans, dried fruits, eggs, lean red meat, salmon, iron-fortified breads and cereals, peas, tofu, and dark green leafy vegetables. Vitamin C-rich foods such as oranges, strawberries, and tomatoes help your body absorb iron. The recommended daily amounts of iron depend on your age, your sex, and whether you are pregnant or breastfeeding. To help diagnose iron-deficiency anemia, your doctor will order a blood test to check your complete blood count (CBC), hemoglobin levels, blood iron levels, and ferritin levels. Undiagnosed or untreated iron-deficiency anemia may cause serious complications such as fatigue, headaches, restless legs syndrome, heart problems, pregnancy complications, and developmental delays in children.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 97270c12e3b81b74).$g$)
on conflict (doc_key) do nothing;

insert into public.guidance_documents (doc_key, source_code, title, issuing_body, document_title, section, publication_date, url, region, audience, keywords, content_text, verification_note)
values ($g$niddk_diabetes_diet_activity$g$,
  $g$nih_guidance$g$,
  $g$Healthy Living with Diabetes: eating, drinking and physical activity$g$,
  $g$National Institute of Diabetes and Digestive and Kidney Diseases (NIDDK), U.S. National Institutes of Health$g$,
  $g$Healthy Living with Diabetes (NIDDK health information)$g$,
  $g$Meal plans, the plate method and physical activity$g$,
  $g$2023-10$g$,
  $g$https://www.niddk.nih.gov/health-information/diabetes/overview/diet-eating-physical-activity$g$,
  $g$US$g$,
  $g$People with diabetes$g$,
  array[$g$diabetes$g$, $g$type 2 diabetes$g$, $g$diet$g$, $g$meal plan$g$, $g$plate method$g$, $g$physical activity$g$, $g$walking$g$, $g$blood glucose$g$, $g$weight$g$, $g$feet$g$],
  $g$What you choose to eat, how much you eat, and when you eat are parts of a meal plan. Having healthy foods and drinks can help keep your blood glucose, blood pressure, and cholesterol levels in the ranges your health care professional recommends. The plate method helps you control portion sizes without counting and measuring. Nonstarchy vegetables—such as leafy greens, peppers, carrots, or green beans—should make up half of your plate. Carb foods that are high in fiber—such as brown rice, whole grains, beans, or fruits—should make up one-quarter of your plate. Protein foods—such as lean meats, fish, dairy, or tofu or other soy products—should make up one quarter of your plate. Research shows that regular physical activity helps people manage their diabetes and stay healthy. Talk with your health care professional before starting a new physical activity or changing how much physical activity you do. Try to do different kinds of activities. While being more active may have more health benefits, any physical activity is better than none. Aerobic activities make you breathe harder and make your heart beat faster. You can try walking, dancing, wheelchair rolling, or swimming. Most adults should try to get at least 150 minutes of moderate-intensity physical activity each week. Aim to do 30 minutes a day on most days of the week. Strength training or resistance training may make your muscles and bones stronger. Physical activity often lowers the level of glucose in your blood. People with diabetes may have problems with their feet because high blood glucose levels can damage blood vessels and nerves. To help prevent foot problems, wear comfortable and supportive shoes and take care of your feet before, during, and after physical activity.$g$,
  $g$Verbatim excerpt. Every sentence checked against the official source downloaded on 2026-11-24 (file sha256 119c710fe2005ed4).$g$)
on conflict (doc_key) do nothing;

