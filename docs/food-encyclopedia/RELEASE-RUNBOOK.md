# Atlas release runbook: from private drafts to public articles

Status: **ready for the people named below to start (2026-12-16).** No article is published yet. This
page is for the humans who review and publish; it adds no new behaviour. It follows
[P2](P2-EDITORIAL.md), [P3](P3-VERIFIED-LAUNCH.md) and the [content plan](CONTENT-PLAN.md).

## Who does what

Named by the product owner on 2026-12-16. Role grants are made by a superadmin in the editorial
workspace; the names alone do not give anyone access.

| Role      | Person                                 | What they do                                             | Cannot do                         |
| --------- | -------------------------------------- | -------------------------------------------------------- | --------------------------------- |
| Reviewer  | Sayoni Das                             | Checks each article against its sources and approves it. | Approve an article they authored. |
| Publisher | Sameer S.                              | Publishes an approved revision, with step-up.            | Edit copy, or approve.            |
| Author    | Product owner, using their own account | Imports a draft, saves it and submits it for review.     | Approve or publish.               |

The author must be a different person from the reviewer, so that the reviewer never approves their own
work. Always use a real, personally signed-in account. Never create or borrow an account to appear as
someone else: the workflow records who acted, and that record has to be true.

## Before anyone starts

1. **Code is on `main`, and a release is out.** The drafts, aliases and editorial tools are merged
   (PR 396), but a merge is not a deployment. An operator releases the exact reviewed SHA through the
   normal release workflow (see `docs/production-runbook.md`). Until then, the live site has none of it.
2. **Roles are granted.** A superadmin gives Sayoni the `reviewer` role, Sameer the `publisher` role, and
   the chosen author the `author` role at `/editorial`. Both reviewer and publisher need two-factor
   authentication on, because approval and publication use a one-time step-up.
3. **Menu links stay off.** Do not set `FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED` or
   `FOOD_ATLAS_MENU_OUTLETS` until wave 1 is live. Ads stay off.

## The flow, per article

1. **Author:** open `/editorial/new?brief=<slug>` (for example `?brief=biryani`), read the draft, press
   Save, then Submit for review.
2. **Reviewer:** open the article in `/editorial`, complete the checklist below, then Approve.
3. **Publisher:** open the approved revision and Publish (step-up required).
4. **Anyone:** open the live page and check it, plus search and the sitemap.

Corrections later: save creates a new draft; the published revision stays live until the new one is
approved and published. Emergency removal is Unpublish, by the publisher.

## Author quick-start (wave 1)

Each author action needs a fresh one-time step-up first, so do it before every Create and every Submit:
open `/account/security`, complete the password or TOTP step-up, then go back to the editor.

For each of the five wave 1 articles:

1. Sign in with your own account, which must hold the `author` role.
2. Do the step-up, then open the draft:
   - `/editorial/new?brief=biryani`
   - `/editorial/new?brief=paneer-tikka`
   - `/editorial/new?brief=masala-dosa`
   - `/editorial/new?brief=paneer`
   - `/editorial/new?brief=indian`
3. Read it through, then press **Create draft**.
4. Do the step-up again, then press **Submit for independent review**. If the quality checklist shows an
   issue, fix it first.
5. Tell the reviewer the article is ready.

The same pattern works for the later waves; swap in the slug.

## Reviewer checklist (one per article)

- [ ] Every source URL in the article opens and supports the paragraph it is cited for.
- [ ] Every claim is stated by those sources. Nothing is added, strengthened or invented. Origin stories
      are shown as disputed where the sources say so.
- [ ] No allergen, dietary, health or "free from" claim. Mentions of dairy, soy, gluten, nuts or fish
      are descriptive only, and each tells the reader to ask the kitchen.
- [ ] The warmer wording has not changed any meaning from the cited source.
- [ ] Aliases are the same dish under another name. Not a narrower or broader dish. Non-Latin aliases
      (Devanagari, Arabic, Japanese) are checked by someone fluent.
- [ ] Related articles are published, or are in the same release.
- [ ] No image is attached unless its rights are documented. Text-only is fine.
- [ ] Title, description and facts read well and are accurate.

Record the outcome and the reviewer's name in the editorial form. If something is wrong, send it back
with a comment instead of approving.

## Order of release

Follow the waves in the content plan. Do not publish all 30 in one go: review capacity and the
correction rehearsal come first.

1. **Wave 1 (5):** biryani, paneer-tikka, masala-dosa, paneer, indian.
2. **Rehearse a correction** on one wave 1 article: unpublish or supersede it, and confirm it vanishes
   from the page, search and the sitemap.
3. **Wave 2 (9), then wave 3 (8), then wave 4 (8)**, one wave at a time.

## After the first wave is live

- Check `/explore`, each article, search for an alias (for example "biriyani") and
  `/explore/sitemap-index.xml`.
- Only then may an operator turn on menu links for pilot outlets (see the content plan, I6).
- Register the domain in Search Console manually if that has not been done.

## What this page does not do

It does not publish anything, grant roles, deploy code, or replace the reviewer's judgement. A green CI
run or a merged PR is not a review.
