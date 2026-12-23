# Atlas content plan and app integration

Status: **plan only (2026-12-16).** Nothing here is published, deployed or approved. It sequences the
30 private launch candidates from [P3](P3-VERIFIED-LAUNCH.md) and lists the app changes needed so
reviewed articles are reachable from MenuMinute. Safety rules from [P2](P2-EDITORIAL.md) apply to every
step: no auto-publishing, no unverified allergen or dietary claims, ads stay off.

## 1. Goal and non-goals

**Goal.** Get a small set of accurate, human-reviewed articles live, so (a) menu dishes can link to real
pages and (b) `/explore` has original content worth indexing.

**Non-goals.** No AI-published copy. No ad or consent activation. No links from ordering or checkout
flows. No change to orders, POS or KDS. No claim that an article proves a menu item's ingredients or
safety. No traffic or revenue targets.

## 2. Inventory today

Source: `src/modules/food-encyclopedia/launch-briefs.ts`, `launch-dishes.json`, `launch-reference.json`.

| Kind        | Count | Slugs                                                                                                                              |
| ----------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------- |
| dishes      | 12    | biryani, butter-chicken, paneer-tikka, masala-dosa, samosa, dal-makhani, falafel, shawarma, hummus, pizza-margherita, ramen, sushi |
| ingredients | 6     | paneer, saffron, basmati-rice, chickpeas, turmeric, tahini                                                                         |
| cuisines    | 4     | indian, levantine, italian, japanese                                                                                               |
| compare     | 4     | biryani-vs-pulao, paneer-vs-tofu, shawarma-vs-doner, naan-vs-roti                                                                  |
| terms       | 4     | tandoor, dum-cooking, al-dente, umami                                                                                              |

Every brief has a matching source-linked draft. All 30 are **unreviewed**; `aliases` and `relatedSlugs`
are empty in `launch-drafts.ts`; no image rights are attested.

## 3. Publication waves

Order is by how much each article helps the app, then by dependency (an article should not link to a
slug that is not yet published).

| Wave                            | Contents                                                                                       | Why this order                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1 (pilot, 5 articles)           | biryani, paneer-tikka, masala-dosa, paneer, indian                                             | Proves the full review chain once. Dishes drive menu links; the ingredient and cuisine give related-reading targets. |
| 2 (remaining dishes, 9)         | butter-chicken, samosa, dal-makhani, falafel, shawarma, hummus, pizza-margherita, ramen, sushi | Most common menu titles.                                                                                             |
| 3 (ingredients and cuisines, 8) | saffron, basmati-rice, chickpeas, turmeric, tahini, levantine, italian, japanese               | Fills related-reading links from published dishes.                                                                   |
| 4 (compare and terms, 8)        | the 4 comparisons and 4 terms                                                                  | Highest editorial risk (contested origins and equivalence claims); do last, once reviewers have a rhythm.            |

Wave sizes are proposals; the real constraint is named-reviewer capacity. Do not start a wave until the
previous wave has one full publish and one correction rehearsed (see section 4, step 7).

## 4. Per-article gate (every article, every wave)

1. **Source check.** An operator opens every URL in `sourceUrls` and confirms it supports the paragraph
   it is cited for. Replace weak or dead sources.
2. **Claim check.** Remove or soften origin, health, allergen and "free from" claims the sources do not
   state. Dairy, gluten, nut and seafood mentions stay descriptive, never "safe".
3. **Aliases.** Add aliases (spelling variants, common menu titles) before submission. See section 5.
4. **Related slugs.** Link only to slugs that are already published or in the same wave.
5. **Media.** Use no image until licence or ownership is attested; text-only publication is acceptable.
6. **Review and publish.** Submit; a different superadmin approves (never self-approval); publish through
   the existing P2 gateway with step-up. Record reviewer, date and source list.
7. **Rehearse correction once.** Unpublish or supersede one pilot article using the existing step-up
   command, and confirm it disappears from search, sitemap and menu links.

## 4a. Voice and style

Atlas should read like a knowledgeable friend who loves food, not like a data sheet. This sits on top
of the review gate; it never replaces it.

- **Open with the person.** Start from what a diner is wondering ("What am I actually getting when I
  order this?") before the history.
- **Plain, warm sentences.** Short words, active voice, "you" where it helps. Explain a term the first
  time it appears, in a few words, then move on.
- **Be specific and a little vivid.** Say what it smells, tastes or feels like, how it is cooked, how it
  is usually served. Skip filler like "rich culinary heritage".
- **Be honest about uncertainty.** "Nobody agrees where it began" is more interesting and more trusting
  than a made-up origin story. Say what the sources say and no more.
- **Help people act.** End sections with something useful: what to ask a restaurant, what to look for on
  a menu, how to tell two similar dishes apart.
- **Stay inclusive and unpretentious.** No gatekeeping about authenticity, no one "correct" version.
- **Natural never means looser with facts.** Warm wording must still match the cited source. Do not add
  a claim, a flavour comparison with a safety implication, or a health or allergen statement just because
  it reads well. Dairy, gluten, nut and seafood notes remain descriptive, never "safe".

How to apply it: a copy editor rewrites each draft for voice before submission, keeping every citation
attached to the paragraph it supports, and the reviewer confirms the rewrite did not change any claim.
All 30 drafts have had this pass already, with claims, sources and citations unchanged. A reviewer
still needs to confirm that for each article before it is submitted, and any later copy edit should
keep every citation attached to the paragraph it supports.

## 5. App integration

What exists (verified in code):

- `publicMenuAtlasLinks` (`src/modules/food-encyclopedia/menu-reference.ts`) links a menu dish to
  `/explore/dishes/<slug>` only when the outlet is **browse-only**, not a demo outlet, opted in, and the
  dish name exactly matches a published dish title or alias.
- Matching is in SQL (`app_private.food_public_menu_matches`, migration 0135): published, approved,
  reviewed dishes only; an ambiguous name (two entries) is dropped; the first 100 dishes per menu.
- The link renders only in the read-only item customizer
  (`src/components/menu-product/item-customizer.tsx`), opening in a new tab.
- Outlet managers control opt-in at `/dashboard/settings/atlas`; explicit opt-out always wins. The
  rollout flag `FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED` and operator list `FOOD_ATLAS_MENU_OUTLETS`
  default off.
- Optional first-party aggregate events (`FOOD_ATLAS_ANALYTICS_ENABLED`, default off) count article
  views, signup clicks and new-account landings.

Gaps and proposed changes, each its own small PR, none started:

| #                                        | Change                                                                                                                                                                                                 | Why                                                                                                 | Risk and notes                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| I1 (drafted for all 30, awaiting review) | Alias coverage: spelling, native-script and alternative-name aliases for every launch article (`launch-aliases.ts`). Narrower variants like "chicken biryani" are left out on purpose.                 | Exact titles were the only thing that matched.                                                      | Wrong aliases create wrong links. Ambiguity is already dropped by SQL, which is the safe failure.                        |
| I2                                       | Link quality report in the editorial workspace: for opted-in outlets, list menu dish names that match nothing, so editors know what to write or alias next. Aggregate counts only, no outlet identity. | Turns real menus into the editorial backlog.                                                        | Needs a read gateway; must not expose tenant data. Needs independent SQL review.                                         |
| I3                                       | Related-reading and "Back to menu" polish on `/explore` dish pages.                                                                                                                                    | Closes the loop for readers arriving from a menu.                                                   | Static link only; no tracking cookie.                                                                                    |
| I4                                       | Decide policy for **ordering-enabled** outlets (currently excluded entirely).                                                                                                                          | If many outlets are ordering-enabled, the link reaches few diners (the share is not measured here). | Product decision, not engineering. Any change must keep links out of checkout and cart. Do not implement without an ADR. |
| I5                                       | Ingredient and cuisine links from dish pages only (not from menus).                                                                                                                                    | Menus match dishes only; extending matching widens risk.                                            | Keep as in-article related links.                                                                                        |
| I6                                       | Operator rollout checklist: enable self-service flag only after at least wave 1 is published.                                                                                                          | A link to an empty or noindex page is worse than no link.                                           | Config change by the operator; document in the runbook.                                                                  |

Explicitly out of scope: AdSense, new third-party scripts, new tracking, touching checkout.

## 6. Measuring success

Use only what the system provides, and state the limits when reporting.

- **Editorial throughput:** articles published per wave; time from draft to publish; corrections raised.
- **Link coverage (after I2):** share of dish names on opted-in menus that resolve to a published article.
- **Reader signals:** aggregate `article_view`, `signup_click` and new-account landings from
  `app_private.food_atlas_analytics()`. These are **not unique users and not conversion rates.**
- **Search:** Search Console reports once `FOOD_GSC_*` is configured and the domain is verified;
  credential acceptance is still outstanding per P3.

## 7. Release gates and sequencing

1. Operator review of wave 1 content (section 4). Needs named reviewers: **owner to assign.**
2. Publish wave 1 through the P2 gateway; rehearse a correction.
3. Ship I1 and I3 (content and static UI; no migration).
4. Operator enables `FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED` for pilot outlets only (I6).
5. Ship I2 with a reviewed migration (backup, append-only SQL, helper v7 flow).
6. Waves 2 to 4, each gated on the previous wave.
7. Revisit I4 as a decision record.

Rollback: unpublish via the existing step-up command; clear `FOOD_ATLAS_MENU_OUTLETS` and set the
self-service flag false to remove all menu links. No data migration is needed to roll back content.

## 8. Open items for the owner

- Reviewer (Sayoni Das) and publisher (Sameer S.) are named; see [RELEASE-RUNBOOK.md](RELEASE-RUNBOOK.md).
  The product owner authors under their own account. Still open: how many articles the reviewer can check per week.
- Is I4 (links on ordering-enabled menus) wanted at all, given checkout isolation?
- Are text-only launches acceptable until image rights are attested?
